import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import {
  createUserWithChannel,
  putPart,
  removeUser,
} from '../test/video-fixtures';
import { VideoStorageService } from './video-storage.service';
import { VideosService } from './videos.service';
import { UPLOAD_PART_SIZE_BYTES } from './videos.constants';

/** Real PostgreSQL (streamtube_test) and MinIO (bucket streamtube-test). */
describe('VideosService (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  let service: VideosService;
  let storage: VideoStorageService;
  let userId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DataSource);
    service = app.get(VideosService);
    storage = app.get(VideoStorageService);
    await db.runMigrations();
    ({ userId } = await createUserWithChannel(db));
  });

  afterAll(async () => {
    await removeUser(db, userId);
    await app.close();
  });

  it('creates a DRAFT with one presigned URL per part and the configured expiry', async () => {
    const draft = await service.createDraft(userId, {
      title: '  spaced title  ',
      size: UPLOAD_PART_SIZE_BYTES + 3,
    });

    expect(draft).toMatchObject({
      status: 'DRAFT',
      partSize: UPLOAD_PART_SIZE_BYTES,
      expiresIn: 3600,
    });
    expect(draft.urls).toHaveLength(2);
    expect(draft.urls[1]).toContain('partNumber=2');
    expect(draft.urls[0]).toContain('X-Amz-Expires=3600');
    const status = await service.getStatus(userId, draft.id);
    expect(status).toMatchObject({ status: 'DRAFT', title: 'spaced title' });
    expect(status).not.toHaveProperty('stream');
  });

  it('rejects a user without channel with CHANNEL_NOT_FOUND', async () => {
    await expect(
      service.createDraft(randomUUID(), { title: 'x', size: 1 }),
    ).rejects.toMatchObject({
      errorCode: 'CHANNEL_NOT_FOUND',
      httpStatus: 404,
    });
  });

  it('requires the owner and complete parts, and recovers a lost completion response', async () => {
    const { id, urls } = await service.createDraft(userId, {
      title: 'test',
      size: 3,
    });

    await expect(
      service.completeUpload(randomUUID(), id),
    ).rejects.toMatchObject({ errorCode: 'VIDEO_NOT_FOUND', httpStatus: 404 });
    await expect(service.completeUpload(userId, id)).rejects.toMatchObject({
      errorCode: 'INVALID_PARTS',
      httpStatus: 400,
    });

    expect((await putPart(urls[0], Buffer.from('abc'))).status).toBe(200);
    // Simulates a completion that reached S3 but not the database.
    const video = await service.findOwned(userId, id);
    await storage.completeMultipartUpload({
      key: video.object_key,
      uploadId: video.upload_id!,
      size: 3,
    });

    expect((await service.completeUpload(userId, id)).status).toBe(
      'PROCESSING',
    );
    expect((await service.completeUpload(userId, id)).status).toBe(
      'PROCESSING',
    );
  });

  it('rejects a stored part whose size differs from the declared size', async () => {
    const { id, urls } = await service.createDraft(userId, {
      title: 'short',
      size: 4,
    });
    await putPart(urls[0], Buffer.from('abc'));

    await expect(service.completeUpload(userId, id)).rejects.toMatchObject({
      errorCode: 'INVALID_PARTS',
    });
    expect((await service.getStatus(userId, id)).status).toBe('DRAFT');
  });

  it('handles two concurrent completions: both succeed and the row moves once', async () => {
    const { id, urls } = await service.createDraft(userId, {
      title: 'race',
      size: 3,
    });
    await putPart(urls[0], Buffer.from('abc'));

    const results = await Promise.all([
      service.completeUpload(userId, id),
      service.completeUpload(userId, id),
    ]);

    expect(results.map((result) => result.status)).toEqual([
      'PROCESSING',
      'PROCESSING',
    ]);
    const [row] = await db.query<
      { status: string; upload_id: string | null }[]
    >('SELECT status, upload_id FROM videos WHERE id = $1', [id]);
    expect(row).toEqual({ status: 'PROCESSING', upload_id: null });
  });

  describe('renewUploadParts', () => {
    it('re-signs only the parts that are still pending', async () => {
      const { id, urls } = await service.createDraft(userId, {
        title: 'two parts',
        size: UPLOAD_PART_SIZE_BYTES + 3,
      });
      // The last part may be uploaded first; it is already complete.
      expect((await putPart(urls[1], Buffer.from('xyz'))).status).toBe(200);

      const renewed = await service.renewUploadParts(userId, id);

      expect(renewed).toMatchObject({
        id,
        status: 'DRAFT',
        totalParts: 2,
        partSize: UPLOAD_PART_SIZE_BYTES,
        expiresIn: 3600,
      });
      expect(renewed.parts.map((part) => part.partNumber)).toEqual([1]);
      expect(renewed.parts[0].url).toContain('partNumber=1');
    });

    it('returns URLs that accept the upload, then an empty list, then allows completion', async () => {
      const { id } = await service.createDraft(userId, {
        title: 'renewed',
        size: 3,
      });

      const renewed = await service.renewUploadParts(userId, id);
      expect(renewed.parts).toHaveLength(1);
      expect(
        (await putPart(renewed.parts[0].url, Buffer.from('abc'))).status,
      ).toBe(200);

      expect((await service.renewUploadParts(userId, id)).parts).toEqual([]);
      expect((await service.completeUpload(userId, id)).status).toBe(
        'PROCESSING',
      );
    });

    it('treats a part stored with the wrong size as pending', async () => {
      const { id, urls } = await service.createDraft(userId, {
        title: 'wrong size',
        size: 4,
      });
      await putPart(urls[0], Buffer.from('abc'));

      const renewed = await service.renewUploadParts(userId, id);

      expect(renewed.parts.map((part) => part.partNumber)).toEqual([1]);
    });

    it('is restricted to the owner', async () => {
      const { id } = await service.createDraft(userId, {
        title: 'private',
        size: 3,
      });

      await expect(
        service.renewUploadParts(randomUUID(), id),
      ).rejects.toMatchObject({
        errorCode: 'VIDEO_NOT_FOUND',
        httpStatus: 404,
      });
    });

    it('is refused once the video left DRAFT', async () => {
      const { id, urls } = await service.createDraft(userId, {
        title: 'done',
        size: 3,
      });
      await putPart(urls[0], Buffer.from('abc'));
      await service.completeUpload(userId, id);

      await expect(service.renewUploadParts(userId, id)).rejects.toMatchObject({
        errorCode: 'VIDEO_NOT_DRAFT',
        httpStatus: 409,
      });
    });
  });
});
