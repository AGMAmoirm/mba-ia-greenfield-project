import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import {
  createUserWithChannel,
  generateClip,
  putPart,
  removeUser,
  waitFor,
} from '../test/video-fixtures';
import { VideoProcessorService } from './video-processor.service';
import { VideoStorageService } from './video-storage.service';
import { VideosService } from './videos.service';
import { VIDEO_JOB } from './videos.constants';

/**
 * Real PostgreSQL, MinIO, Redis (queue videos-test) and FFmpeg. Only the
 * storage call needed to inject a failure is spied.
 */
describe('VideoProcessorService (integration)', () => {
  let app: INestApplication;
  let db: DataSource;
  let videos: VideosService;
  let storage: VideoStorageService;
  let processor: VideoProcessorService;
  let userId: string;

  const uploadAndComplete = async (body: Buffer, title: string) => {
    const { id, urls } = await videos.createDraft(userId, {
      title,
      size: body.length,
    });
    expect((await putPart(urls[0], body)).ok).toBe(true);
    await videos.completeUpload(userId, id);
    return id;
  };
  const statusOf = (id: string) => videos.findOwned(userId, id);
  const settle = (id: string, timeoutMs = 15000) =>
    waitFor(
      () => statusOf(id),
      (video) => video.status !== 'PROCESSING',
      timeoutMs,
    );

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DataSource);
    videos = app.get(VideosService);
    storage = app.get(VideoStorageService);
    processor = app.get(VideoProcessorService);
    await db.runMigrations();
    ({ userId } = await createUserWithChannel(db));
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await processor.close();
    await removeUser(db, userId);
    await app.close();
  });

  describe('expireAbandonedDrafts', () => {
    const ageDrafts = (ids: string[]) =>
      db.query(
        "UPDATE videos SET created_at = now() - interval '2 days' WHERE id = ANY($1)",
        [ids],
      );

    it('expires each draft independently: one storage failure does not block the others', async () => {
      const healthy = await videos.createDraft(userId, { title: 'a', size: 3 });
      const alreadyAborted = await videos.createDraft(userId, {
        title: 'b',
        size: 3,
      });
      const failing = await videos.createDraft(userId, { title: 'c', size: 3 });
      const fresh = await videos.createDraft(userId, { title: 'd', size: 3 });
      await ageDrafts([healthy.id, alreadyAborted.id, failing.id]);

      const aborted = await statusOf(alreadyAborted.id);
      await storage.abortMultipartUpload(
        aborted.object_key,
        aborted.upload_id!,
      );
      const failingKey = (await statusOf(failing.id)).object_key;
      const abort = (key: string, uploadId: string) =>
        VideoStorageService.prototype.abortMultipartUpload.call(
          storage,
          key,
          uploadId,
        ) as Promise<void>;
      jest
        .spyOn(storage, 'abortMultipartUpload')
        .mockImplementation((key, uploadId) =>
          key === failingKey
            ? Promise.reject(new Error('storage offline'))
            : abort(key, uploadId),
        );

      const first = await processor.expireAbandonedDrafts();

      expect(first.expired).toEqual(
        expect.arrayContaining([healthy.id, alreadyAborted.id]),
      );
      expect(first.failed).toContain(failing.id);
      for (const id of [healthy.id, alreadyAborted.id]) {
        expect(await statusOf(id)).toMatchObject({
          status: 'ERROR',
          error: 'UPLOAD_EXPIRED',
          upload_id: null,
        });
      }
      expect((await statusOf(failing.id)).status).toBe('DRAFT');
      expect((await statusOf(fresh.id)).status).toBe('DRAFT');

      jest.restoreAllMocks();
      const second = await processor.expireAbandonedDrafts();

      expect(second.expired).toContain(failing.id);
      expect(second.failed).not.toContain(failing.id);
      expect((await statusOf(failing.id)).error).toBe('UPLOAD_EXPIRED');
      expect((await statusOf(fresh.id)).status).toBe('DRAFT');
    });
  });

  describe('queue consumption', () => {
    beforeAll(() => processor.start());

    it('processes a real clip to READY with metadata and a JPEG thumbnail', async () => {
      const id = await uploadAndComplete(generateClip(), 'sample');

      const video = await settle(id);

      expect(video.status).toBe('READY');
      expect(video.duration).toBeGreaterThan(0);
      expect(video.metadata).toMatchObject({
        width: 320,
        height: 180,
        mime: 'video/mp4',
      });
      const image = await storage.getObject(video.thumbnail_key!);
      const bytes = await image.Body!.transformToByteArray();
      expect([...bytes.slice(0, 2)]).toEqual([0xff, 0xd8]);
    }, 30000);

    it('ends an undecodable upload in ERROR/INVALID_VIDEO without retrying', async () => {
      const read = jest.spyOn(storage, 'getObject');
      const id = await uploadAndComplete(Buffer.from('bad'), 'bad');

      const video = await settle(id);

      expect(video).toMatchObject({ status: 'ERROR', error: 'INVALID_VIDEO' });
      const key = video.object_key;
      expect(read.mock.calls.filter(([k]) => k === key)).toHaveLength(1);
    }, 30000);

    it(`retries infrastructure failures ${VIDEO_JOB.ATTEMPTS} times, then ends in ERROR/PROCESSING_FAILED`, async () => {
      const { id, urls } = await videos.createDraft(userId, {
        title: 'flaky',
        size: 3,
      });
      const key = (await statusOf(id)).object_key;
      const read = (objectKey: string, range?: string) =>
        VideoStorageService.prototype.getObject.call(
          storage,
          objectKey,
          range,
        ) as ReturnType<VideoStorageService['getObject']>;
      const spy = jest
        .spyOn(storage, 'getObject')
        .mockImplementation((objectKey, range) =>
          objectKey === key
            ? Promise.reject(new Error('storage offline'))
            : read(objectKey, range),
        );
      await putPart(urls[0], Buffer.from('abc'));
      await videos.completeUpload(userId, id);

      const video = await settle(id, 20000);

      expect(video).toMatchObject({
        status: 'ERROR',
        error: 'PROCESSING_FAILED',
      });
      expect(spy.mock.calls.filter(([k]) => k === key)).toHaveLength(
        VIDEO_JOB.ATTEMPTS,
      );
    }, 30000);
  });
});
