import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Readable } from 'node:stream';
import { Video } from './entities/video.entity';
import { parseByteRange } from './byte-range.util';
import {
  RangeNotSatisfiableException,
  StorageUnavailableException,
  VideoNotFoundException,
} from './exceptions/video.exceptions';
import { VideoStorageService } from './video-storage.service';
import { VIDEO_STATUS } from './videos.constants';

export interface MediaContent {
  body: Readable;
  contentType: string;
  contentLength?: number;
  /** Present only for a partial (206) response. */
  contentRange?: string;
  disposition?: string;
}

/**
 * Public delivery of READY videos by UUID: thumbnail, full download and
 * range streaming. The bytes are proxied from private storage so the URL
 * stays stable (no presigned URL expiring in the client).
 */
@Injectable()
export class VideoDeliveryService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storage: VideoStorageService,
  ) {}

  async getThumbnail(videoId: string): Promise<MediaContent> {
    const video = await this.findReady(videoId);
    if (!video.thumbnail_key) throw new VideoNotFoundException();
    return this.read(video.thumbnail_key, 'image/jpeg');
  }

  async getDownload(videoId: string): Promise<MediaContent> {
    const video = await this.findReady(videoId);
    return {
      ...(await this.read(video.object_key, 'application/octet-stream')),
      disposition: `attachment; filename="${video.id}"`,
    };
  }

  /**
   * Without `Range` returns the whole file (200). With a single satisfiable
   * range returns that slice (206 + Content-Range). Otherwise 416.
   */
  async getStream(
    videoId: string,
    rangeHeader: string | undefined,
  ): Promise<MediaContent> {
    const video = await this.findReady(videoId);
    const totalSize = Number(video.size);
    const contentType = this.mimeOf(video);
    if (rangeHeader === undefined) {
      return this.read(video.object_key, contentType);
    }
    const range = parseByteRange(rangeHeader, totalSize);
    if (!range) throw new RangeNotSatisfiableException(totalSize);
    const bytes = `${range.start}-${range.end}`;
    return {
      ...(await this.read(video.object_key, contentType, `bytes=${bytes}`)),
      contentRange: `bytes ${bytes}/${totalSize}`,
    };
  }

  private async findReady(videoId: string): Promise<Video> {
    const video = await this.videoRepository.findOneBy({
      id: videoId,
      status: VIDEO_STATUS.READY,
    });
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  private mimeOf(video: Video): string {
    const mime = video.metadata?.mime;
    return typeof mime === 'string' ? mime : 'application/octet-stream';
  }

  private async read(
    key: string,
    contentType: string,
    range?: string,
  ): Promise<MediaContent> {
    try {
      const { Body, ContentLength } = await this.storage.getObject(key, range);
      if (!(Body instanceof Readable)) {
        throw new Error('Storage returned no readable body');
      }
      return { body: Body, contentType, contentLength: ContentLength };
    } catch (error) {
      throw new StorageUnavailableException({ cause: error });
    }
  }
}
