import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { Queue, Worker, Job } from 'bullmq';
import { LessThan, Repository } from 'typeorm';
import { Video } from './video.entity';
import { Storage } from './storage';

const execute = promisify(execFile);
type Event = { videoId: string };
type Probe = {
  format: { duration?: string; format_name: string };
  streams: { codec_name: string; width: number; height: number }[];
};
const options = { timeout: 120000, killSignal: 'SIGKILL' as const };
const formats = [
  '-protocol_whitelist',
  'file',
  '-format_whitelist',
  'mov,matroska,webm,avi,mpegts,mpeg,flv',
];
class InvalidVideo extends Error {}

async function inspect(file: string, jpeg: string) {
  try {
    const { stdout } = await execute(
      'ffprobe',
      [
        '-v',
        'error',
        ...formats,
        '-select_streams',
        'V:0',
        '-show_entries',
        'format=duration,format_name:stream=width,height,codec_name',
        '-of',
        'json',
        file,
      ],
      options,
    );
    const { format, streams } = JSON.parse(stdout) as Probe;
    const duration = Number(format.duration);
    if (!streams.length || !Number.isFinite(duration) || duration <= 0)
      throw new InvalidVideo();
    await execute(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        ...formats,
        '-i',
        file,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=480:-2',
        '-threads',
        '1',
        jpeg,
      ],
      options,
    );
    const mime = format.format_name.includes('mp4')
      ? 'video/mp4'
      : format.format_name.includes('webm')
        ? 'video/webm'
        : format.format_name === 'avi'
          ? 'video/x-msvideo'
          : 'video/mpeg';
    return {
      duration,
      metadata: { ...streams[0], format: format.format_name, mime },
    };
  } catch (e) {
    if (e instanceof Error && 'code' in e && typeof e.code === 'string')
      throw e;
    throw new InvalidVideo();
  }
}
export class Processor {
  private connection = { host: process.env.REDIS_HOST, port: 6379 };
  private name =
    process.env.DB_NAME === 'streamtube_test' ? 'videos-test' : 'videos';
  private queue = new Queue<Event>(this.name, { connection: this.connection });
  private consumer = new Worker<Event>(this.name, (job) => this.run(job), {
    connection: this.connection,
    concurrency: 1,
    autorun: false,
  });
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(
    private videos: Repository<Video>,
    private storage: Storage,
  ) {}
  start() {
    this.consumer.on('error', (e) => console.error('Worker error', e.message));
    this.queue.on('error', (e) => console.error('Queue error', e.message));
    void this.consumer.run().catch((e) => console.error('Worker stopped', e));
    this.timer = setInterval(() => void this.dispatch(), 1500);
    void this.dispatch();
  }
  async close() {
    clearInterval(this.timer);
    await this.consumer.close();
    await this.queue.close();
  }
  private async dispatch() {
    if (this.busy) return;
    this.busy = true;
    try {
      const rows = await this.videos.find({
        where: { status: 'PROCESSING' },
        select: { id: true },
        take: 100,
        order: { created_at: 'ASC' },
      });
      for (const { id } of rows) {
        await this.queue.add(
          'process',
          { videoId: id },
          {
            jobId: id,
            attempts: 3,
            backoff: { type: 'exponential', delay: 1000 },
            removeOnComplete: true,
            removeOnFail: true,
          },
        );
      }
      const expired = await this.videos.find({
        where: {
          status: 'DRAFT',
          created_at: LessThan(new Date(Date.now() - 86400000)),
        },
        take: 20,
      });
      for (const v of expired) {
        if (v.upload_id) await this.storage.abort(v.object_key, v.upload_id);
        await this.videos.update(
          { id: v.id, status: 'DRAFT' },
          { status: 'ERROR', error: 'UPLOAD_EXPIRED', upload_id: null },
        );
      }
    } catch (e) {
      console.error(
        'Dispatch failed',
        e instanceof Error ? e.message : 'unknown',
      );
    } finally {
      this.busy = false;
    }
  }
  private async run(job: Job<Event>) {
    const where = { id: job.data.videoId, status: 'PROCESSING' as const };
    const v = await this.videos.findOneBy(where);
    if (!v) return;
    const dir = await mkdtemp(join(tmpdir(), 'video-'));
    try {
      const file = join(dir, 'input');
      const jpeg = join(dir, 'preview.jpg');
      const { Body } = await this.storage.read(v.object_key);
      if (!(Body instanceof Readable)) throw new Error('Missing object');
      await pipeline(Body, createWriteStream(file), {
        signal: AbortSignal.timeout(1800000),
      });
      const result = await inspect(file, jpeg);
      const thumbnail_key = v.object_key + '.jpg';
      await this.storage.thumbnail(thumbnail_key, await readFile(jpeg));
      await this.videos.update(where, {
        ...result,
        thumbnail_key,
        status: 'READY',
      });
    } catch (e) {
      if (!(e instanceof InvalidVideo) && job.attemptsMade < 2) throw e;
      await this.videos.update(where, {
        status: 'ERROR',
        error:
          e instanceof InvalidVideo ? 'INVALID_VIDEO' : 'PROCESSING_FAILED',
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
