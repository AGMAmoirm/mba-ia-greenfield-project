import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { Channel } from '../channels/entities/channel.entity';
import { DomainException } from '../common/exceptions/domain.exception';
import { Video } from './entities/video.entity';
import { CreateVideoDto } from './dto/create-video.dto';
import {
  CreateVideoResponseDto,
  RenewUploadPartsResponseDto,
  VideoStatusResponseDto,
} from './dto/video-response.dto';
import {
  ChannelNotFoundException,
  StorageUnavailableException,
  VideoNotDraftException,
  VideoNotFoundException,
} from './exceptions/video.exceptions';
import { MultipartUpload, VideoStorageService } from './video-storage.service';
import {
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_STATUS,
  countUploadParts,
} from './videos.constants';

/**
 * Upload lifecycle owned by the channel of the authenticated user:
 * DRAFT (multipart open) -> PROCESSING (outbox row read by the worker).
 */
@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    @InjectRepository(Channel)
    private readonly channelRepository: Repository<Channel>,
    private readonly storage: VideoStorageService,
  ) {}

  /** Creates the DRAFT row, opens the multipart upload and signs every part. */
  async createDraft(
    userId: string,
    dto: CreateVideoDto,
  ): Promise<CreateVideoResponseDto> {
    const channel = await this.channelRepository.findOneBy({ user_id: userId });
    if (!channel) throw new ChannelNotFoundException();

    const id = randomUUID();
    const objectKey = `${channel.id}/${id}/original`;
    let uploadId: string | undefined;
    try {
      uploadId = await this.storage.createMultipartUpload(objectKey);
      const partNumbers = Array.from(
        { length: countUploadParts(dto.size) },
        (_, index) => index + 1,
      );
      const signed = await this.storage.signUploadParts(
        objectKey,
        uploadId,
        partNumbers,
      );
      await this.videoRepository.insert({
        id,
        channel_id: channel.id,
        title: dto.title.trim(),
        size: String(dto.size),
        object_key: objectKey,
        upload_id: uploadId,
      });
      return {
        id,
        status: VIDEO_STATUS.DRAFT,
        partSize: UPLOAD_PART_SIZE_BYTES,
        expiresIn: this.storage.partUrlExpiresInSeconds,
        urls: signed.map((part) => part.url),
      };
    } catch (error) {
      if (uploadId) await this.compensateOpenUpload(objectKey, uploadId);
      throw new StorageUnavailableException({ cause: error });
    }
  }

  /**
   * Re-signs the parts that are still missing (or stored with a wrong size)
   * so an upload slower than the URL validity can continue. Only the owner
   * of a DRAFT can renew; the multipart upload itself stays the same.
   */
  async renewUploadParts(
    userId: string,
    videoId: string,
  ): Promise<RenewUploadPartsResponseDto> {
    const video = await this.findOwned(userId, videoId);
    if (video.status !== VIDEO_STATUS.DRAFT || !video.upload_id) {
      throw new VideoNotDraftException();
    }
    const upload = this.toUpload(video, video.upload_id);
    const pending = await this.withStorage(() =>
      this.storage.findPendingPartNumbers(upload),
    );
    const parts = await this.withStorage(() =>
      this.storage.signUploadParts(upload.key, upload.uploadId, pending),
    );
    return {
      id: video.id,
      status: VIDEO_STATUS.DRAFT,
      partSize: UPLOAD_PART_SIZE_BYTES,
      expiresIn: this.storage.partUrlExpiresInSeconds,
      totalParts: countUploadParts(upload.size),
      parts,
    };
  }

  /**
   * Validates and completes the multipart upload, then moves DRAFT ->
   * PROCESSING with a conditional update. That row is the durable outbox
   * entry the worker publishes to BullMQ. Repeating the call is safe.
   */
  async completeUpload(
    userId: string,
    videoId: string,
  ): Promise<VideoStatusResponseDto> {
    const video = await this.findOwned(userId, videoId);
    if (video.status === VIDEO_STATUS.DRAFT && video.upload_id) {
      const upload = this.toUpload(video, video.upload_id);
      await this.withStorage(() =>
        this.storage.completeMultipartUpload(upload),
      );
      await this.videoRepository.update(
        { id: video.id, status: VIDEO_STATUS.DRAFT },
        { status: VIDEO_STATUS.PROCESSING, upload_id: null },
      );
    }
    return this.getStatus(userId, videoId);
  }

  async getStatus(
    userId: string,
    videoId: string,
  ): Promise<VideoStatusResponseDto> {
    const video = await this.findOwned(userId, videoId);
    const base = `/videos/${video.id}`;
    return {
      id: video.id,
      title: video.title,
      status: video.status,
      size: Number(video.size),
      duration: video.duration,
      metadata: video.metadata,
      error: video.error,
      ...(video.status === VIDEO_STATUS.READY && {
        stream: `${base}/stream`,
        thumbnail: `${base}/thumbnail`,
        download: `${base}/download`,
      }),
    };
  }

  /** Same 404 for a missing video and for another channel's video. */
  async findOwned(userId: string, videoId: string): Promise<Video> {
    const video = await this.videoRepository.findOne({
      where: { id: videoId, channel: { user_id: userId } },
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  /**
   * Best-effort abort of a multipart upload whose draft could not be saved.
   * The original failure is the one reported to the caller; if this abort
   * also fails the orphan upload is logged (no DB row exists to expire it).
   */
  private async compensateOpenUpload(
    key: string,
    uploadId: string,
  ): Promise<void> {
    try {
      await this.storage.abortMultipartUpload(key, uploadId);
    } catch (abortError) {
      this.logger.warn(
        `Could not abort orphan upload ${key}: ${String(abortError)}`,
      );
    }
  }

  private toUpload(video: Video, uploadId: string): MultipartUpload {
    return { key: video.object_key, uploadId, size: Number(video.size) };
  }

  /** Domain errors pass through; any other storage failure becomes 503. */
  private async withStorage<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof DomainException) throw error;
      throw new StorageUnavailableException({ cause: error });
    }
  }
}
