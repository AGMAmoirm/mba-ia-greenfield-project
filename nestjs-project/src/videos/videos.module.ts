import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { VideoDeliveryController } from './video-delivery.controller';
import { VideoDeliveryService } from './video-delivery.service';
import { VideoProcessorService } from './video-processor.service';
import { VideoStorageService } from './video-storage.service';
import { VideosController } from './videos.controller';
import { VideosService } from './videos.service';

@Module({
  imports: [TypeOrmModule.forFeature([Video, Channel])],
  controllers: [VideosController, VideoDeliveryController],
  providers: [
    VideosService,
    VideoDeliveryService,
    VideoStorageService,
    VideoProcessorService,
  ],
})
export class VideosModule {}
