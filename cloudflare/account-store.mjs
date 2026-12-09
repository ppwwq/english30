import { day, need, privateHeaders, sha } from './account-auth.mjs';

export const ACCOUNT_SCHEMA = [
  'CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,name TEXT UNIQUE,salt TEXT,password TEXT,recovery TEXT)',
  'CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,owner TEXT,expires INTEGER)',
  'CREATE TABLE IF NOT EXISTS limits(id TEXT PRIMARY KEY,expires INTEGER,count INTEGER)',
  'CREATE TABLE IF NOT EXISTS versions(owner TEXT,paper TEXT,v INTEGER,saved TEXT,summary TEXT,manifest TEXT,PRIMARY KEY(owner,paper,v))',
  'CREATE TABLE IF NOT EXISTS receipts(owner TEXT,kind TEXT,id TEXT,result TEXT,PRIMARY KEY(owner,kind,id))',
  'CREATE TABLE IF NOT EXISTS members(owner TEXT,paper TEXT,lesson TEXT,stamp TEXT,PRIMARY KEY(owner,paper,lesson,stamp))',
  'CREATE INDEX IF NOT EXISTS members_record ON members(owner,lesson,stamp)',
  'CREATE TABLE IF NOT EXISTS deleted_papers(owner TEXT,paper TEXT,PRIMARY KEY(owner,paper))',
  'CREATE TABLE IF NOT EXISTS deleted_members(owner TEXT,lesson TEXT,stamp TEXT,PRIMARY KEY(owner,lesson,stamp))',
  'CREATE TABLE IF NOT EXISTS learning(owner TEXT PRIMARY KEY,hash TEXT)',
  'CREATE TABLE IF NOT EXISTS objects(path TEXT PRIMARY KEY,owner TEXT,bytes INTEGER,created INTEGER,width INTEGER,height INTEGER)',
  'CREATE INDEX IF NOT EXISTS object_owner ON objects(owner)',
  'CREATE TABLE IF NOT EXISTS refs(owner TEXT,paper TEXT,v INTEGER,path TEXT,PRIMARY KEY(owner,paper,v,path))',
  'CREATE INDEX IF NOT EXISTS refs_path ON refs(path)',
  'CREATE TABLE IF NOT EXISTS missing_masters(hash TEXT PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS masters(hash TEXT PRIMARY KEY)',
];

export const privatePath = (owner, hash) => 'users/' + owner + '/' + hash;
export const masterPath = (hash) => 'originals/' + hash;
export const readingRecord = (r) => r?.module === 'reading' && !!r.details?.readingPaper;

export function readingFiles(record) {
  const { inkFiles = {}, reviewInkFiles = {} } = record.details.readingPaper;
  return [...Object.entries(inkFiles), ...Object.entries(reviewInkFiles)];
}

export const recordDigest = (record) => sha(JSON.stringify(record));

export async function bytesToRead(object) {
  need(object, '已保存文件暂时无法读取，请重试。', 503);
  return object.arrayBuffer();
}

export const DEFAULT_MAX_ACCOUNT_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_MAX_GLOBAL_BYTES = 8 * 1024 * 1024 * 1024;

