import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateVideoDto } from './create-video.dto';
import {
  MAX_VIDEO_SIZE_BYTES,
  UPLOAD_PART_SIZE_BYTES,
  countUploadParts,
  expectedPartSize,
} from '../videos.constants';

const build = (input: Record<string, unknown>) =>
  plainToInstance(CreateVideoDto, input);

describe('CreateVideoDto', () => {
  it.each([
    1,
    UPLOAD_PART_SIZE_BYTES,
    UPLOAD_PART_SIZE_BYTES + 1,
    MAX_VIDEO_SIZE_BYTES,
  ])('accepts %i bytes', async (size) => {
    expect(await validate(build({ title: 'clip', size }))).toEqual([]);
  });

  it.each([0, -1, 1.5, MAX_VIDEO_SIZE_BYTES + 1, '10'])(
    'rejects size %p',
    async (size) => {
      const errors = await validate(build({ title: 'clip', size }));
      expect(errors.map((error) => error.property)).toEqual(['size']);
    },
  );

  it.each(['', '   ', 'x'.repeat(181)])('rejects title %p', async (title) => {
    const errors = await validate(build({ title, size: 1 }));
    expect(errors.map((error) => error.property)).toEqual(['title']);
  });
});

describe('upload part arithmetic', () => {
  it('splits 10 GB into 150 parts with a smaller last part', () => {
    expect(countUploadParts(MAX_VIDEO_SIZE_BYTES)).toBe(150);
    expect(expectedPartSize(MAX_VIDEO_SIZE_BYTES, 1)).toBe(
      UPLOAD_PART_SIZE_BYTES,
    );
    expect(expectedPartSize(MAX_VIDEO_SIZE_BYTES, 150)).toBe(
      MAX_VIDEO_SIZE_BYTES - 149 * UPLOAD_PART_SIZE_BYTES,
    );
  });

  it('uses a single part for files up to the part size', () => {
    expect(countUploadParts(1)).toBe(1);
    expect(countUploadParts(UPLOAD_PART_SIZE_BYTES)).toBe(1);
    expect(countUploadParts(UPLOAD_PART_SIZE_BYTES + 1)).toBe(2);
  });
});
