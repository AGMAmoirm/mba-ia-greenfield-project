import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { Processor } from '../src/videos/processor';
import { Video } from '../src/videos/video.entity';
import { Storage } from '../src/videos/storage';

it('authorizes the channel, uploads directly, processes and delivers bytes', async () => {
  const m = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = m.createNestApplication();
  app.useGlobalFilters(new DomainExceptionFilter());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  const db = app.get(DataSource);
  const worker = new Processor(db.getRepository(Video), app.get(Storage));
  const user = randomUUID();
  const api = request(app.getHttpServer() as App);
  const token = 'Bearer ' + app.get(JwtService).sign({ sub: user });
  try {
    await db.query('INSERT INTO users(id,email,password) VALUES ($1,$2,$3)', [
      user,
      user + '@example.com',
      'unused',
    ]);
    await db.query(
      'INSERT INTO channels(user_id,name,nickname) VALUES ($1,$2,$2)',
      [user, user],
    );
    const clip = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=s=160x90:d=1',
      '-movflags',
      'frag_keyframe+empty_moov',
      '-f',
      'mp4',
      'pipe:1',
    ]);
    await api.post('/videos').expect(401);
    await api
      .post('/videos')
      .set('Authorization', token)
      .send({ title: 'large', size: 10000000001 })
      .expect(400);
    const draft = await api
      .post('/videos')
      .set('Authorization', token)
      .send({ title: 'clip', size: clip.length })
      .expect(201);
    const { id, urls } = draft.body as { id: string; urls: string[] };
    const base = '/videos/' + id;
    await api.get(base + '/stream').expect(404);
    await api
      .get(base)
      .set(
        'Authorization',
        'Bearer ' + app.get(JwtService).sign({ sub: randomUUID() }),
      )
      .expect(404);
    expect(
      (await fetch(urls[0], { method: 'PUT', body: new Uint8Array(clip) })).ok,
    ).toBe(true);
    await api
      .post(base + '/complete')
      .set('Authorization', token)
      .expect(200);
    worker.start();
    for (let i = 0; i < 60; i++) {
      const status = await api
        .get(base)
        .set('Authorization', token)
        .expect(200);
      if ((status.body as { status: string }).status === 'READY') break;
      await wait(200);
    }
    await api
      .get(base + '/thumbnail')
      .expect(200)
      .expect('Content-Type', /jpeg/);
    await api
      .get(base + '/stream')
      .expect(200)
      .expect('Content-Length', String(clip.length));
    await api
      .get(base + '/stream')
      .set('Range', 'bytes=1-8')
      .expect(206)
      .expect('Content-Range', 'bytes 1-8/' + clip.length)
      .expect('Content-Length', '8');
    await api
      .get(base + '/stream')
      .set('Range', 'bytes=' + clip.length + '-')
      .expect(416)
      .expect('Content-Range', 'bytes */' + clip.length);
    const download = await api
      .get(base + '/download')
      .expect(200)
      .expect('Content-Disposition', /attachment/);
    expect(download.body).toEqual(clip);
  } finally {
    await worker.close();
    await db.query('DELETE FROM channels WHERE user_id=$1', [user]);
    await db.query('DELETE FROM users WHERE id=$1', [user]);
    await app.close();
  }
}, 40000);
