import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createAccountApi } from '../cloudflare/account-api.mjs';
import { createPrivateFiles } from '../cloudflare/private-files.mjs';
import { jpegSize, paperPdf } from '../cloudflare/paper-pdf.mjs';
import { buildReadingPaperCatalogue } from '../web/reading-paper-catalogue.mjs';
import { emptyBackup, learningDelta } from '../web/account-learning.mjs';

const read = (name) => readFileSync(new URL('../' + name, import.meta.url));
const books = JSON.parse(read('web/papers/answer-books.json'));
const catalogue = JSON.parse(read('web/papers/catalogue.json'));
const sources = new Map(catalogue.sources.map((s) => [s.id, s]));
const approved = new Map(JSON.parse(read('assets-manifest.json')).files.map((f) => [f.path, f.sha256]));

test('all 30 A/B1 books keep safe distinct original pages, full Task coverage and separate Data Files', () => {
  const listening = Object.values(books).filter((book) => book.paper !== 1);
  assert.equal(listening.length, 30);
  let pages = 0,
    data = 0;
  for (const b of listening) {
    assert.deepEqual(b.taskChoices.map((c) => c.task).sort(), b.part === 'A' ? [1, 2, 3, 4] : [5, 6, 7]);
    const seen = new Set();
    for (const p of [...b.pages, ...b.data]) {
      assert.ok(!seen.has(p.key));
      seen.add(p.key);
      const source = sources.get(p.source);
      assert.ok(source && !source.containsAnswers && ['question', 'data'].includes(source.role));
      assert.equal(source.year, b.year);
      assert.equal(source.variant, b.variant);
      assert.equal(approved.get(p.src), p.originalHash);
      assert.equal(p.src, source.pages[p.number - 1].src.slice(2));
    }
    for (const task of b.taskChoices) assert.ok(b.pages.some((p) => p.number === task.page));
    pages += b.pages.length;
    data += b.data.length;
  }
  assert.equal(pages, 221);
  assert.equal(data, 131);
  assert.equal(books['2025-exam-B1'].data.length, 0);
  assert.equal(books['2025-exam-B1'].pages[11].source, 'p-0f9d7f187a64');
  assert.deepEqual(
    books['2020-exam-B1'].pages.map((p) => p.number),
    [12, 13, 14, 15],
  );
});

test('all 32 Paper 1 books preserve only the verified reading and answer pages in order', () => {
  let count = 0;
  for (const paper of buildReadingPaperCatalogue(catalogue.sources)) {
    for (const part of paper.parts) {
      count++;
      const book = books[`reading-${paper.year}-${paper.variant}-${part.id}`];
      assert.equal(book.paper, 1);
      assert.equal(book.taskChoices[0].lessonId, `reading-paper:${paper.year}-${paper.variant}:${part.id}`);
      assert.deepEqual(
        book.questions,
        part.questions.map((q) => q.number),
      );
      assert.equal(book.pages.length, part.pages.length);
      for (const [i, page] of book.pages.entries()) {
        const original = part.pages[i];
        assert.equal(page.key, original.id);
        assert.equal(page.originalHash, approved.get(page.src));
        assert.equal(page.writable, original.kind !== 'text');
        assert.notEqual(original.kind, 'reference');
      }
    }
  }
  assert.equal(count, 32);
});

