import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import { VIDEO_STATUS } from '../videos.constants';
import type { VideoStatus } from '../videos.constants';

/**
 * Constraint and index names mirror the ones created by the first migration
 * (1797700000000-CreateVideos), so `migration:generate` reports no drift.
 */
@Entity('videos')
@Check('videos_size_check', 'size >= 1 AND size <= 10000000000')
@Check(
  'videos_status_check',
  "status IN ('DRAFT', 'PROCESSING', 'READY', 'ERROR')",
)
export class Video {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  channel_id: string;

  @ManyToOne(() => Channel, (channel) => channel.videos, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({
    name: 'channel_id',
    foreignKeyConstraintName: 'videos_channel_id_fkey',
  })
  channel: Channel;

  @Column('text')
  title: string;

  /** Declared size in bytes (bigint is returned as string by `pg`). */
  @Column('bigint')
  size: string;

  @Index('videos_status')
  @Column({ type: 'text', default: VIDEO_STATUS.DRAFT })
  status: VideoStatus;

  /** Private key of the original object: `{channelId}/{videoId}/original`. */
  @Column({ type: 'text', unique: true })
  object_key: string;

  /** Open S3 multipart upload id; null once completed or aborted. */
  @Column({ type: 'text', nullable: true })
  upload_id: string | null;

  @Column({ type: 'text', nullable: true })
  thumbnail_key: string | null;

  /** Duration in seconds, extracted by ffprobe. */
  @Column({ type: 'float8', nullable: true })
  duration: number | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  /** Terminal error code (see VIDEO_FAILURE). */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}
