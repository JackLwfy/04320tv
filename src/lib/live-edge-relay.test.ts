import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowedTarget, authenticated, onRequest } from '../../edge-functions/api/live/cctv2.js';
import { signSession } from './auth';

const base = 'http://119.39.9.8:9901/tsfile/live/';
const request = (url = '') => new Request('https://04320.com/api/live/cctv2' + (url ? '?url=' + encodeURIComponent(url) : ''));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('restricted live edge relay', () => {
  it.each(['http://127.0.0.1/tsfile/live/0002_1.m3u8', base.replace('119.39.9.8', 'evil.test') + '0002_1.m3u8', base + '0003_1.m3u8', base + '../admin', base.replace('http://', 'http://user:pass@') + '0002_1.m3u8'])('rejects unapproved target %s', url => {
    expect(allowedTarget(url)).toBe(false);
  });
  it.each(['', 'test-proxy-secret'])('accepts existing site sessions with secret %s, rejects forged and expired ones', async secret => {
    vi.stubEnv('PASSWORD', 'test-password'); vi.stubEnv('PROXY_SECRET', secret);
    const env = { PASSWORD: 'test-password', PROXY_SECRET: secret };
    const r = request();
    expect(await authenticated(r, env)).toBe(false);
    r.headers.set('cookie', 'ltv_session=' + signSession().token);
    expect(await authenticated(r, env)).toBe(true);
    expect(await authenticated(r, { ...env, PASSWORD: 'changed' })).toBe(false);
    r.headers.set('cookie', 'ltv_session=1.' + '0'.repeat(64));
    expect(await authenticated(r, env)).toBe(false);
  });
  it('honors disabled live and password gates before fetching', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    expect((await onRequest({ request: request(), env: { LIVE_ENABLED: 'false' } })).status).toBe(403);
    expect((await onRequest({ request: request(), env: { PASSWORD: 'test' } })).status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rewrites segments and rejects cross-host playlists and redirects', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:5,\nlive_2_1_123.ts?key=abc'))
      .mockResolvedValueOnce(new Response('#EXTM3U\nhttp://127.0.0.1/private.ts'))
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }));
    vi.stubGlobal('fetch', fetcher);
    const first = await onRequest({ request: request(), env: {} });
    expect(await first.text()).toContain('/api/live/cctv2?url=' + encodeURIComponent(base + 'live_2_1_123.ts?key=abc'));
    expect((await onRequest({ request: request(), env: {} })).status).toBe(502);
    expect((await onRequest({ request: request(), env: {} })).status).toBe(502);
    expect(fetcher.mock.calls[0][1].redirect).toBe('manual');
  });
  it('streams identical segment bytes and preserves identity content length', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new Uint8Array([71, 0, 1]), { headers: { 'content-length': '3' } })));
    const response = await onRequest({ request: request(base + 'live_2_1_123.ts'), env: {} });
    expect(response.headers.get('content-length')).toBe('3');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([71, 0, 1]);
  });
});