function database(raw) {
  return {
    one: (q, ...v) => raw.prepare(q).get(...v),
    all: (q, ...v) => raw.prepare(q).all(...v),
    run: (q, ...v) => raw.prepare(q).run(...v),
    transaction(fn) {
      raw.exec('BEGIN');
      try {
        const r = fn();
        raw.exec('COMMIT');
        return r;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

test('a learning snapshot can replace the current one at quota and immediately releases the old object', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const files = createPrivateFiles(db);
  const api = createAccountApi(db, files, async () => new Response(null, { status: 404 }));
  const origin = 'https://english30.test';
  const register = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'quota-reader', password: 'quota-test-password' }),
    }),
  );
  assert.equal(register.status, 200);
  const { user } = await register.json();
  const cookie = register.headers.get('Set-Cookie').split(';')[0];
  const post = async (previous, next) => {
    const response = await api.fetch(
      new Request(origin + '/api/learning', {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json', 'X-English30-Owner': user.id },
        body: JSON.stringify({ saveId: crypto.randomUUID(), delta: learningDelta(previous, next) }),
      }),
    );
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const previous = emptyBackup();
  const first = structuredClone(previous);
  first.study.settings.startDate = '2026-11-26';
  const old = await post(previous, first);
  const oldPath = `users/${user.id}/${old.hash}`;
  const oldBytes = db.one('SELECT bytes FROM objects WHERE path=?', oldPath).bytes;
  db.run(
    'INSERT INTO objects VALUES (?,?,?,?,?,?)',
    `users/${user.id}/quota-fixture`,
    user.id,
    2 * 1024 * 1024 * 1024 - oldBytes,
    Date.now(),
    0,
    0,
  );
  const second = structuredClone(first);
  second.study.settings.startDate = '2026-11-27';
  const current = await post(first, second);
  assert.notEqual(current.hash, old.hash);
  assert.equal(files.get(oldPath), null);
  assert.equal(db.one('SELECT hash FROM learning WHERE owner=?', user.id).hash, current.hash);
});

test('private SQLite files round-trip over 2 MiB and an interrupted replacement preserves every old part', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const files = createPrivateFiles(db);
  const bytes = Uint8Array.from({ length: 2 * 1024 * 1024 + 17 }, (_, i) => (i * 31 + (i >>> 16)) % 251);
  files.put('users/a/page', bytes);
  files.put('users/b/page', Uint8Array.of(42));
  assert.deepEqual(new Uint8Array(await files.get('users/a/page').arrayBuffer()), bytes);
  assert.ok(db.one('SELECT max(length(data)) AS n FROM file_parts').n < 2 * 1024 * 1024);
  raw.exec(
    "CREATE TRIGGER simulate_full BEFORE INSERT ON file_parts WHEN NEW.part=1 BEGIN SELECT RAISE(ABORT,'full'); END",
  );
  assert.throws(() => files.put('users/a/page', new Uint8Array(bytes.length)), /full/);
  assert.deepEqual(new Uint8Array(await files.get('users/a/page').arrayBuffer()), bytes);
  raw.exec('DROP TRIGGER simulate_full');
  files.put('users/a/page', new Uint8Array());
  assert.equal((await files.get('users/a/page').arrayBuffer()).byteLength, 0);
  assert.deepEqual(new Uint8Array(await files.get('users/b/page').arrayBuffer()), Uint8Array.of(42));
  files.delete(['users/a/page', 'users/b/page']);
  assert.equal(files.get('users/a/page'), null);
  assert.equal(files.get('users/b/page'), null);
});

