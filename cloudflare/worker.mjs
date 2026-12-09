export { EnglishAccounts } from './account-object.mjs';
import { accountPath } from './account-auth.mjs';
import { audioDigestHeaders, wantsAudioDigest } from './audio-identity.mjs';

function matchesIfRange(ifRange, headers) {
  if (!ifRange) return true;
  if (ifRange.startsWith('W/')) return false;
  if (ifRange.startsWith('"')) return ifRange === headers.get('ETag');
  const requested = Date.parse(ifRange);
  const modified = Date.parse(headers.get('Last-Modified'));
  return Number.isFinite(requested) && Number.isFinite(modified) && modified <= requested;
}

// Native Assets currently ignores Range. Fetch the bounded audio file, then
// answer Safari's byte probes and seeks with a genuine partial response.
async function handleAudioRequest(request, env, path) {
  const sourceHeaders = new Headers(request.headers);
  sourceHeaders.delete('Range');
  sourceHeaders.delete('If-Range');
  const verifyAudio = wantsAudioDigest(request.method, path, sourceHeaders.get('X-English30-Verify-Audio'));
  sourceHeaders.delete('X-English30-Verify-Audio');
  if (verifyAudio) {
    sourceHeaders.delete('If-None-Match');
    sourceHeaders.delete('If-Modified-Since');
  }
  const source = await env.ASSETS.fetch(new Request(request, { method: 'GET', headers: sourceHeaders }));
  if (source.status !== 200) return source;
  const headers = new Headers(source.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('X-Content-Type-Options', 'nosniff');
  if (path.startsWith('/papers/audio/') && !headers.has('Cache-Control'))
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  if (request.method === 'HEAD') {
    if (verifyAudio) {
      const identity = await audioDigestHeaders(await source.arrayBuffer());
      const assetTag = headers.get('ETag');
      if (assetTag && !assetTag.startsWith('W/')) identity.ETag = assetTag;
      for (const [key, value] of Object.entries(identity)) headers.set(key, value);
      return new Response(null, { status: 200, headers });
    }
    // Assets HEAD drops Content-Length; its GET metadata has the real size.
    if (!headers.has('Content-Length'))
      headers.set('Content-Length', String((await source.arrayBuffer()).byteLength));
    else await source.body?.cancel();
    return new Response(null, { status: 200, headers });
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range') || '');
  if (!match || (!match[1] && !match[2]) || !matchesIfRange(request.headers.get('If-Range'), headers))
    return new Response(source.body, { status: 200, headers });
  const bytes = await source.arrayBuffer();
  const size = bytes.byteLength;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
    headers.set('Content-Range', `bytes */${size}`);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(new Uint8Array(bytes).subarray(start, end + 1), { status: 206, headers });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) {
      if (accountPath.test(path)) {
        if (!env.ENGLISH_ACCOUNTS)
          return Response.json(
            { error: '账号服务尚未配置。' },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
          );
        return env.ENGLISH_ACCOUNTS.get(env.ENGLISH_ACCOUNTS.idFromName('english30-v1')).fetch(request);
      }
      if (path === '/api/health' && ['GET', 'HEAD'].includes(request.method)) {
        const response = Response.json(
          { ok: true, release: env.RELEASE },
          { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } },
        );
        return request.method === 'HEAD' ? new Response(null, response) : response;
      }
      return new Response('Not found', { status: 404 });
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
    if (!path.startsWith('/audio/') && !path.startsWith('/papers/audio/')) return env.ASSETS.fetch(request);
    return handleAudioRequest(request, env, path);
  },
};
