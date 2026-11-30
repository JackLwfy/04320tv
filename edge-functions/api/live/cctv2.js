// A deliberately narrow edge relay. Do not turn this into an arbitrary URL proxy:
// fixed public IP + exact channel paths avoid DNS rebinding and redirect SSRF.
const ORIGIN = 'http://119.39.9.8:9901';
const START = `${ORIGIN}/tsfile/live/0002_1.m3u8?key=txiptv&playlive=0&authid=0`;
const ROUTE = '/api/live/cctv2?url=';
const encoder = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');

export function allowedTarget(value) {
  try {
    const url = new URL(value);
    return url.origin === ORIGIN && !url.username && !url.password && !url.hash &&
      /^\/tsfile\/live\/(0002_1\.m3u8|live_2_1_\d+\.ts)$/.test(url.pathname);
  } catch { return false; }
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// Same ltv_session format and key derivation as src/lib/auth.ts, using Web Crypto.
export async function authenticated(request, env) {
  if (!env.PASSWORD) return true;
  const token = (request.headers.get('cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith('ltv_session='))?.slice(12);
  if (!token || !/^\d+\.[a-f0-9]{64}$/.test(token)) return false;
  const [payload, signature] = token.split('.');
  if (!Number.isSafeInteger(Number(payload)) || Number(payload) <= Date.now()) return false;
  const secret = env.PROXY_SECRET
    ? hex(await crypto.subtle.sign('HMAC', await hmacKey(env.PROXY_SECRET), encoder.encode(env.PASSWORD)))
    : hex(await crypto.subtle.digest('SHA-256', encoder.encode(env.PASSWORD + ':libretv::session-salt')));
  return crypto.subtle.verify('HMAC', await hmacKey(secret), Uint8Array.from(signature.match(/../g), b => parseInt(b, 16)), encoder.encode(payload));
}

export async function onRequest({ request, env }) {
  const error = (text, status) => new Response(JSON.stringify({ error: text }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (request.method !== 'GET') return error('仅支持 GET', 405);
  if (['false', '0'].includes((env.LIVE_ENABLED || '').trim().toLowerCase())) return error('直播功能已关闭', 403);
  if (!await authenticated(request, env)) return error('未登录', 401);
  const target = new URL(request.url).searchParams.get('url') || START;
  if (!allowedTarget(target)) return error('直播地址不在允许范围内', 403);
  let upstream;
  try {
    upstream = await fetch(target, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*', 'Accept-Encoding': 'identity' } });
  } catch { return error('直播源连接失败', 502); }
  if (upstream.status !== 200) {
    await upstream.body?.cancel();
    return error('直播源未返回有效内容', 502);
  }
  const headers = new Headers({ 'Cache-Control': 'no-store, no-transform' });
  if (new URL(target).pathname.endsWith('.m3u8')) {
    const text = await upstream.text();
    if (text.length > 32768 || !text.startsWith('#EXTM3U')) return error('直播清单无效', 502);
    // This specific source uses plain TS segments, without keys, maps or variants.
    if (/#EXT-X-(KEY|MAP|STREAM-INF|BYTERANGE)/.test(text)) return error('直播清单格式已改变', 502);
    let valid = true;
    const rewritten = text.split(/\r?\n/).map(line => {
      if (!line || line.startsWith('#')) return line;
      const url = new URL(line.trim(), target).href;
      if (!allowedTarget(url)) valid = false;
      return ROUTE + encodeURIComponent(url);
    }).join('\n');
    if (!valid) return error('直播分片地址不在允许范围内', 502);
    headers.set('Content-Type', 'application/vnd.apple.mpegurl');
    return new Response(rewritten, { headers });
  }
  headers.set('Content-Type', 'video/mp2t');
  // Preserve the advertised size for unencoded segments: a truncated stream must
  // not silently appear to be a complete HTTP 200 response to the HLS loader.
  const length = upstream.headers.get('content-length');
  if (length && /^\d+$/.test(length) && !upstream.headers.get('content-encoding')) headers.set('Content-Length', length);
  return new Response(upstream.body, { headers });
}
