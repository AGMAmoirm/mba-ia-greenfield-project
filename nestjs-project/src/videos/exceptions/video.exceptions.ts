import { DomainException } from '../../common/exceptions/domain.exception';

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class ChannelNotFoundException extends DomainException {
  constructor() {
    super(
      'CHANNEL_NOT_FOUND',
      404,
      'The authenticated user has no channel to own videos',
    );
  }
}

export class VideoNotDraftException extends DomainException {
  constructor() {
    super(
      'VIDEO_NOT_DRAFT',
      409,
      'Upload parts can only be signed while the video is a DRAFT',
    );
  }
}

export class InvalidUploadPartsException extends DomainException {
  constructor() {
    super(
      'INVALID_PARTS',
      400,
      'Uploaded parts are missing or have unexpected numbers or sizes',
    );
  }
}

export class UploadSizeMismatchException extends DomainException {
  constructor() {
    super(
      'SIZE_MISMATCH',
      400,
      'Stored object size differs from the declared size',
    );
  }
}

export class StorageUnavailableException extends DomainException {
  /** `cause` keeps the original S3/network error for logs, never for the body. */
  constructor(options?: { cause?: unknown }) {
    super(
      'STORAGE_UNAVAILABLE',
      503,
      'Object storage is unavailable, retry the operation',
    );
    if (options?.cause !== undefined) this.cause = options.cause;
  }
}

export class RangeNotSatisfiableException extends DomainException {
  constructor(totalSize: number) {
    super('INVALID_RANGE', 416, 'Requested range not satisfiable', {
      'Content-Range': `bytes */${totalSize}`,
    });
  }
}
