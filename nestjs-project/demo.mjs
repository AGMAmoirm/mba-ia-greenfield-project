// Run on the host to exercise public presigned URLs and the separate worker.
import { execFileSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import assert from 'node:assert/strict';

const api = process.env.API_URL ?? 'http://127.0.0.1:8404';
const mail = process.env.MAIL_URL ?? 'http://127.0.0.1:8405';
const account = {
  email: randomUUID() + '@example.com',
  password: randomUUID(),
};
let token;
async function call(url, body, retry = true) {
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && token && retry && url.startsWith(api + '/videos')) {
    token = (await call(api + '/auth/login', account, false)).access_token;
    return call(url, body, false);
  }
  if (!res.ok)
    throw new Error('HTTP ' + res.status + ' ' + new URL(url).pathname);
  return res.status === 204 ? null : res.json();
}

await call(api + '/auth/register', account);
let message;
for (let i = 0; i < 40 && !message; i++) {
  const list = await call(mail + '/api/v1/messages');
  message = list.messages.find((m) =>
    m.To.some((t) => t.Address === account.email),
  );
  if (!message) await pause(250);
}
assert(message, 'Mailpit timeout');
const { HTML } = await call(mail + '/api/v1/message/' + message.ID);
const code = HTML.match(/confirm-email\?token=([a-zA-Z0-9_-]+)/)?.[1];
assert(code, 'Missing confirmation token');
await call(api + '/auth/confirm-email?token=' + code);
token = (await call(api + '/auth/login', account)).access_token;
assert(token);
const clip = execFileSync('docker', [
  'compose',
  'exec',
  '-T',
  'nestjs-api',
  'ffmpeg',
  '-v',
  'error',
  '-f',
  'lavfi',
  '-i',
  'testsrc2=s=640x360:d=2',
  '-movflags',
  'frag_keyframe+empty_moov',
  '-f',
  'mp4',
  'pipe:1',
]);
// Generate MP4 free boxes one part at a time, including the boundary test.
const partSize = 64 * 1024 * 1024;
const total = process.argv.includes('--10gb')
  ? 10_000_000_000
  : partSize + clip.length;
const source = createHash('sha256');
const draft = await call(api + '/videos', {
  title: 'Demonstra��o StreamTube',
  size: total,
});
assert.equal(draft.status, 'DRAFT');
assert.equal(draft.partSize, partSize);
assert.equal(draft.urls.length, Math.ceil(total / partSize));
// Presigned URLs expire (draft.expiresIn seconds). When a PUT is refused,
// POST /videos/:id/parts re-signs only the pending parts and the upload resumes.
const urls = [...draft.urls];
let renewals = 0;
async function putPart(index, body) {
  let put = await fetch(urls[index], { method: 'PUT', body });
  if (put.status === 403) {
    const renewed = await call(api + '/videos/' + draft.id + '/parts', {});
    for (const part of renewed.parts) urls[part.partNumber - 1] = part.url;
    renewals++;
    put = await fetch(urls[index], { method: 'PUT', body });
  }
  return put;
}
for (const index of draft.urls.keys()) {
  const body = Buffer.alloc(Math.min(partSize, total - index * partSize));
  const offset = index === 0 ? clip.length : 0;
  if (!index) clip.copy(body);
  body.writeUInt32BE(body.length - offset, offset);
  body.write('free', offset + 4);
  source.update(body);
  const put = await putPart(index, body);
  assert(put.ok, 'PUT ' + put.status);
  if (index % 10 === 0) {
    assert((await fetch(api + '/')).ok);
    console.log('PUT', index + 1, '/', draft.urls.length);
  }
}
const base = api + '/videos/' + draft.id;
let state = await call(base + '/complete', {});
for (let i = 0; i < 1800 && state.status === 'PROCESSING'; i++) {
  await pause(1000);
  state = await call(base);
}
assert.equal(state.status, 'READY');
const range = await fetch(api + state.stream, {
  headers: { Range: 'bytes=8-31' },
});
assert.equal(range.status, 206);
assert.deepEqual(Buffer.from(await range.arrayBuffer()), clip.subarray(8, 32));
assert.equal(
  (
    await fetch(api + state.stream, {
      headers: { Range: 'bytes=' + total + '-' },
    })
  ).status,
  416,
);
const image = await fetch(api + state.thumbnail);
assert.equal(image.headers.get('content-type'), 'image/jpeg');
assert.equal(Buffer.from(await image.arrayBuffer()).readUInt16BE(), 0xffd8);
const download = await fetch(api + state.download);
assert.match(download.headers.get('content-disposition'), /attachment/);
const hash = createHash('sha256');
for await (const chunk of download.body) hash.update(chunk);
assert.equal(hash.digest('hex'), source.digest('hex'));
console.log(
  JSON.stringify(
    {
      status: state.status,
      parts: draft.urls.length,
      renewals,
      bytes: total,
      duration: state.duration,
      range: range.status,
      invalidRange: 416,
      identical: true,
      stream: api + state.stream,
      thumbnail: api + state.thumbnail,
    },
    null,
    2,
  ),
);
