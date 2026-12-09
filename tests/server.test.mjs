import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { gunzipSync } from 'node:zlib';

test('3.2 local server emits ETag, answers 304 Not Modified, and gzips text assets when accepted', async (t) => {
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, PORT: '0' },
    stdio: 'pipe',
  });
  t.after(() => server.kill());
  const base = await new Promise((resolve, reject) => {
    let err = '';
    server.stdout.on('data', (d) => {
      const m = /English30:\s*(http:\/\/\S+)/.exec(String(d));
      if (m) resolve(m[1]);
    });
    server.stderr.on('data', (d) => (err += String(d)));
    server.on('exit', (c) => reject(new Error(`server exited ${c}: ${err}`)));
  });

  // Use raw http.request so Node fetch doesn't auto-decompress and hide Content-Encoding.
  const http = await import('node:http');
  const rawGet = (urlPath, headers = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(base + urlPath, { headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      });
      req.on('error', reject);
      req.end();
    });

  const plain = await rawGet('/app-shell.mjs', { 'Accept-Encoding': 'identity' });
  assert.equal(plain.status, 200);
  const etag = plain.headers.etag;
  assert.ok(etag, 'static asset response must include ETag');

  const notModified = await rawGet('/app-shell.mjs', { 'If-None-Match': etag });
  assert.equal(notModified.status, 304);
  assert.equal(notModified.body.length, 0);

  const gzipped = await rawGet('/app-shell.mjs', { 'Accept-Encoding': 'gzip, deflate' });
  assert.equal(gzipped.status, 200);
  assert.equal(gzipped.headers['content-encoding'], 'gzip');
  assert.deepEqual(gunzipSync(gzipped.body), plain.body);
  assert.ok(gzipped.body.length < plain.body.length, 'gzip output should be smaller than plain text');
});