test('a confirmed save survives a verified missing original, preserves ordered Data File and retries just once', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = database(raw);
  const bucket = createPrivateFiles(db);
  const book = structuredClone(books['2014-exam-B1']);
  // A one-pixel RGB JPEG. A distinct JPEG comment identifies each simulated original.
  const pixel = Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z',
    'base64',
  );
  const originals = new Map();
  for (const page of [...book.pages, ...book.data]) {
    const label = Buffer.from(page.key);
    const comment = Buffer.from([0xff, 0xfe, 0, label.length + 2]);
    const bytes = Buffer.concat([pixel.subarray(0, 2), comment, label, pixel.subarray(2)]);
    page.width = page.height = 1;
    page.master = createHash('sha256').update(bytes).digest('hex');
    originals.set('/papers/print/' + page.master + '.jpg', bytes);
  }
  originals.delete('/papers/print/' + book.pages[0].master + '.jpg');
  const api = createAccountApi(db, bucket, async (url) => {
    if (url === '/papers/answer-books.json') return Response.json({ '2014-exam-B1': book });
    return originals.has(url) ? new Response(originals.get(url)) : new Response(null, { status: 404 });
  });
  const origin = 'https://english30.test';
  let headers = { 'Content-Type': 'application/json' };
  const call = (route, method = 'GET', value) =>
    api.fetch(
      new Request(origin + route, {
        method,
        headers,
        body: value === undefined ? undefined : JSON.stringify(value),
      }),
    );
  const signup = await call('/api/account/register', 'POST', {
    name: 'reader',
    password: 'paper-test-password',
  });
  const { user } = await signup.json();
  headers = {
    ...headers,
    Cookie: signup.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
  };
  const pages = [...book.pages, ...book.data];
  for (let i = 0; i < pages.length; i += 8) {
    const r = await call('/api/books/freeze', 'POST', {
      book: '2014-exam-B1',
      hashes: pages.slice(i, i + 8).map((p) => p.master),
    });
    assert.equal(r.status, 200);
  }
  const choice = book.taskChoices[0],
    record = {
      schemaVersion: 1,
      lessonId: choice.lessonId,
      savedAt: new Date().toISOString(),
      marks: {},
      moments: [],
      attempts: [{ id: crypto.randomUUID(), phase: 'first', results: {} }],
    };
  const paper = {
    id: crypto.randomUUID(),
    saveId: crypto.randomUUID(),
    base: 0,
    book: '2014-exam-B1',
    task: choice.task,
    lessonId: choice.lessonId,
    record,
    touched: [],
    appendices: [],
    includeData: true,
  };
  const first = await (await call('/api/papers', 'POST', paper)).json(),
    retry = await (await call('/api/papers', 'POST', paper)).json();
  assert.deepEqual(first, retry);
  assert.equal(first.version, 1);
  const route = '/api/papers/' + paper.id + '/versions/1';
  const detail = await (await call(route)).json();
  assert.equal(detail.missing, true);
  assert.equal(detail.pages.length, 14);
  assert.equal(detail.pages[0].missing, true);
  assert.equal(detail.pages[4].kind, 'data');
  assert.equal((await call(route + '/pages/1/image')).status, 404);
  const pdf = await call(route + '/pdf');
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.match(bytes.toString('latin1'), /Original page unavailable/);
  assert.match(bytes.toString('latin1'), /\/Count 14 /);
  const page = await call(route + '/pages/2/image');
  assert.equal(
    createHash('sha256')
      .update(Buffer.from(await page.arrayBuffer()))
      .digest('hex'),
    book.pages[1].master,
  );
  const deleted = await call('/api/papers/' + paper.id, 'DELETE');
  assert.equal(deleted.status, 200);
  assert.deepEqual(await (await call('/api/papers')).json(), []);
  assert.equal((await (await call(route)).json()).code, 'PAPER_DELETED');
  assert.deepEqual(Object.keys(db.one('SELECT * FROM deleted_papers')), ['owner', 'paper']);
  assert.deepEqual(Object.keys(db.one('SELECT * FROM deleted_members')), ['owner', 'lesson', 'stamp']);
  assert.equal(db.one('SELECT count(*) AS n FROM versions').n, 0);
  raw.close();
});

