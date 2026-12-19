import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { AppModule } from '../app.module';
import { VideoService } from './video.service';
import { Storage } from './storage';

describe('multipart', () => {
  let app: INestApplication;
  let db: DataSource;
  let service: VideoService;
  const user = randomUUID();
  beforeAll(async () => {
    const m = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = m.createNestApplication();
    await app.init();
    db = app.get(DataSource);
    service = app.get(VideoService);
    await db.runMigrations();
    await db.query('INSERT INTO users(id,email,password) VALUES ($1,$2,$3)', [
      user,
      user + '@example.com',
      'unused',
    ]);
    await db.query(
      'INSERT INTO channels(user_id,name,nickname) VALUES ($1,$2,$2)',
      [user, user],
    );
  });
  afterAll(async () => {
    await db.query('DELETE FROM channels WHERE user_id=$1', [user]);
    await db.query('DELETE FROM users WHERE id=$1', [user]);
    await app.close();
  });
  it('requires owner and complete parts, recovers a lost completion response', async () => {
    const { id, urls } = await service.start(user, { title: 'test', size: 3 });
    expect((await service.status(user, id)).status).toBe('DRAFT');
    await expect(service.complete(randomUUID(), id)).rejects.toMatchObject({
      httpStatus: 404,
    });
    await expect(service.complete(user, id)).rejects.toMatchObject({
      httpStatus: 400,
    });
    expect((await fetch(urls[0], { method: 'PUT', body: 'abc' })).status).toBe(
      200,
    );
    await app.get(Storage).complete(await service.owned(user, id));
    expect((await service.complete(user, id)).status).toBe('PROCESSING');
    expect((await service.complete(user, id)).status).toBe('PROCESSING');
  });
});
