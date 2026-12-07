'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SmartImage } from '@/components/smart-image';
import { movieChartId, weeklyThumbnail, useHotList } from '@/lib/use-hot-list';
import { normalizeTitle } from '@/lib/cms-parser';
import { useAppStore } from '@/lib/store';
import { compactPosterUrl } from '@/lib/utils';

export function WeeklyMovieChart({ currentTitle, below }: { currentTitle: string; below: boolean }) {
  const [limit, setLimit] = useState(3);
  const mode = useAppStore(state => state.imageProxyMode);
  const proxy = useAppStore(state => state.customImageProxy);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const resize = () => setLimit(desktop.matches ? 5 : 3);
    resize();
    desktop.addEventListener('change', resize);
    return () => desktop.removeEventListener('change', resize);
  }, []);

  const query = useHotList(movieChartId);
  const items = query.data?.items.slice(0, limit) ?? [];
  return (
    <section className={'watch-weekly watch-related' + (below ? ' below' : '')} aria-label="电影周榜">
      <header><div><h2>电影周榜</h2>{query.data?.capturedOn && (query.data.snapshot || query.isError) &&
        <small className="watch-rank-date">{query.data.capturedOn} 快照</small>}</div>
        <Link href="/#movie-weekly" prefetch={false}>完整榜单 <span aria-hidden>›</span></Link></header>
      {items.length > 0 ? (
        <ol>{items.map((item, index) => {
          const current = normalizeTitle(item.title) === normalizeTitle(currentTitle);
          const rating = item.rating && /^\d+$/.test(item.rating) ? item.rating + '.0' : item.rating;
          return <li key={item.id}>
            <Link className="watch-rank-row" href={'/?s=' + encodeURIComponent(item.title)} prefetch={false}>
              <span className="watch-rank-number">{String(item.rank ?? index + 1).padStart(2, '0')}</span>
              <span className="watch-rank-thumb"><SmartImage url={weeklyThumbnail(item) || compactPosterUrl(item.cover) || item.cover}
                mode={mode} customProxy={proxy} alt="" loading="lazy" fetchPriority="low" /></span>
              <span className="watch-rank-title">{item.title}<i aria-hidden>›</i>{current && <small>正在看</small>}</span>
              {rating && <span className="watch-rank-score" aria-label={'评分 ' + rating}><b aria-hidden>★</b> {rating}</span>}
            </Link>
          </li>;
        })}</ol>
      ) : <p className="watch-rank-status" role="status">{query.isError
        ? <button onClick={() => void query.refetch()}>榜单加载失败，点击重试</button>
        : query.isSuccess ? '本周榜单暂无影片' : '正在加载榜单…'}</p>}
    </section>
  );
}
