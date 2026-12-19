import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './video.entity';
import { Storage, VideoError, MAX, PART } from './storage';

export class Draft {
  @IsString() @Matches(/\S/) @MaxLength(180) title: string;
  @IsInt() @Min(1) @Max(MAX) size: number;
}
export const missing = () =>
  new VideoError('VIDEO_NOT_FOUND', 404, 'Video unavailable');
const offline = () =>
  new VideoError('STORAGE_UNAVAILABLE', 503, 'Retry upload operation');
@Injectable()
export class VideoService {
  constructor(
    @InjectRepository(Video) private videos: Repository<Video>,
    @InjectRepository(Channel) private channels: Repository<Channel>,
    private storage: Storage,
  ) {}
  async start(user_id: string, { title, size }: Draft) {
    const channel = await this.channels.findOneBy({ user_id });
    if (!channel) throw missing();
    const id = randomUUID();
    const key = channel.id + '/' + id + '/original';
    let upload: string | undefined;
    try {
      upload = await this.storage.begin(key);
      const urls = await this.storage.urls(key, upload, size);
      await this.videos.insert({
        id,
        channel_id: channel.id,
        title: title.trim(),
        size: String(size),
        object_key: key,
        upload_id: upload,
      });
      return { id, status: 'DRAFT', partSize: PART, urls };
    } catch {
      if (upload) await this.storage.abort(key, upload).catch(() => undefined);
      throw offline();
    }
  }
  async owned(user_id: string, id: string) {
    const v = await this.videos.findOne({
      where: { id, channel: { user_id } },
    });
    if (!v) throw missing();
    return v;
  }
  async complete(user: string, id: string) {
    const v = await this.owned(user, id);
    if (v.status === 'DRAFT') {
      try {
        await this.storage.complete(v);
      } catch (e) {
        if (e instanceof VideoError) throw e;
        throw offline();
      }
      // The conditional write is also the durable outbox entry.
      await this.videos.update(
        { id, status: 'DRAFT' },
        { status: 'PROCESSING', upload_id: null },
      );
    }
    return this.status(user, id);
  }
  async status(user: string, id: string) {
    const { title, status, size, duration, metadata, error } = await this.owned(
      user,
      id,
    );
    const base = '/videos/' + id;
    return {
      id,
      title,
      status,
      size: Number(size),
      duration,
      metadata,
      error,
      ...(status === 'READY'
        ? {
            stream: base + '/stream',
            thumbnail: base + '/thumbnail',
            download: base + '/download',
          }
        : {}),
    };
  }
}
