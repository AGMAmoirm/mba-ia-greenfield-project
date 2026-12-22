/** Size of every multipart part except the last one (64 MiB). */
export const UPLOAD_PART_SIZE_BYTES = 64 * 1024 * 1024;

/** Upper bound accepted by POST /videos (10 GB, decimal). */
export const MAX_VIDEO_SIZE_BYTES = 10_000_000_000;

/** A draft whose upload was never completed expires after 24 hours. */
export const DRAFT_EXPIRATION_MS = 24 * 60 * 60 * 1000;

export const VIDEO_STATUS = {
  DRAFT: 'DRAFT',
  PROCESSING: 'PROCESSING',
  READY: 'READY',
  ERROR: 'ERROR',
} as const;

export type VideoStatus = (typeof VIDEO_STATUS)[keyof typeof VIDEO_STATUS];

/** Terminal error codes persisted in `videos.error`. */
export const VIDEO_FAILURE = {
  UPLOAD_EXPIRED: 'UPLOAD_EXPIRED',
  INVALID_VIDEO: 'INVALID_VIDEO',
  PROCESSING_FAILED: 'PROCESSING_FAILED',
} as const;

/** BullMQ job contract (see phase-03-videos.md, Events/Messages). */
export const VIDEO_JOB = {
  NAME: 'process',
  ATTEMPTS: 3,
  BACKOFF_DELAY_MS: 1000,
} as const;

export const VIDEO_PROCESSOR = {
  /** Interval of the outbox scan (PROCESSING rows) and draft expiration. */
  DISPATCH_INTERVAL_MS: 1500,
  DISPATCH_BATCH_SIZE: 100,
  EXPIRATION_BATCH_SIZE: 20,
  /** Max time to copy the original from storage to the worker disk. */
  DOWNLOAD_TIMEOUT_MS: 30 * 60 * 1000,
  /** Max time for each ffprobe/ffmpeg invocation. */
  FFMPEG_TIMEOUT_MS: 120_000,
  THUMBNAIL_WIDTH: 480,
} as const;

/** Upload part count for a given total size. */
export function countUploadParts(size: number): number {
  return Math.ceil(size / UPLOAD_PART_SIZE_BYTES);
}

/** Expected byte length of part `partNumber` (1-based) for a given total size. */
export function expectedPartSize(size: number, partNumber: number): number {
  return Math.min(
    UPLOAD_PART_SIZE_BYTES,
    size - (partNumber - 1) * UPLOAD_PART_SIZE_BYTES,
  );
}
