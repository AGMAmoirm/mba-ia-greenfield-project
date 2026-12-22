import { IsInt, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { MAX_VIDEO_SIZE_BYTES } from '../videos.constants';

export class CreateVideoDto {
  /** Video title (non-blank, up to 180 characters). */
  @IsString()
  @Matches(/\S/, { message: 'title must not be blank' })
  @MaxLength(180)
  title: string;

  /** Exact size of the original file in bytes (1 to 10,000,000,000). */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size: number;
}
