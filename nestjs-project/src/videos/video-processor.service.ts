import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Job, Queue, Worker } from 'bullmq';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LessThan, Repository } from 'typeorm';
import queueConfig from '../config/queue.config';
import { Video } from './entities/video.entity';
import { InvalidMediaError, probeAndCaptureThumbnail } from './media-probe';
import { VideoStorageService, isNoSuchUpload } from './video-storage.service';
import {
  DRAFT_EXPIRATION_MS,
  VIDEO_FAILURE,
  VIDEO_JOB,
  VIDEO_PROCESSOR,
  VIDEO_STATUS,
} from './videos.constants';

/** BullMQ payload of the `process` job (jobId = videoId). */
export interface ProcessVideoJob {
  videoId: string;
}

export interface ExpirationResult {
  expired: string[];
  failed: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Background side of Phase 03, started only by `worker.ts` (a dedicated
 * container). It is a provider so it is built by DI, but nothing connects to
 * Redis until `start()` is called, so the HTTP API never consumes jobs.
 *
 * - dispatch: scans PROCESSING rows (the outbox) and publishes `process`
 *   jobs with jobId = videoId, so repeated scans are deduplicated by BullMQ;
 * - expiration: aborts multipart uploads of DRAFTs older than 24 h;
 * - consume: downloads the original, runs ffprobe/ffmpeg, uploads the
 *   thumbnail and writes READY or ERROR with a conditional update.
 */
@Injectable()
export class VideoProcessorService {
  private readonly logger = new Logger(VideoProcessorService.name);
  private queue?: Queue<ProcessVideoJob>;
  private worker?: Worker<ProcessVideoJob>;
  private timer?: NodeJS.Timeout;
  private dispatching = false;

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storage: VideoStorageService,
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  start(): void {
    if (this.worker) return;
    const connection = {
      host: this.config.redisHost,
      port: this.config.redisPort,
    };
    const name = this.config.videoQueueName;
    this.queue = new Queue<ProcessVideoJob>(name, { connection });
    this.worker = new Worker<ProcessVideoJob>(
      name,
      (job) => this.processJob(job),
      { connection, concurrency: 1, autorun: false },
    );
    this.queue.on('error', (error) =>
      this.logger.error(`Queue error: ${error.message}`),
    );
    this.worker.on('error', (error) =>
      this.logger.error(`Worker error: ${error.message}`),
    );
    this.worker.run().catch((error: unknown) => {
      this.logger.error(`Worker stopped: ${errorMessage(error)}`);
    });
    this.timer = setInterval(
      () => void this.tick(),
      VIDEO_PROCESSOR.DISPATCH_INTERVAL_MS,
    );
    void this.tick();
    this.logger.log(`Consuming queue "${name}"`);
  }

  async close(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.worker?.close();
    await this.queue?.close();
    this.worker = undefined;
    this.queue = undefined;
  }

  /** One scheduler round; rounds never overlap. */
  private async tick(): Promise<void> {
    if (this.dispatching) return;
    this.dispatching = true;
    try {
      await this.dispatchPending();
      await this.expireAbandonedDrafts();
    } catch (error) {
      this.logger.error(`Dispatch round failed: ${errorMessage(error)}`);
    } finally {
      this.dispatching = false;
    }
  }