test('account API enforces strict routes, safe JSON validation, and Secure cookie clearing on HTTPS', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const api = createAccountApi(db, createPrivateFiles(db), async () => new Response(null, { status: 404 }));
  const origin = 'https://english30.test';
  const register = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'strict-user', password: 'strict-test-password' }),
    }),
  );
  assert.equal(register.status, 200);
  const { user } = await register.json();
  const cookie = register.headers.get('Set-Cookie').split(';')[0];
  const authHeaders = { Cookie: cookie, 'X-English30-Owner': user.id, 'Content-Type': 'application/json' };

  // Trailing path segments and malformed receipt IDs must 404 instead of falling through.
  assert.equal(
    (await api.fetch(new Request(origin + '/api/learning/receipts/not-a-uuid', { headers: authHeaders })))
      .status,
    404,
  );
  assert.equal(
    (await api.fetch(new Request(origin + '/api/learning/extra', { headers: authHeaders }))).status,
    404,
  );
  assert.equal(
    (await api.fetch(new Request(origin + '/api/account/me/extra', { headers: authHeaders }))).status,
    404,
  );

  // Non-object JSON and missing delta shapes return clean Chinese 400 errors without raw TypeError messages.
  for (const payload of ['null', '[]', JSON.stringify({ saveId: crypto.randomUUID(), delta: {} })]) {
    const bad = await api.fetch(
      new Request(origin + '/api/learning', { method: 'POST', headers: authHeaders, body: payload }),
    );
    assert.equal(bad.status, 400);
    const body = await bad.json();
    assert.doesNotMatch(body.error, /TypeError|Cannot read/i);
  }

  // Account deletion over HTTPS must include Secure on the clearing cookie.
  const del = await api.fetch(
    new Request(origin + '/api/account/delete', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ password: 'strict-test-password' }),
    }),
  );
  assert.equal(del.status, 200);
  assert.match(del.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.match(del.headers.get('Set-Cookie'), /;\s*Secure/);
});

test('paperPdf escapes parentheses and jpegSize handles padded markers safely', async () => {
  const paddedJpeg = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xff, 0xd0, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03, 0x01, 0x11,
    0x00,
  ]);
  assert.deepEqual(jpegSize(paddedJpeg), { width: 32, height: 16 });
  assert.equal(jpegSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x05])), null);

  const blob = await paperPdf(
    [{ width: 100, height: 200, missing: true, part: 'A(1)', number: 2 }],
    async () => {
      throw new Error('should not read missing page');
    },
  );
  const text = Buffer.from(await blob.arrayBuffer()).toString('latin1');
  assert.match(text, /Original page unavailable - A\\\(1\\\) \/ 2/);
});

test('2.1 unpackRecord rejects excessive attempts or unpacked ink amplification before expanding blobs', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const baseFiles = createPrivateFiles(db);
  let reads = 0;
  const files = {
    put: (k, v) => baseFiles.put(k, v),
    delete: (k) => baseFiles.delete(k),
    get(k) {
      reads++;
      return baseFiles.get(k);
    },
  };
  const api = createAccountApi(db, files, async () => new Response(null, { status: 404 }));
  const origin = 'https://english30.test';
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'amp-user', password: 'amp-test-password' }),
    }),
  );
  const { user } = await reg.json();
  const headers = {
    Cookie: reg.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
    'Content-Type': 'application/json',
  };
  const inkJson = new TextEncoder().encode(JSON.stringify({ 'p-1:1': [] }));
  const inkHash = createHash('sha256').update(inkJson).digest('hex');
  const put = await api.fetch(
    new Request(origin + '/api/ink/' + inkHash, { method: 'PUT', headers, body: inkJson }),
  );
  assert.equal(put.status, 200);
  reads = 0;
  const attempts = Array.from({ length: 80 }, () => ({
    id: crypto.randomUUID(),
    phase: 'first',
    results: {},
    inkFiles: { 'p-1:1': inkHash },
  }));
  const res = await api.fetch(
    new Request(origin + '/api/learning', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        saveId: crypto.randomUUID(),
        delta: {
          sets: {
            listening: [
              {
                schemaVersion: 1,
                lessonId: 'paper-2025-exam-a-task-1',
                savedAt: new Date().toISOString(),
                marks: {},
                moments: [],
                attempts,
              },
            ],
            records: [],
          },
          removed: { listening: [], records: [] },
        },
      }),
    }),
  );
  assert.equal(res.status, 400);
  assert.equal(reads, 0, `unpackRecord should reject >64 attempts before reading blobs (read ${reads}x)`);
});

test('2.2 paperPdf rejects total source bytes above ceiling with 413', async () => {
  const big = new Uint8Array(1024);
  const pages = Array.from({ length: 5 }, (_, i) => ({
    width: 100,
    height: 100,
    missing: false,
    key: 'p:' + i,
  }));
  await assert.rejects(
    () => paperPdf(pages, async () => big.buffer, { maxBytes: 2500 }),
    (e) => e.status === 413,
  );
});

