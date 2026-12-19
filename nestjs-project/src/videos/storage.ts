import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  S3Client,
  HeadBucketCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  AbortMultipartUploadCommand,
  ListPartsCommand,
  CompleteMultipartUploadCommand,
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { DomainException } from '../common/exceptions/domain.exception';
import { Video } from './video.entity';

export class VideoError extends DomainException {}
export const PART = 64 * 1024 * 1024;
export const MAX = 10_000_000_000;
export const count = (size: number) => Math.ceil(size / PART);

@Injectable()
export class Storage implements OnModuleInit, OnModuleDestroy {
  readonly bucket = process.env.S3_BUCKET!;
  private client(endpoint: string) {
    return new S3Client({
      endpoint,
      region: 'us-east-1',
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: {
        accessKeyId: process.env.S3_USER!,
        secretAccessKey: process.env.S3_PASSWORD!,
      },
    });
  }
  private s3 = this.client(process.env.S3_ENDPOINT!);
  private signer = this.client(process.env.S3_PUBLIC_ENDPOINT!);
  async onModuleInit() {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (e) {
      if (
        !(e instanceof S3ServiceException && e.$metadata.httpStatusCode === 404)
      )
        throw e;
      try {
        await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch (error) {
        if (
          !(
            error instanceof S3ServiceException &&
            error.name === 'BucketAlreadyOwnedByYou'
          )
        )
          throw error;
      }
    }
  }
  onModuleDestroy() {
    this.s3.destroy();
    this.signer.destroy();
  }
  async begin(Key: string) {
    const { UploadId } = await this.s3.send(
      new CreateMultipartUploadCommand({ Bucket: this.bucket, Key }),
    );
    if (!UploadId) throw new Error('Missing upload id');
    return UploadId;
  }
  urls(Key: string, UploadId: string, size: number) {
    return Promise.all(
      Array.from({ length: count(size) }, (_, i) =>
        getSignedUrl(
          this.signer,
          new UploadPartCommand({
            Bucket: this.bucket,
            Key,
            UploadId,
            PartNumber: i + 1,
          }),
          { expiresIn: 3600 },
        ),
      ),
    );
  }
  async abort(Key: string, UploadId: string) {
    await this.s3.send(
      new AbortMultipartUploadCommand({ Bucket: this.bucket, Key, UploadId }),
    );
  }
  async complete(v: Video) {
    const base = { Bucket: this.bucket, Key: v.object_key };
    const upload = { ...base, UploadId: v.upload_id! };
    const size = Number(v.size);
    try {
      const { Parts = [], IsTruncated } = await this.s3.send(
        new ListPartsCommand(upload),
      );
      if (
        IsTruncated ||
        Parts.length !== count(size) ||
        Parts.some(
          (p, i) =>
            p.PartNumber !== i + 1 ||
            !p.ETag ||
            p.Size !== Math.min(PART, size - i * PART),
        )
      )
        throw new VideoError(
          'INVALID_PARTS',
          400,
          'Check part numbers and sizes',
        );
      await this.s3.send(
        new CompleteMultipartUploadCommand({
          ...upload,
          MultipartUpload: {
            Parts: Parts.map(({ PartNumber, ETag }) => ({ PartNumber, ETag })),
          },
        }),
      );
    } catch (e) {
      // A previous completion may have committed in S3 before the database update.
      if (!(e instanceof S3ServiceException && e.name === 'NoSuchUpload'))
        throw e;
    }
    const head = await this.s3.send(new HeadObjectCommand(base));
    if (head.ContentLength !== size)
      throw new VideoError('SIZE_MISMATCH', 400, 'Unexpected size');
  }
  read(Key: string, Range?: string) {
    return this.s3.send(
      new GetObjectCommand({ Bucket: this.bucket, Key, Range }),
    );
  }
  thumbnail(Key: string, Body: Buffer) {
    return this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key,
        Body,
        ContentType: 'image/jpeg',
      }),
    );
  }
}