export function createAccountStore(
  db,
  bucket,
  assets,
  { maxAccountBytes = DEFAULT_MAX_ACCOUNT_BYTES, maxGlobalBytes = DEFAULT_MAX_GLOBAL_BYTES } = {},
) {
  const { one, all, run, transaction } = db;
  for (const sql of ACCOUNT_SCHEMA) run(sql);

  let bookPromise;
  let maintenanceRequested = false;

  async function books() {
    return (bookPromise ||= assets('/papers/answer-books.json')
      .then(async (r) => {
        need(r.ok, '答题册页表未载入。', 503);
        return r.json();
      })
      .catch((e) => {
        bookPromise = null;
        throw e;
      }));
  }

  const receipt = (owner, kind, id) =>
    JSON.parse(
      one('SELECT result FROM receipts WHERE owner=? AND kind=? AND id=?', owner, kind, id)?.result || 'null',
    );
  const acknowledge = (owner, kind, id, result) =>
    run('INSERT INTO receipts VALUES (?,?,?,?)', owner, kind, id, JSON.stringify(result));
  const head = (owner, id) =>
    one('SELECT * FROM versions WHERE owner=? AND paper=? ORDER BY v DESC LIMIT 1', owner, id);
  const deleted = (owner, id) =>
    id && one('SELECT 1 FROM deleted_papers WHERE owner=? AND paper=?', owner, id);
  const learningHash = (owner) => one('SELECT hash FROM learning WHERE owner=?', owner)?.hash;
  const requireLiveAccount = (owner) =>
    need(one('SELECT id FROM users WHERE id=?', owner), '账号已退出。', 401);

  function requireLivePaper(owner, id) {
    need(!deleted(owner, id), '这份云端答卷已经删除。', 404, { code: 'PAPER_DELETED', paperId: id });
  }

  function version(owner, id, v) {
    requireLivePaper(owner, id);
    const num = Number(v);
    need(Number.isInteger(num) && num > 0, '找不到这份答卷或版本。', 404);
    const row = one('SELECT * FROM versions WHERE owner=? AND paper=? AND v=?', owner, id, num);
    need(row, '找不到这份答卷或版本。', 404);
    return row;
  }

  async function loadJson(owner, hash) {
    const bytes = await bytesToRead(await bucket.get(privatePath(owner, hash)));
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      need(false, '保存的数据格式无效。', 400);
    }
  }

  async function serveFile(path, type, missingMessage) {
    const file = await bucket.get(path);
    need(file, missingMessage, 503);
    return new Response(file.body, { headers: { ...privateHeaders, 'Content-Type': type } });
  }

  const touch = (path) => run('UPDATE objects SET created=? WHERE path=?', Date.now(), path);
  const globalUsed = () => one('SELECT COALESCE(SUM(bytes),0) AS n FROM objects').n;
  const hasGlobalCapacity = (extraBytes = 0) => globalUsed() + extraBytes <= maxGlobalBytes;

  async function put(owner, data, hash, size = {}, replaces) {
    const path = privatePath(owner, hash);
    if (one('SELECT path FROM objects WHERE path=?', path)) {
      touch(path);
      return hash;
    }
    const used = one('SELECT COALESCE(SUM(bytes),0) AS n FROM objects WHERE owner=?', owner).n;
    const reclaimed = replaces
      ? one(
          `SELECT bytes FROM objects WHERE path=? AND NOT EXISTS (
      SELECT 1 FROM refs WHERE path=objects.path AND paper<>'learning')`,
          privatePath(owner, replaces),
        )?.bytes || 0
      : 0;
    need(
      globalUsed() - reclaimed + data.byteLength <= maxGlobalBytes,
      '账号存储总容量已满，请稍后再试。',
      507,
    );
    need(
      used - reclaimed + data.byteLength <= maxAccountBytes,
      '账号文件空间已满，请清理不需要的答卷。',
      413,
    );
    await bucket.put(path, data);
    run(
      'INSERT OR IGNORE INTO objects VALUES (?,?,?,?,?,?)',
      path,
      owner,
      data.byteLength,
      Date.now(),
      size.width || 0,
      size.height || 0,
    );
    return hash;
  }

  async function putJson(owner, value, replaces) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    return put(owner, bytes, await sha(bytes), {}, replaces);
  }

  const addRef = (owner, paper, v, path) =>
    run('INSERT OR IGNORE INTO refs VALUES (?,?,?,?)', owner, paper, v, path);

  function retireUnreferenced(path) {
    run(
      'UPDATE objects SET created=0 WHERE path=? AND NOT EXISTS (SELECT 1 FROM refs WHERE path=?)',
      path,
      path,
    );
    maintenanceRequested = true;
  }

  function replaceLearning(owner, old, hash, backup) {
    run('INSERT OR REPLACE INTO learning VALUES (?,?)', owner, hash);
    run("DELETE FROM refs WHERE owner=? AND paper='learning'", owner);
    addRef(owner, 'learning', 0, privatePath(owner, hash));
    for (const record of backup.study.records.filter(readingRecord))
      for (const [, h] of readingFiles(record)) addRef(owner, 'learning', 0, privatePath(owner, h));
    if (old && old !== hash) retireUnreferenced(privatePath(owner, old));
  }

  async function cleanup(limit = 128) {
    const now = Date.now();
    run('DELETE FROM limits WHERE expires<?', now);
    run('DELETE FROM sessions WHERE expires<?', now);
    const garbage = all(
      'SELECT * FROM objects WHERE created<? AND NOT EXISTS (SELECT 1 FROM refs WHERE refs.path=objects.path) ORDER BY created LIMIT ?',
      now - day,
      limit,
    );
    for (const item of garbage) {
      // Delete each blob before its index row so partial failures never leave phantom HEAD 200 hits.
      await bucket.delete(item.path);
      run('DELETE FROM objects WHERE path=?', item.path);
    }
    const unused = all(
      "SELECT hash FROM masters WHERE NOT EXISTS (SELECT 1 FROM refs WHERE path='originals/'||hash) AND NOT EXISTS (SELECT 1 FROM objects WHERE owner='@freeze' AND path='pin/'||hash AND created>?) LIMIT ?",
      now - day,
      limit,
    );
    for (const { hash } of unused) {
      // Delete the blob before the index row so a failed storage delete retries on the next sweep.
      await bucket.delete(masterPath(hash));
      run('DELETE FROM masters WHERE hash=?', hash);
    }
  }

  return {
    books,
    receipt,
    acknowledge,
    head,
    deleted,
    learningHash,
    requireLiveAccount,
    requireLivePaper,
    version,
    loadJson,
    serveFile,
    put,
    putJson,
    touch,
    hasGlobalCapacity,
    addRef,
    retireUnreferenced,
    replaceLearning,
    cleanup,
    requestMaintenance: () => {
      maintenanceRequested = true;
    },
    takeMaintenanceRequest: () => {
      const requested = maintenanceRequested;
      maintenanceRequested = false;
      return requested;
    },
    hasMaintenanceRequest: () => maintenanceRequested,
  };
}