test('2.3 per-account cap is 2 GiB (413) and global DO cap returns 507 on put and register', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const files = createPrivateFiles(db);
  const api = createAccountApi(db, files, async () => new Response(null, { status: 404 }), {
    maxGlobalBytes: 5000,
  });
  const origin = 'https://english30.test';
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cap-user', password: 'cap-test-password' }),
    }),
  );
  assert.equal(reg.status, 200);
  const { user } = await reg.json();
  const headers = {
    Cookie: reg.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
  };
  // Fill global bytes to cap
  db.run('INSERT INTO objects VALUES (?,?,?,?,?,?)', 'users/other/fill', 'other', 4990, Date.now(), 0, 0);
  const ink = new TextEncoder().encode(JSON.stringify({ 'p-1:1': [] }));
  const hash = createHash('sha256').update(ink).digest('hex');
  const putOverGlobal = await api.fetch(
    new Request(origin + '/api/ink/' + hash, { method: 'PUT', headers, body: ink }),
  );
  assert.equal(putOverGlobal.status, 507);
  db.run('INSERT INTO objects VALUES (?,?,?,?,?,?)', 'users/other/fill2', 'other', 10, Date.now(), 0, 0);
  const regOverGlobal = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cap-user-2', password: 'cap-test-password' }),
    }),
  );
  assert.equal(regOverGlobal.status, 507);
  // Also verify per-account cap returns 413 when global cap has plenty of headroom
  const raw2 = new DatabaseSync(':memory:');
  t.after(() => raw2.close());
  const db2 = database(raw2);
  const api2 = createAccountApi(
    db2,
    createPrivateFiles(db2),
    async () => new Response(null, { status: 404 }),
  );
  const reg2 = await api2.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cap-acct', password: 'cap-test-password' }),
    }),
  );
  const { user: u2 } = await reg2.json();
  db2.run(
    'INSERT INTO objects VALUES (?,?,?,?,?,?)',
    `users/${u2.id}/almost-2gb`,
    u2.id,
    2 * 1024 * 1024 * 1024 - 4,
    Date.now(),
    0,
    0,
  );
  const over2gb = await api2.fetch(
    new Request(origin + '/api/ink/' + hash, {
      method: 'PUT',
      headers: {
        Cookie: reg2.headers.get('Set-Cookie').split(';')[0],
        'X-English30-Owner': u2.id,
      },
      body: ink,
    }),
  );
  assert.equal(over2gb.status, 413);
});

test('2.5 HEAD and duplicate PUT refresh objects.created so cleanup cannot delete blob before save', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const files = createPrivateFiles(db);
  const api = createAccountApi(db, files, async () => new Response(null, { status: 404 }));
  const origin = 'https://english30.test';
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'refresh-user', password: 'refresh-test-password' }),
    }),
  );
  const { user } = await reg.json();
  const headers = {
    Cookie: reg.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
  };
  const ink = new TextEncoder().encode(JSON.stringify({ 'p-1:1': [] }));
  const hash = createHash('sha256').update(ink).digest('hex');
  assert.equal(
    (await api.fetch(new Request(origin + '/api/ink/' + hash, { method: 'PUT', headers, body: ink }))).status,
    200,
  );
  // Simulate retired blob with created=0
  db.run('UPDATE objects SET created=0 WHERE path=?', `users/${user.id}/${hash}`);
  // HEAD hit must refresh created so immediate cleanup keeps it
  assert.equal(
    (await api.fetch(new Request(origin + '/api/ink/' + hash, { method: 'HEAD', headers }))).status,
    200,
  );
  await api.cleanup();
  assert.ok(files.get(`users/${user.id}/${hash}`), 'blob should survive cleanup after HEAD refresh');
});

