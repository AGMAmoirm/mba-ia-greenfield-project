import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
export type Status = 'DRAFT' | 'PROCESSING' | 'READY' | 'ERROR';
@Entity('videos')
export class Video {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') channel_id: string;
  @ManyToOne(() => Channel, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;
  @Column('text') title: string;
  @Column('bigint') size: string;
  @Index()
  @Column({ type: 'text', default: 'DRAFT' })
  status: Status;
  @Column({ type: 'text', unique: true }) object_key: string;
  @Column({ type: 'text', nullable: true }) upload_id: string | null;
  @Column({ type: 'text', nullable: true }) thumbnail_key: string | null;
  @Column({ type: 'float8', nullable: true }) duration: number | null;
  @Column({ type: 'jsonb', nullable: true }) metadata: Record<
    string,
    unknown
  > | null;
  @Column({ type: 'text', nullable: true }) error: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) created_at: Date;
}
