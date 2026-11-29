import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RecommendSection } from './douban-section';
import { SettingsReadyContext } from './settings-ready';
import type { DoubanItem } from '@/lib/types';

const preferences = vi.hoisted(() => ({
  doubanEnabled: true, recommendSource: 'hot-list', imageProxyMode: 'direct', customImageProxy: '',
}));
vi.mock('@/lib/store', () => ({ useAppStore: (selector: (s: typeof preferences) => unknown) => selector(preferences) }));
beforeEach(() => Object.assign(preferences, { doubanEnabled: true, recommendSource: 'hot-list' }));

function renderRecommendations(items: DoubanItem[], ready = false) {
  const client = new QueryClient();
  client.setQueryData(['hot-list', 'douban_movie_weekly'], { items });
  const html = renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(SettingsReadyContext.Provider, { value: ready },
      createElement(RecommendSection, { onPick: () => {}, onContinue: () => {} }))));
  client.clear();
  return html;
}

describe('cinema recommendations', () => {
  it('explains an empty upstream list instead of presenting a blank shelf', () => {
    const html = renderRecommendations([]);
    expect(html).toContain('该榜单暂无内容');
    expect(html).toContain('继续观看');
    expect(html).not.toContain('cinema-poster-title');
  });

  it('uses actual titles and ratings, preserves search semantics and missing-cover fallback', () => {
    const html = renderRecommendations([
      { id: '1', title: '真实榜单影片', cover: '', rating: '8.2' },
      { id: '2', title: '<未评分>', cover: '' },
    ]);
    expect(html).toContain('aria-label="查找片源：真实榜单影片"');
    expect(html).toContain('暂无海报');
    expect(html).toContain('&lt;未评分&gt;');
    expect(html.match(/cinema-poster-rating/g)).toHaveLength(1);
    expect(html).toContain('8.2');
    expect(html).not.toContain('立即播放');
    expect(html).toContain('榜单第 1 名');
    expect(html).toContain('榜单第 2 名');
  });

  it.each(['douban', 'bangumi', 'hot-list'])('keeps the weekly ranking visible with saved %s preferences and recommendations disabled', (source) => {
    Object.assign(preferences, { doubanEnabled: false, recommendSource: source });
    for (const ready of [false, true]) {
      const html = renderRecommendations([], ready);
      expect(html).toContain('本周电影榜');
      expect(html.match(/aria-pressed=/g)).toHaveLength(6);
      expect(html).not.toContain('cinema-supplemental-recommendations');
    }
  });

  it.each([['douban', '发现好电影'], ['bangumi', '新番放送']])('waits for settings before showing supplemental %s recommendations', (source, title) => {
    preferences.recommendSource = source;
    expect(renderRecommendations([], false)).not.toContain(title);
    const html = renderRecommendations([], true);
    expect(html).toContain(title);
    expect(html).toContain('本周电影榜');
  });
});
