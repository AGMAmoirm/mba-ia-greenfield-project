import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  ParseUUIDPipe,
  HttpCode,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { VideoService, Draft } from './video.service';

@Controller('videos')
export class VideoController {
  constructor(private service: VideoService) {}
  @Post() start(@CurrentUser() u: JwtPayload, @Body() body: Draft) {
    return this.service.start(u.sub, body);
  }
  @Post(':id/complete')
  @HttpCode(200)
  complete(
    @CurrentUser() u: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.complete(u.sub, id);
  }
  @Get(':id')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  status(@CurrentUser() u: JwtPayload, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.status(u.sub, id);
  }
}
