import {
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Readable } from 'node:stream';
import type { Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { Video } from './video.entity';
import { missing } from './video.service';
import { Storage, VideoError } from './storage';

export function interval(value: string, total: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, total - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
  return start <= end ? { start, end } : null;
}

@Public()
@Controller('videos')
@Throttle({ default: { limit: 600, ttl: 60000 } })
export class DeliveryController {
  constructor(
    @InjectRepository(Video) private videos: Repository<Video>,
    private storage: Storage,
  ) {}
  private async ready(id: string) {
    const v = await this.videos.findOneBy({ id, status: 'READY' });
    if (!v) throw missing();
    return v;
  }
  private async file(
    key: string,
    type: string,
    range?: string,
    disposition?: string,
  ) {
    try {
      const { Body, ContentLength } = await this.storage.read(key, range);
      if (!(Body instanceof Readable)) throw new Error('Missing body');
      return new StreamableFile(Body, {
        type,
        length: ContentLength,
        disposition,
      });
    } catch {
      throw new VideoError('STORAGE_UNAVAILABLE', 503, 'Media unavailable');
    }
  }
  @Get(':id/thumbnail')
  async thumbnail(@Param('id', ParseUUIDPipe) id: string) {
    const v = await this.ready(id);
    if (!v.thumbnail_key) throw missing();
    return this.file(v.thumbnail_key, 'image/jpeg');
  }
  @Get(':id/download')
  async download(@Param('id', ParseUUIDPipe) id: string) {
    const v = await this.ready(id);
    return this.file(
      v.object_key,
      'application/octet-stream',
      undefined,
      'attachment; filename="' + id + '"',
    );
  }
  @Get(':id/stream')
  async stream(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('range') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ) {
    const v = await this.ready(id);
    const total = Number(v.size);
    const type =
      typeof v.metadata?.mime === 'string'
        ? v.metadata.mime
        : 'application/octet-stream';
    response.setHeader('Accept-Ranges', 'bytes');
    if (header === undefined) return this.file(v.object_key, type);
    const part = interval(header, total);
    if (!part) {
      response.setHeader('Content-Range', 'bytes */' + total);
      throw new VideoError('INVALID_RANGE', 416, 'Invalid range');
    }
    const bytes = part.start + '-' + part.end;
    const file = await this.file(v.object_key, type, 'bytes=' + bytes);
    response
      .status(206)
      .setHeader('Content-Range', 'bytes ' + bytes + '/' + total);
    return file;
  }
}