test('2.6 failed maintenance cleanup does not break queued requests with unhandled rejection', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const baseFiles = createPrivateFiles(db);
  let releaseDelete;
  const bucket = {
    ...baseFiles,
    delete() {
      return new Promise((_, reject) => {
        releaseDelete = () => reject(new Error('transient delete failure'));
      });
    },
  };
  const api = createAccountApi(db, bucket, async () => new Response(null, { status: 404 }));
  db.run('INSERT INTO objects VALUES (?,?,?,?,?,?)', 'users/x/old', 'x', 10, 0, 0, 0);
  const cleanupPromise = api.cleanup().catch(() => {});
  const queued = api.fetch(new Request('https://english30.test/api/account/me'));
  releaseDelete();
  await cleanupPromise;
  const reply = await queued;
  assert.equal(reply.status, 200);
});

test('2.7 cleanup deletes blobs before objects rows so partial delete failure leaves no phantom 200 on HEAD', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const baseFiles = createPrivateFiles(db);
  let calls = 0;
  const bucket = {
    put: (k, v) => baseFiles.put(k, v),
    get: (k) => baseFiles.get(k),
    async delete(keys) {
      for (const k of [keys].flat()) {
        calls++;
        if (calls === 2) throw new Error('second delete failed');
        baseFiles.delete(k);
      }
    },
  };
  const api = createAccountApi(db, bucket, async () => new Response(null, { status: 404 }));
  const origin = 'https://english30.test';
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'cleanup-user', password: 'cleanup-test-password' }),
    }),
  );
  const { user } = await reg.json();
  const headers = {
    Cookie: reg.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
  };
  const b1 = new TextEncoder().encode(JSON.stringify({ 'p-1:1': [] }));
  const b2 = new TextEncoder().encode(JSON.stringify({ 'p-1:2': [] }));
  const h1 = createHash('sha256').update(b1).digest('hex');
  const h2 = createHash('sha256').update(b2).digest('hex');
  await api.fetch(new Request(origin + '/api/ink/' + h1, { method: 'PUT', headers, body: b1 }));
  await api.fetch(new Request(origin + '/api/ink/' + h2, { method: 'PUT', headers, body: b2 }));
  db.run('UPDATE objects SET created=0 WHERE owner=?', user.id);
  await assert.rejects(() => api.cleanup(), /second delete failed/);
  // Whichever blob was actually deleted must NOT still return 200 on HEAD
  const p1Exists = !!baseFiles.get(`users/${user.id}/${h1}`);
  const head1 = await api.fetch(new Request(origin + '/api/ink/' + h1, { method: 'HEAD', headers }));
  assert.equal(head1.status, p1Exists ? 200 : 404);
});

