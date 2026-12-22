import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { DataSource } from 'typeorm';

/** Inserts a confirmed user with its channel straight in the test DB. */
export async function createUserWithChannel(
  db: DataSource,
): Promise<{ userId: string; channelId: string }> {
  const userId = randomUUID();
  await db.query(
    'INSERT INTO users(id, email, password, is_confirmed) VALUES ($1, $2, $3, true)',
    [userId, `${userId}@example.com`, 'unused'],
  );
  const [{ id: channelId }] = await db.query<{ id: string }[]>(
    'INSERT INTO channels(user_id, name, nickname) VALUES ($1, $2, $2) RETURNING id',
    [userId, userId.replace(/-/g, '').slice(0, 30)],
  );
  return { userId, channelId };
}

/** Removes the user; channel and videos go by ON DELETE CASCADE. */
export async function removeUser(
  db: DataSource,
  userId: string,
): Promise<void> {
  await db.query('DELETE FROM channels WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM users WHERE id = $1', [userId]);
}

/** A real 1-second H.264 MP4 produced by the ffmpeg installed in the image. */
export function generateClip(size = '320x180'): Buffer {
  return execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=blue:s=${size}:d=1`,
    '-c:v',
    'libx264',
    '-movflags',
    'frag_keyframe+empty_moov',
    '-f',
    'mp4',
    'pipe:1',
  ]);
}

/** PUTs bytes to a presigned part URL (the same call an external client does). */
export async function putPart(url: string, body: Buffer): Promise<Response> {
  return fetch(url, { method: 'PUT', body: new Uint8Array(body) });
}

/** Polls `read` until `done` holds or the timeout elapses. */
export async function waitFor<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await wait(150);
    value = await read();
  }
  return value;
}
