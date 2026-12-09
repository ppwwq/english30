import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createGzip } from 'node:zlib';
import { accountPath } from './cloudflare/account-auth.mjs';
import { audioDigestHeaders, wantsAudioDigest } from './cloudflare/audio-identity.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'web');
const compressible = new Set(['.html', '.css', '.mjs', '.js', '.json', '.svg', '.webmanifest']);
let accounts;
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
  '.woff2': 'font/woff2',
};
const server = http.createServer(async (req, res) => {
  try {
    const route = new URL(req.url, 'http://localhost').pathname;
    if (accountPath.test(route)) {
      try {
        accounts ||= import('./scripts/local-accounts.mjs')
          .then((m) =>
            m.createLocalAccounts(
              root,
              process.env.ENGLISH30_ACCOUNT_DIR || path.join(root, '..', '.local', 'accounts'),
            ),
          )
          .catch((error) => {
            accounts = null;
            throw error;
          });
        const handleAccount = await accounts;
        return await handleAccount(req, res);
      } catch (error) {
        console.error('Local account handler failed:', error?.message || error);
        if (!res.headersSent) {
          const payload = Buffer.from(JSON.stringify({ error: '账号服务暂时无法完成请求。' }));
          res.writeHead(500, {
            'Content-Type': 'application/json',
            'Content-Length': payload.length,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(payload);
        } else res.destroy();
        return;
      }
    }
    if (route === '/api/health' && ['GET', 'HEAD'].includes(req.method)) {
      const payload = Buffer.from(JSON.stringify({ ok: true, release: 'local' }));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : payload);
    }
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end();
    }
    const pathname = decodeURIComponent(route);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end();
    }
    const info = await stat(file);
    if (!info.isFile()) throw new Error('Not a file');
    const ext = path.extname(file);
    const etag = `"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
    const headers = {
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
    };
    if (wantsAudioDigest(req.method, pathname, req.headers['x-english30-verify-audio'])) {
      res.writeHead(200, { ...headers, ...(await audioDigestHeaders(await readFile(file))) });
      return res.end();
    }
    if (!req.headers.range && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end();
    }
    let start = 0,
      end = info.size - 1,
      status = 200;
    if (req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
        return res.end();
      }
      start = match[1] ? Number(match[1]) : Math.max(0, info.size - Number(match[2]));
      end = match[1] && match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
        return res.end();
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    }
    const useGzip =
      status === 200 &&
      req.method === 'GET' &&
      info.size >= 512 &&
      compressible.has(ext) &&
      /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
    if (useGzip) {
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
      res.writeHead(200, headers);
      createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(createGzip())
        .on('error', () => res.destroy())
        .pipe(res);
      return;
    }
    headers['Content-Length'] = info.size === 0 ? 0 : end - start + 1;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || info.size === 0) return res.end();
    createReadStream(file, { start, end })
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    if (!res.headersSent) {
      res.writeHead(404);
      res.end('Not found');
    } else res.destroy();
  }
});
const port = Number(process.env.PORT || 4173),
  host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`English30: http://${host}:${server.address().port}`));
