import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import {
  createUserWithChannel,
  generateClip,
  putPart,
  removeUser,
  waitFor,
} from '../src/test/video-fixtures';
import { VideoProcessorService } from '../src/videos/video-processor.service';

interface DraftBody {
  id: string;
  urls: string[];
}
interface RenewBody {
  totalParts: number;
  parts: { partNumber: number; url: string }[];
}

describe('Videos (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let api: ReturnType<typeof request>;
  let processor: VideoProcessorService;
  let userId: string;
  let owner: string;
  let stranger: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();
    db = app.get(DataSource);
    processor = app.get(VideoProcessorService);
    api = request(app.getHttpServer() as App);
    ({ userId } = await createUserWithChannel(db));
    const jwt = app.get(JwtService);
    owner = 'Bearer ' + jwt.sign({ sub: userId });
    stranger = 'Bearer ' + jwt.sign({ sub: randomUUID() });
  });

  afterAll(async () => {
    await processor.close();
    await removeUser(db, userId);
    await app.close();
  });

  it('POST /videos requires a token and validates size', async () => {
    await api.post('/videos').expect(401);
    await api
      .post('/videos')
      .set('Authorization', owner)
      .send({ title: 'large', size: 10_000_000_001 })
      .expect(400);
  });

  it('POST /videos returns 404 CHANNEL_NOT_FOUND for a user without channel', async () => {
    const response = await api
      .post('/videos')
      .set('Authorization', stranger)
      .send({ title: 'orphan', size: 3 })
      .expect(404);
    expect(response.body).toMatchObject({ error: 'CHANNEL_NOT_FOUND' });
  });

  it('POST /videos/:id/parts re-signs pending parts for the owner of a DRAFT only', async () => {
    const draft = await api
      .post('/videos')
      .set('Authorization', owner)
      .send({ title: 'resumable', size: 3 })
      .expect(201);
    const { id } = draft.body as DraftBody;
    const parts = `/videos/${id}/parts`;

    await api.post(parts).expect(401);
    await api.post(parts).set('Authorization', stranger).expect(404);
    await api
      .post('/videos/not-a-uuid/parts')
      .set('Authorization', owner)
      .expect(400);

    const renewed = await api
      .post(parts)
      .set('Authorization', owner)
      .expect(200);
    const body = renewed.body as RenewBody;
    expect(body).toMatchObject({ totalParts: 1, expiresIn: 3600 });
    expect(body.parts.map((part) => part.partNumber)).toEqual([1]);

    expect((await putPart(body.parts[0].url, Buffer.from('abc'))).ok).toBe(
      true,
    );
    const done = await api.post(parts).set('Authorization', owner).expect(200);
    expect((done.body as RenewBody).parts).toEqual([]);

    await api
      .post(`/videos/${id}/complete`)
      .set('Authorization', owner)
      .expect(200);
    const refused = await api
      .post(parts)
      .set('Authorization', owner)
      .expect(409);
    expect(refused.body).toMatchObject({ error: 'VIDEO_NOT_DRAFT' });
  });

  it('uploads directly to storage, processes and delivers bytes', async () => {
    const clip = generateClip('160x90');
    const draft = await api
      .post('/videos')
      .set('Authorization', owner)
      .send({ title: 'clip', size: clip.length })
      .expect(201);
    const { id, urls } = draft.body as DraftBody;
    const base = `/videos/${id}`;

    await api.get(`${base}/stream`).expect(404);
    await api.get(base).set('Authorization', stranger).expect(404);
    expect((await putPart(urls[0], clip)).ok).toBe(true);
    await api.post(`${base}/complete`).set('Authorization', owner).expect(200);

    processor.start();
    const status = await waitFor(
      async () =>
        (await api.get(base).set('Authorization', owner).expect(200)).body as {
          status: string;
          stream?: string;
        },
      (body) => body.status === 'READY' || body.status === 'ERROR',
      20000,
    );
    expect(status).toMatchObject({
      status: 'READY',
      stream: `${base}/stream`,
    });

    await api
      .get(`${base}/thumbnail`)
      .expect(200)
      .expect('Content-Type', /jpeg/);
    await api
      .get(`${base}/stream`)
      .expect(200)
      .expect('Accept-Ranges', 'bytes')
      .expect('Content-Length', String(clip.length));
    await api
      .get(`${base}/stream`)
      .set('Range', 'bytes=1-8')
      .expect(206)
      .expect('Content-Range', `bytes 1-8/${clip.length}`)
      .expect('Content-Length', '8');
    const unsatisfiable = await api
      .get(`${base}/stream`)
      .set('Range', `bytes=${clip.length}-`)
      .expect(416)
      .expect('Content-Range', `bytes */${clip.length}`);
    expect(unsatisfiable.body).toMatchObject({ error: 'INVALID_RANGE' });
    const download = await api
      .get(`${base}/download`)
      .expect(200)
      .expect('Content-Disposition', /attachment/);
    expect(download.body).toEqual(clip);
  }, 40000);
});
