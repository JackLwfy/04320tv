import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const fetchUpstream = vi.hoisted(() => vi.fn());
vi.mock('./fetch-utils', () => ({ fetchUpstream }));

const rankEntry = { id: '123', rank: 2, title: '真实条目', cover: 'https://img9.doubanio.com/test.jpg' };
const response = () => Response.json({ data: [rankEntry] });

beforeEach(() => {
  vi.resetModules();
  fetchUpstream.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('movie weekly chart', () => {
  it('serves the dated bundled chart during a cold outage, throttles retries and recovers after a minute', async () => {
    fetchUpstream.mockRejectedValue(new Error('offline'));
    const { fetchHotList } = await import('./douban-weekly');
    const data = await fetchHotList('douban_movie_weekly');
    expect(data.snapshot).toBe(true);
    expect(data.capturedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(data.items.length).toBe(10);
    expect(await fetchHotList('douban_movie_weekly')).toEqual(data);
    expect(fetchUpstream).toHaveBeenCalledTimes(2);
    for (const item of data.items) {
      const poster = readFileSync(path.join(process.cwd(), 'public', 'weekly-posters', item.id + '.webp'));
      expect(poster.toString('ascii', 8, 12)).toBe('WEBP');
    }
    fetchUpstream.mockImplementation(response);
    vi.advanceTimersByTime(60_001);
    const fresh = await fetchHotList('douban_movie_weekly');
    expect(fresh.snapshot).not.toBe(true);
    expect(fresh.items[0]).toMatchObject({rank:2,title:rankEntry.title});
  });

  it('shares a refresh, accepts the second origin when the first has empty data, and retains the last successful chart', async () => {
    fetchUpstream.mockImplementationOnce(() => Response.json({data:[]})).mockImplementationOnce(response);
    const { fetchHotList } = await import('./douban-weekly');
    const [a,b] = await Promise.all([fetchHotList('douban_movie_weekly'), fetchHotList('douban_movie_weekly')]);
    expect(a).toEqual(b);
    expect(a.capturedOn).toBe('2026-12-18');
    expect(fetchUpstream).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(3_600_001);
    fetchUpstream.mockRejectedValue(new Error('offline'));
    expect(await fetchHotList('douban_movie_weekly')).toEqual({...a,snapshot:true});
    await expect(fetchHotList('douban_tv_global')).rejects.toThrow('offline');
  });
});
