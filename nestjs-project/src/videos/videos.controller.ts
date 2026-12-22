import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import {
  CreateVideoResponseDto,
  RenewUploadPartsResponseDto,
  VideoStatusResponseDto,
} from './dto/video-response.dto';
import { VideosService } from './videos.service';

const errorSchema = { $ref: getSchemaPath(ApiErrorEnvelope) };
const videoIdParam = {
  name: 'id',
  format: 'uuid',
  description: 'Video UUID (also the public URL identifier)',
};

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Start a video upload (DRAFT)',
    description:
      "Creates the video as DRAFT in the caller's channel, opens an S3 multipart upload and returns one presigned PUT URL per 64 MiB part. The bytes go straight to the object storage, never through the API.",
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created with presigned part URLs',
    type: CreateVideoResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid title or size (1 to 10,000,000,000 bytes)',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'CHANNEL_NOT_FOUND',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 503,
    description: 'STORAGE_UNAVAILABLE',
    schema: errorSchema,
  })
  createDraft(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<CreateVideoResponseDto> {
    return this.videosService.createDraft(user.sub, dto);
  }

  @Post(':id/parts')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiParam(videoIdParam)
  @ApiOperation({
    summary: 'Re-sign pending upload parts',
    description:
      'Returns fresh presigned URLs for the parts that are not yet stored with the expected size, so an upload slower than the URL validity can resume. Owner only, DRAFT only; parts already uploaded are kept.',
  })
  @ApiResponse({
    status: 200,
    description: 'Fresh URLs for the pending parts (empty list when complete)',
    type: RenewUploadPartsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid UUID',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND (missing or another channel)',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 409,
    description: 'VIDEO_NOT_DRAFT',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 503,
    description: 'STORAGE_UNAVAILABLE',
    schema: errorSchema,
  })
  renewUploadParts(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<RenewUploadPartsResponseDto> {
    return this.videosService.renewUploadParts(user.sub, id);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiParam(videoIdParam)
  @ApiOperation({
    summary: 'Complete the upload and queue processing',
    description:
      'Checks part numbers, ETags and sizes in the storage, completes the multipart upload, verifies the final size and moves DRAFT to PROCESSING. Idempotent: repeating returns the current status.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current status',
    type: VideoStatusResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'INVALID_PARTS, SIZE_MISMATCH or invalid UUID',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND (missing or another channel)',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 503,
    description: 'STORAGE_UNAVAILABLE',
    schema: errorSchema,
  })
  completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VideoStatusResponseDto> {
    return this.videosService.completeUpload(user.sub, id);
  }

  @Get(':id')
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @ApiParam(videoIdParam)
  @ApiOperation({
    summary: 'Get video status',
    description:
      'Owner-only view of DRAFT, PROCESSING, READY or ERROR. READY includes relative stream, thumbnail and download links.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video status',
    type: VideoStatusResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid UUID',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: errorSchema,
  })
  @ApiResponse({
    status: 404,
    description: 'VIDEO_NOT_FOUND (missing or another channel)',
    schema: errorSchema,
  })
  getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<VideoStatusResponseDto> {
    return this.videosService.getStatus(user.sub, id);
  }
}
