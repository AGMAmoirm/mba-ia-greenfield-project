import { ApiProperty } from '@nestjs/swagger';
import { VIDEO_STATUS } from '../videos.constants';
import type { VideoStatus } from '../videos.constants';

const STATUS_VALUES = Object.values(VIDEO_STATUS);

export class UploadPartUrlDto {
  @ApiProperty({ example: 1, description: '1-based multipart part number' })
  partNumber: number;

  @ApiProperty({
    format: 'uri',
    description: 'Presigned PUT URL for this part, valid for `expiresIn` s',
  })
  url: string;
}

export class CreateVideoResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: STATUS_VALUES, example: VIDEO_STATUS.DRAFT })
  status: VideoStatus;

  @ApiProperty({
    example: 67108864,
    description: 'Bytes per part; the last part carries the remainder',
  })
  partSize: number;

  @ApiProperty({
    example: 3600,
    description: 'Validity of every presigned URL, in seconds',
  })
  expiresIn: number;

  @ApiProperty({
    type: [String],
    description: 'Presigned PUT URLs ordered by part number (index 0 = part 1)',
  })
  urls: string[];
}

export class RenewUploadPartsResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: [VIDEO_STATUS.DRAFT], example: VIDEO_STATUS.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 67108864 })
  partSize: number;

  @ApiProperty({ example: 3600 })
  expiresIn: number;

  @ApiProperty({
    example: 150,
    description: 'Total number of parts of the upload',
  })
  totalParts: number;

  @ApiProperty({
    type: [UploadPartUrlDto],
    description:
      'Fresh URLs only for parts not yet stored with the expected size; empty when every part is uploaded',
  })
  parts: UploadPartUrlDto[];
}

export class VideoStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: STATUS_VALUES })
  status: VideoStatus;

  @ApiProperty({ description: 'Declared size in bytes' })
  size: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Duration in seconds (READY only)',
  })
  duration: number | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'codec_name, width, height, format and mime (READY only)',
  })
  metadata: Record<string, unknown> | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'UPLOAD_EXPIRED, INVALID_VIDEO or PROCESSING_FAILED (ERROR)',
  })
  error: string | null;

  @ApiProperty({ required: false, example: '/videos/{id}/stream' })
  stream?: string;

  @ApiProperty({ required: false, example: '/videos/{id}/thumbnail' })
  thumbnail?: string;

  @ApiProperty({ required: false, example: '/videos/{id}/download' })
  download?: string;
}
