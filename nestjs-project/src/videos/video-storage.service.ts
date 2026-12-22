import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  GetObjectCommandOutput,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  Part,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';
import { countUploadParts, expectedPartSize } from './videos.constants';
import {
  InvalidUploadPartsException,
  UploadSizeMismatchException,
} from './exceptions/video.exceptions';

export interface MultipartUpload {
  key: string;
  uploadId: string;
  size: number;
}

export function isNoSuchUpload(error: unknown): boolean {
  return error instanceof S3ServiceException && error.name === 'NoSuchUpload';
}

/**
 * Thin adapter over the S3 API (MinIO in Compose). Two clients are kept:
 * `s3` talks to the in-network endpoint; `signer` only produces presigned
 * URLs for the address the external client reaches (the host is part of
 * the signature).
 */
@Injectable()
export class VideoStorageService implements OnModuleInit, OnModuleDestroy {
  private readonly s3: S3Client;
  private readonly signer: S3Client;
  readonly bucket: string;
  readonly partUrlExpiresInSeconds: number;

  constructor(
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {
    this.bucket = config.bucket;
    this.partUrlExpiresInSeconds = config.partUrlExpiresInSeconds;
    this.s3 = this.createClient(config.endpoint);
    this.signer = this.createClient(config.publicEndpoint);
  }

  private createClient(endpoint: string): S3Client {
    return new S3Client({
      endpoint,
      region: this.config.region,
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      },
    });
  }

  /** Creates the bucket on first boot (idempotent across API and worker). */
  async onModuleInit(): Promise<void> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (
        !(
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404
        )
      ) {
        throw error;
      }
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (createError) {
        if (
          !(
            createError instanceof S3ServiceException &&
            createError.name === 'BucketAlreadyOwnedByYou'
          )
        ) {
          throw createError;
        }
      }
    }
  }

  onModuleDestroy(): void {
    this.s3.destroy();
    this.signer.destroy();
  }

  async createMultipartUpload(key: string): Promise<string> {
    const { UploadId } = await this.s3.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!UploadId) throw new Error('S3 did not return an UploadId');
    return UploadId;
  }

  /** Presigns PUT URLs for the given 1-based part numbers. */
  async signUploadParts(
    key: string,
    uploadId: string,
    partNumbers: number[],
  ): Promise<{ partNumber: number; url: string }[]> {
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await getSignedUrl(
          this.signer,
          new UploadPartCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumber: partNumber,
          }),
          { expiresIn: this.partUrlExpiresInSeconds },
        ),
      })),
    );
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.s3.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /** Lists every stored part of an open upload (follows pagination). */
  async listUploadedParts(key: string, uploadId: string): Promise<Part[]> {
    const parts: Part[] = [];
    let marker: string | undefined;
    for (;;) {
      const page = await this.s3.send(
        new ListPartsCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      parts.push(...(page.Parts ?? []));
      if (!page.IsTruncated || !page.NextPartNumberMarker) return parts;
      marker = page.NextPartNumberMarker;
    }
  }

  /** Part numbers not yet stored with the expected size. */
  async findPendingPartNumbers(upload: MultipartUpload): Promise<number[]> {
    const stored = await this.listUploadedParts(upload.key, upload.uploadId);
    const done = new Set(
      stored
        .filter(
          (part) =>
            part.PartNumber !== undefined &&
            part.ETag &&
            part.Size === expectedPartSize(upload.size, part.PartNumber),
        )
        .map((part) => part.PartNumber),
    );
    return Array.from(
      { length: countUploadParts(upload.size) },
      (_, index) => index + 1,
    ).filter((partNumber) => !done.has(partNumber));
  }

  /**
   * Verifies part numbers, ETags and sizes, completes the multipart upload
   * and confirms the final object size. A repeated call after a completion
   * that reached S3 but not the database finds `NoSuchUpload` and falls back
   * to the HEAD check, which keeps the operation idempotent.
   */
  async completeMultipartUpload(upload: MultipartUpload): Promise<void> {
    try {
      const parts = await this.listUploadedParts(upload.key, upload.uploadId);
      const valid =
        parts.length === countUploadParts(upload.size) &&
        parts.every(
          (part, index) =>
            part.PartNumber === index + 1 &&
            !!part.ETag &&
            part.Size === expectedPartSize(upload.size, index + 1),
        );
      if (!valid) throw new InvalidUploadPartsException();
      await this.s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: upload.key,
          UploadId: upload.uploadId,
          MultipartUpload: {
            Parts: parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })),
          },
        }),
      );
    } catch (error) {
      if (!isNoSuchUpload(error)) throw error;
    }
    const head = await this.s3.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: upload.key }),
    );
    if (head.ContentLength !== upload.size) {
      throw new UploadSizeMismatchException();
    }
  }

  async getObject(
    key: string,
    range?: string,
  ): Promise<GetObjectCommandOutput> {
    return this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range }),
    );
  }

  async putThumbnail(key: string, body: Buffer): Promise<void> {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: 'image/jpeg',
      }),
    );
  }
}