  /** Publishes one job per PROCESSING row (outbox relay). */
  async dispatchPending(): Promise<void> {
    if (!this.queue) throw new Error('VideoProcessorService not started');
    const rows = await this.videoRepository.find({
      where: { status: VIDEO_STATUS.PROCESSING },
      select: { id: true },
      take: VIDEO_PROCESSOR.DISPATCH_BATCH_SIZE,
      order: { created_at: 'ASC' },
    });
    for (const { id } of rows) {
      await this.queue.add(
        VIDEO_JOB.NAME,
        { videoId: id },
        {
          jobId: id,
          attempts: VIDEO_JOB.ATTEMPTS,
          backoff: { type: 'exponential', delay: VIDEO_JOB.BACKOFF_DELAY_MS },
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    }
  }

  /**
   * Moves DRAFTs older than 24 h to ERROR/UPLOAD_EXPIRED after aborting the
   * multipart upload. Each item is isolated: a storage failure on one draft
   * is logged and retried on the next round without blocking the others. An
   * upload that no longer exists (NoSuchUpload) counts as already aborted.
   */
  async expireAbandonedDrafts(now = new Date()): Promise<ExpirationResult> {
    const result: ExpirationResult = { expired: [], failed: [] };
    const drafts = await this.videoRepository.find({
      where: {
        status: VIDEO_STATUS.DRAFT,
        created_at: LessThan(new Date(now.getTime() - DRAFT_EXPIRATION_MS)),
      },
      order: { created_at: 'ASC' },
      take: VIDEO_PROCESSOR.EXPIRATION_BATCH_SIZE,
    });
    for (const draft of drafts) {
      try {
        if (draft.upload_id) {
          await this.abortUploadIfOpen(draft.object_key, draft.upload_id);
        }
        await this.videoRepository.update(
          { id: draft.id, status: VIDEO_STATUS.DRAFT },
          {
            status: VIDEO_STATUS.ERROR,
            error: VIDEO_FAILURE.UPLOAD_EXPIRED,
            upload_id: null,
          },
        );
        result.expired.push(draft.id);
      } catch (error) {
        result.failed.push(draft.id);
        this.logger.warn(
          `Could not expire draft ${draft.id}, will retry: ${errorMessage(error)}`,
        );
      }
    }
    return result;
  }

  private async abortUploadIfOpen(
    key: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (error) {
      if (!isNoSuchUpload(error)) throw error;
    }
  }

  /**
   * Job handler. Infrastructure errors are rethrown so BullMQ retries
   * (exponential backoff); on the last attempt, or for an undecodable file,
   * the video ends in ERROR. Writes are conditional on PROCESSING, so a
   * redelivered job never overwrites READY.
   */
  async processJob(job: Job<ProcessVideoJob>): Promise<void> {
    const where = { id: job.data.videoId, status: VIDEO_STATUS.PROCESSING };
    const video = await this.videoRepository.findOneBy(where);
    if (!video) return;

    const workDir = await mkdtemp(join(tmpdir(), 'video-'));
    try {
      const inputPath = join(workDir, 'input');
      const thumbnailPath = join(workDir, 'thumbnail.jpg');
      const { Body } = await this.storage.getObject(video.object_key);
      if (!(Body instanceof Readable)) {
        throw new Error('Storage returned no readable body');
      }
      await pipeline(Body, createWriteStream(inputPath), {
        signal: AbortSignal.timeout(VIDEO_PROCESSOR.DOWNLOAD_TIMEOUT_MS),
      });
      const media = await probeAndCaptureThumbnail(inputPath, thumbnailPath);
      const thumbnailKey = `${video.object_key}.jpg`;
      await this.storage.putThumbnail(
        thumbnailKey,
        await readFile(thumbnailPath),
      );
      await this.videoRepository.update(where, {
        duration: media.duration,
        metadata: { ...media.metadata },
        thumbnail_key: thumbnailKey,
        status: VIDEO_STATUS.READY,
      });
    } catch (error) {
      const invalid = error instanceof InvalidMediaError;
      const lastAttempt =
        job.attemptsMade + 1 >= (job.opts.attempts ?? VIDEO_JOB.ATTEMPTS);
      if (!invalid && !lastAttempt) {
        this.logger.warn(
          `Video ${video.id} attempt ${job.attemptsMade + 1} failed, retrying: ${errorMessage(error)}`,
        );
        throw error;
      }
      this.logger.warn(
        `Video ${video.id} failed: ${invalid ? 'invalid media' : errorMessage(error)}`,
      );
      await this.videoRepository.update(where, {
        status: VIDEO_STATUS.ERROR,
        error: invalid
          ? VIDEO_FAILURE.INVALID_VIDEO
          : VIDEO_FAILURE.PROCESSING_FAILED,
      });
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}
