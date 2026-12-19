import { DeliveryController } from './delivery.controller';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './video.entity';
import { VideoController } from './video.controller';
import { VideoService } from './video.service';
import { Storage } from './storage';
@Module({
  imports: [TypeOrmModule.forFeature([Video, Channel])],
  providers: [VideoService, Storage],
  controllers: [VideoController, DeliveryController],
})
export class VideosModule {}
