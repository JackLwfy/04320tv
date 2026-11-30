import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseM3u } from '@/lib/m3u-parser';
import { curatedLiveChannels, curatedLiveSource } from '@/lib/curated-live';
import { GET } from './route';

const { checkUrl, fetchUpstream } = vi.hoisted(() => ({
  checkUrl: vi.fn(),
  fetchUpstream: vi.fn(),
}));
vi.mock('@/lib/ssrf', () => ({ checkLiveUrlAllowed: checkUrl }));
vi.mock('@/lib/fetch-utils', () => ({ fetchUpstream }));

beforeEach(() => {
  vi.stubEnv('PASSWORD', '');
  vi.stubEnv('LIVE_ENABLED', 'true');
  checkUrl.mockReset().mockResolvedValue({ ok: true });
  fetchUpstream.mockReset().mockRejectedValue(new Error('unexpected network access'));
});
afterEach(() => vi.unstubAllEnvs());

const request = (url = curatedLiveSource.url, format = 'json') => new Request(
  `https://04320.com/api/live/playlist?${new URLSearchParams({ url, format, force: '1' })}`,
);

describe('bundled live playlist', () => {
  it.each([curatedLiveSource.url, 'https://04320.com/live/curated.m3u'])(
    'returns %s without DNS, upstream fetch or a warm cache', async (url) => {
      const response = await GET(request(url));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        name: curatedLiveSource.name,
        channels: curatedLiveChannels,
        groups: ['地方台', '国际'],
      });
      expect(checkUrl).not.toHaveBeenCalled();
      expect(fetchUpstream).not.toHaveBeenCalled();
    },
  );

  it('exports the same curated channels as M3U without fetching', async () => {
    const response = await GET(request(curatedLiveSource.url, 'm3u'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('audio/x-mpegurl');
    expect(parseM3u(await response.text())).toEqual(curatedLiveChannels);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it('still enforces the live switch before serving the built-in catalogue', async () => {
    vi.stubEnv('LIVE_ENABLED', 'false');
    expect((await GET(request())).status).toBe(403);
    expect(checkUrl).not.toHaveBeenCalled();
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it('still enforces the site password before serving the built-in catalogue', async () => {
    vi.stubEnv('PASSWORD', 'test-password');
    expect((await GET(request())).status).toBe(401);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it('does not let a lookalike URL bypass normal source validation', async () => {
    checkUrl.mockResolvedValue({ ok: false, reason: 'blocked' });
    const url = 'https://example.com/live/curated.m3u';
    expect((await GET(request(url))).status).toBe(403);
    expect(checkUrl).toHaveBeenCalledWith(url);
    expect(fetchUpstream).not.toHaveBeenCalled();
  });

  it('keeps normal custom playlist fetching and parsing', async () => {
    const url = 'https://example.com/custom.m3u';
    fetchUpstream.mockResolvedValue(new Response('#EXTM3U\n#EXTINF:-1 group-title="自定义",测试频道\nhttps://example.com/video.m3u8'));
    const response = await GET(request(url));
    expect(response.status).toBe(200);
    expect((await response.json()).channels).toMatchObject([{ name: '测试频道', group: '自定义' }]);
    expect(checkUrl).toHaveBeenCalledWith(url);
    expect(fetchUpstream).toHaveBeenCalledWith(url, { timeoutMs: 15000, retries: 1, allowPrivate: true });
  });
});