test('2.8 and 2.9 savePaper rejects fork when base > 0 and retires orphan manifest on conflict', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const bucket = createPrivateFiles(db);
  const book = structuredClone(books['2014-exam-B1']);
  const api = createAccountApi(db, bucket, async (url) => {
    if (url === '/papers/answer-books.json') return Response.json({ '2014-exam-B1': book });
    return new Response(null, { status: 404 });
  });
  const origin = 'https://english30.test';
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'fork-user', password: 'fork-test-password' }),
    }),
  );
  const { user } = await reg.json();
  const headers = {
    Cookie: reg.headers.get('Set-Cookie').split(';')[0],
    'X-English30-Owner': user.id,
    'Content-Type': 'application/json',
  };
  const pages = [...book.pages, ...book.data];
  for (let i = 0; i < pages.length; i += 8) {
    await api.fetch(
      new Request(origin + '/api/books/freeze', {
        method: 'POST',
        headers,
        body: JSON.stringify({ book: '2014-exam-B1', hashes: pages.slice(i, i + 8).map((p) => p.master) }),
      }),
    );
  }
  const choice = book.taskChoices[0];
  const makePaper = (id, base, extra = {}) => ({
    id,
    saveId: crypto.randomUUID(),
    base,
    book: '2014-exam-B1',
    task: choice.task,
    lessonId: choice.lessonId,
    record: {
      schemaVersion: 1,
      lessonId: choice.lessonId,
      savedAt: new Date().toISOString(),
      marks: {},
      moments: [],
      attempts: [{ id: crypto.randomUUID(), phase: 'first', results: {} }],
    },
    touched: [],
    appendices: [],
    includeData: false,
    ...extra,
  });
  const paperId = crypto.randomUUID();
  const v1 = await api.fetch(
    new Request(origin + '/api/papers', {
      method: 'POST',
      headers,
      body: JSON.stringify(makePaper(paperId, 0)),
    }),
  );
  assert.equal(v1.status, 200);
  // 2.9: base > 0 with fork must return 400
  const badFork = await api.fetch(
    new Request(origin + '/api/papers', {
      method: 'POST',
      headers,
      body: JSON.stringify(makePaper(paperId, 1, { fork: { id: crypto.randomUUID(), version: 1 } })),
    }),
  );
  assert.equal(badFork.status, 400);
  // 2.8: racing transaction failure must retire the orphaned manifest blob
  const origTx = db.transaction;
  let tripped = false;
  db.transaction = (fn) => {
    if (!tripped) {
      tripped = true;
      throw Object.assign(new Error('模拟并发冲突'), { status: 409 });
    }
    return origTx(fn);
  };
  const countBefore = db.one('SELECT COUNT(*) AS n FROM objects WHERE owner=?', user.id).n;
  const conflict = await api.fetch(
    new Request(origin + '/api/papers', {
      method: 'POST',
      headers,
      body: JSON.stringify(makePaper(paperId, 1)),
    }),
  );
  db.transaction = origTx;
  assert.equal(conflict.status, 409);
  await api.cleanup();
  assert.equal(
    db.one('SELECT COUNT(*) AS n FROM objects WHERE owner=?', user.id).n,
    countBefore,
    'orphan manifest from failed savePaper transaction must be retired and cleaned',
  );
});

test('2.11, 2.12, 2.14, 2.15, 2.17 auth rate limits, session revocation, 400 validation, freeze & Content-Type', async (t) => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  const db = database(raw);
  const files = createPrivateFiles(db);
  const api = createAccountApi(db, files, async (url) => {
    if (url === '/papers/answer-books.json') return Response.json({ '2014-exam-B1': books['2014-exam-B1'] });
    return new Response(null, { status: 404 });
  });
  const origin = 'https://english30.test';
  // 2.17: case/whitespace-insensitive Content-Type accepted
  const reg = await api.fetch(
    new Request(origin + '/api/account/register', {
      method: 'POST',
      headers: { 'Content-Type': 'Application/JSON ; charset=utf-8' },
      body: JSON.stringify({ name: 'hardened-user', password: 'hardened-password-1' }),
    }),
  );
  assert.equal(reg.status, 200, 'mixed-case Content-Type with space before semicolon should work');
  const { user } = await reg.json();
  const oldCookie = reg.headers.get('Set-Cookie').split(';')[0];

  // 2.14: re-login with existing cookie revokes old session token
  const relogin = await api.fetch(
    new Request(origin + '/api/account/login', {
      method: 'POST',
      headers: { Cookie: oldCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'hardened-user', password: 'hardened-password-1' }),
    }),
  );
  assert.equal(relogin.status, 200);
  const newCookie = relogin.headers.get('Set-Cookie').split(';')[0];
  const oldMe = await (
    await api.fetch(new Request(origin + '/api/account/me', { headers: { Cookie: oldCookie } }))
  ).json();
  assert.equal(oldMe.user, null, 'replaced session cookie must be revoked on re-login');

  const authHeaders = {
    Cookie: newCookie,
    'X-English30-Owner': user.id,
    'Content-Type': 'application/json',
  };

  // 2.17: freeze({ book: 'constructor', hashes: [] }) must reject with 400
  const protoFreeze = await api.fetch(
    new Request(origin + '/api/books/freeze', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ book: 'constructor', hashes: [] }),
    }),
  );
  assert.equal(protoFreeze.status, 400);

  // 2.15: validateStudyState errors like '单项文本过长。' must return 400, not 500
  const tooLongText = await api.fetch(
    new Request(origin + '/api/learning', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        saveId: crypto.randomUUID(),
        delta: {
          sets: {
            listening: [],
            records: [
              {
                id: crypto.randomUUID(),
                module: 'writing',
                taskId: 't1',
                savedAt: new Date().toISOString(),
                phase: 'first',
                assisted: false,
                answers: { q1: 'x'.repeat(20000) },
                score: null,
              },
            ],
          },
          removed: { listening: [], records: [] },
        },
      }),
    }),
  );
  assert.equal(tooLongText.status, 400, 'validation error must be 400, not 500');

  // 2.11: POST /api/account/delete must rate-limit repeated wrong passwords with 429
  let deleteStatus = 403;
  for (let i = 0; i < 20; i++) {
    const r = await api.fetch(
      new Request(origin + '/api/account/delete', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ password: 'wrong-password-' + i }),
      }),
    );
    deleteStatus = r.status;
    if (deleteStatus === 429) break;
  }
  assert.equal(deleteStatus, 429, 'account delete password verification must be rate-limited');

  // 2.12: distributed IPs targeting the same username must hit per-username 429 limit
  let loginStatus = 401;
  for (let i = 0; i < 40; i++) {
    const r = await api.fetch(
      new Request(origin + '/api/account/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': `198.51.100.${i + 1}`,
        },
        body: JSON.stringify({ name: 'hardened-user', password: 'wrong-password-123' }),
      }),
    );
    loginStatus = r.status;
    if (loginStatus === 429) break;
  }
  assert.equal(loginStatus, 429, 'per-username login rate limit must trigger across rotating IPs');
});

