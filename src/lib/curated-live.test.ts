import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { curatedLiveChannels, curatedLiveSource, defaultLiveChannelUrls, isCuratedLiveSource } from './curated-live';
import { getEnvLiveSources } from './env-live-sources';
import { parseM3u } from './m3u-parser';
import { settingsFromEnv, settingsToEnv } from './admin-config';
import { GET as status } from '@/app/api/status/route';

afterEach(() => vi.unstubAllEnvs());

describe('curated live channels', () => {
  it('includes the curated playlist by default without replacing custom sources', () => {
    vi.stubEnv('CURATED_LIVE_ENABLED', undefined);
    vi.stubEnv('DEFAULT_LIVE_SOURCES', JSON.stringify([{ name: '自定义', url: 'https://example.com/live.m3u' }]));
    expect(getEnvLiveSources().map(s => s.url)).toEqual([curatedLiveSource.url, 'https://example.com/live.m3u']);
    vi.stubEnv('CURATED_LIVE_ENABLED', 'false');
    expect(getEnvLiveSources().map(s => s.name)).toEqual(['自定义']);
  });

  it('does not duplicate or re-enable an explicitly configured curated URL', () => {
    vi.stubEnv('CURATED_LIVE_ENABLED', 'true');
    vi.stubEnv('DEFAULT_LIVE_SOURCES', JSON.stringify([{ ...curatedLiveSource, enabled: false }]));
    expect(getEnvLiveSources()).toEqual([]);
  });

  it('round trips admin switches and preserves sources while the whole column is closed', async () => {
    const previous = { LIVE_ENABLED: '0', CURATED_LIVE_ENABLED: ' FALSE ', DEFAULT_LIVE_SOURCES: '[{"name":"自定义","url":"https://example.com/live.m3u","epg":"https://example.com/epg.xml"}]' };
    const draft = settingsFromEnv(previous);
    expect(draft).toMatchObject({ live: false, curatedLive: false });
    draft.curatedLive = true;
    const env = settingsToEnv(draft, previous);
    expect(env).toMatchObject({ LIVE_ENABLED: 'false', CURATED_LIVE_ENABLED: 'true' });
    expect(JSON.parse(env.DEFAULT_LIVE_SOURCES)[0].epg).toBe('https://example.com/epg.xml');
    for (const key of ['LIVE_ENABLED', 'CURATED_LIVE_ENABLED', 'DEFAULT_LIVE_SOURCES']) vi.stubEnv(key, env[key]);
    expect(await (await status(new Request('https://example.com/api/status'))).json()).toMatchObject({ liveEnabled: false, defaultLiveSources: [] });
    vi.stubEnv('LIVE_ENABLED', 'true');
    expect((await (await status(new Request('https://example.com/api/status'))).json()).defaultLiveSources).toHaveLength(2);
  });

  it('keeps the original default channels and includes the verified domestic additions', () => {
    expect(curatedLiveChannels.map(c => c.name)).toEqual([
      '兰州新闻综合', '广州综合', '白城新闻综合', '荆门新闻综合', '哈尔滨新闻综合',
      '长兴新闻综合', '西宁新闻综合', '苏州 4K', '东莞新闻综合', '剑阁综合',
      '广元综合', '广德新闻综合', '怀仁综合',
      'CCTV-4 中文国际（欧洲）',
      'CGTN 新闻（英语）', 'CGTN 纪录（英语）',
    ]);
    expect(curatedLiveChannels.map(c => c.group)).toEqual([
      ...Array(13).fill('地方台'), '央视', '国际', '国际',
    ]);
    expect(defaultLiveChannelUrls).toEqual([
      'https://liveplus.lzr.com.cn/xwzh/HD/live.m3u8',
      'https://tencentplaybusiness.gztv.com/live/zonghes.m3u8',
      'https://stream2.jlntv.cn/baicheng1/sd/live.m3u8',
    ]);
    expect(curatedLiveChannels.slice(0, 5).map(c => c.url)).toEqual([
      ...defaultLiveChannelUrls,
      'https://stream.jmtv.com.cn/xwzh/sd/live.m3u8?_upt=341f4b8e1791883036',
      'https://stream.hrbtv.net/xwzh/playlist.m3u8?_upt=ef41dd531755913594',
    ]);
    expect(curatedLiveChannels.slice(-2).map(c => c.url)).toEqual([
      'https://english-livebkali.cgtn.com/live/encgtn.m3u8',
      'https://english-livebkali.cgtn.com/live/doccgtn.m3u8',
    ]);
    expect(new Set(curatedLiveChannels.map(c => c.url)).size).toBe(curatedLiveChannels.length);
    expect(curatedLiveChannels.every(c => !c.logo)).toBe(true);
  });

  it('only recognizes the two exact built-in playlist identifiers', () => {
    expect(isCuratedLiveSource(curatedLiveSource.url)).toBe(true);
    expect(isCuratedLiveSource('https://04320.com/live/curated.m3u')).toBe(true);
    for (const url of [
      'https://example.com/live/curated.m3u',
      'http://04320.com/live/curated.m3u',
      'https://04320.com/live/curated.m3u?custom=1',
      `${curatedLiveSource.url}/other`,
    ]) expect(isCuratedLiveSource(url)).toBe(false);
  });

  it('keeps the public M3U export identical to the bundled catalogue', () => {
    const channels = parseM3u(readFileSync('public/live/curated.m3u', 'utf8'));
    expect(channels).toEqual(curatedLiveChannels);
    expect(channels).toHaveLength(16);
    expect(new Set(channels.map(c => c.tvgId)).size).toBe(channels.length);
    for (const channel of channels) {
      expect(channel.url).toMatch(/^https:\/\//);
      expect(channel.name).toBeTruthy();
      expect(channel.group).toBeTruthy();
    }
  });
});
