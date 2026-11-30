import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleLiveStreamRequest } from './proxy-handlers';

const { fetchSafe } = vi.hoisted(() => ({ fetchSafe: vi.fn() }));
vi.mock('./api-guard', () => ({ guardRequest: () => null, jsonError: vi.fn() }));
vi.mock('./ssrf', () => ({ checkLiveUrlAllowed: async () => ({ ok: true }) }));
vi.mock('./fetch-utils', () => ({ fetchWithSafeRedirects: fetchSafe }));
afterEach(() => vi.resetAllMocks());
const target = 'https://example.test/live/segment.ts';
const request = () => new Request('https://04320.com/api/live/stream?url=' + encodeURIComponent(target));

describe('live segment response framing', () => {
  it('preserves finite segment length so downstream can detect truncated transfers', async () => {
    const bytes = new Uint8Array([71, 0, 1]);
    fetchSafe.mockResolvedValue({ res: new Response(bytes, { headers: { 'content-length': '3', 'content-type': 'video/mp2t' } }), finalUrl: target });
    const result = await handleLiveStreamRequest(request(), target);
    expect(result.headers.get('content-length')).toBe('3');
    expect([...new Uint8Array(await result.arrayBuffer())]).toEqual([...bytes]);
    expect(result.headers.get('cache-control')).toBe('no-store, no-transform');
  });
  it.each(['gzip', 'br'])('does not forward stale compressed length for %s', async encoding => {
    fetchSafe.mockResolvedValue({ res: new Response('decoded', { headers: { 'content-length': '999', 'content-encoding': encoding } }), finalUrl: target });
    const result = await handleLiveStreamRequest(request(), target);
    expect(result.headers.has('content-length')).toBe(false);
    expect(result.headers.has('content-encoding')).toBe(false);
    expect(await result.text()).toBe('decoded');
  });
  it('keeps open-ended FLV streaming without buffering or inventing a length', async () => {
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    fetchSafe.mockResolvedValue({ res: new Response(body, { headers: { 'content-type': 'video/x-flv' } }), finalUrl: target });
    const result = await handleLiveStreamRequest(request(), target);
    expect(result.headers.has('content-length')).toBe(false);
    const reader = result.body!.getReader();
    controller!.enqueue(new Uint8Array([70, 76, 86]));
    expect((await reader.read()).value).toEqual(new Uint8Array([70, 76, 86]));
    controller!.close();
    expect((await reader.read()).done).toBe(true);
  });
});