test('2.13 and 2.16 local-accounts ignores spoofed CF-Connecting-IP and handles bad Host safely', async (t) => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createLocalAccounts } = await import('../scripts/local-accounts.mjs');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'e30-local-auth-'));
  const handler = await createLocalAccounts(path.resolve('web'), dir);
  t.after(() => {
    handler.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { Readable } = await import('node:stream');
  const callLocal = async (urlPath, headers, bodyObj) => {
    const buf = bodyObj ? Buffer.from(JSON.stringify(bodyObj)) : Buffer.alloc(0);
    const req = Readable.from(buf.length ? [buf] : []);
    req.method = bodyObj ? 'POST' : 'GET';
    req.url = urlPath;
    req.headers = headers;
    req.socket = { remoteAddress: '127.0.0.1' };
    return new Promise((resolve) => {
      const res = {
        statusCode: 0,
        headers: {},
        chunks: [],
        writeHead(status, h) {
          this.statusCode = status;
          this.headers = h || {};
        },
        end(data) {
          if (data) this.chunks.push(Buffer.from(data));
          resolve({ status: this.statusCode, body: Buffer.concat(this.chunks).toString('utf8') });
        },
        write(data) {
          this.chunks.push(Buffer.from(data));
        },
        on() {
          return this;
        },
        once() {
          return this;
        },
        emit() {},
        destroy() {
          resolve({ status: this.statusCode || 500, body: '' });
        },
      };
      handler(req, res).catch((err) => resolve({ status: -1, error: err }));
    });
  };
  // 2.16: malformed Host must return 400, not throw
  const badHost = await callLocal('/api/account/me', { host: 'bad host name:abc' });
  assert.equal(badHost.status, 400);
  // 2.13: rotating spoofed CF-Connecting-IP must NOT bypass register limit (12/15min)
  let regStatus = 200;
  for (let i = 0; i < 15; i++) {
    const r = await callLocal(
      '/api/account/register',
      {
        host: '127.0.0.1:4173',
        'content-type': 'application/json',
        'cf-connecting-ip': `203.0.113.${i + 1}`,
      },
      { name: `spoof-u-${i}`, password: 'spoof-test-password' },
    );
    regStatus = r.status;
    if (regStatus === 429) break;
  }
  assert.equal(regStatus, 429, 'spoofing CF-Connecting-IP locally must not bypass register rate limit');
});
