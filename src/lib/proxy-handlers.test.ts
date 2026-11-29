import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleProxyRequest } from './proxy-handlers';

const { fetchSafe, blocked } = vi.hoisted(() => ({ fetchSafe: vi.fn(), blocked: vi.fn() }));
vi.mock('./api-guard', () => ({ guardRequest: () => null, jsonError: vi.fn() }));
vi.mock('./ssrf', () => ({ isValidProxyUrl: () => true, isBlockedByDNS: blocked, checkLiveUrlAllowed: vi.fn() }));
vi.mock('./fetch-utils', () => ({ fetchWithSafeRedirects: fetchSafe }));
const target = 'https://img3.doubanio.com/view/photo/s_ratio_poster/public/test.jpg';
const request = () => new Request('https://04320.com/api/proxy?url=' + encodeURIComponent(target));

beforeEach(() => { vi.resetAllMocks(); blocked.mockResolvedValue(false); });

describe('poster proxy caching', () => {
  it('caches successful images for browser and shared CDN while preserving the body', async () => {
    fetchSafe.mockResolvedValue({ res: new Response('image', { headers: { 'content-type': 'image/jpeg' } }), finalUrl: target });
    const response = await handleProxyRequest(request(), target);
    expect(await response.text()).toBe('image');
    expect(response.headers.get('cache-control')).toContain('s-maxage=2592000');
    expect(fetchSafe.mock.calls[0][1].headers.Referer).toBe('https://movie.douban.com/');
  });
  it.each([418, 502])('does not cache an upstream %s response even if it claims to be an image', async status => {
    fetchSafe.mockResolvedValue({ res: new Response('unavailable', { status, headers: { 'content-type': 'image/jpeg' } }), finalUrl: target });
    const response = await handleProxyRequest(request(), target);
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('does not cache a connection failure', async () => {
    fetchSafe.mockRejectedValue(new Error('timeout'));
    const response = await handleProxyRequest(request(), target);
    expect(response.status).toBe(502);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
  it('retains the DNS private-network guard before any fetch', async () => {
    blocked.mockResolvedValue(true);
    expect((await handleProxyRequest(request(), target)).status).toBe(403);
    expect(fetchSafe).not.toHaveBeenCalled();
  });
});
