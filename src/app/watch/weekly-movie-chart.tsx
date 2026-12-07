'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { SmartImage } from '@/components/smart-image';
import { api } from '@/lib/client-api';
import { normalizeTitle } from '@/lib/cms-parser';
import { useAppStore } from '@/lib/store';
import { compactPosterUrl } from '@/lib/utils';

const chart = 'douban_movie_weekly';

export function WeeklyMovieChart({ currentTitle, below }: { currentTitle: string; below: boolean }) {
  const panel = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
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

  useEffect(() => {
    if (!panel.current || !('IntersectionObserver' in window)) {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNear(true);
        observer.disconnect();
      }
    }, { rootMargin: '120px' });
    observer.observe(panel.current);
    return () => observer.disconnect();
  }, []);

  const query = useQuery({
    queryKey: ['hot-list', chart],
    queryFn: ({ signal }) => api.hotList(chart, signal),
    enabled: near, staleTime: 10 * 60_000, retry: false,
  });
  const items = query.data?.items.slice(0, limit) ?? [];
  return (
    <section ref={panel} className={'watch-weekly watch-related' + (below ? ' below' : '')} aria-label="电影周榜">
      <header><h2>电影周榜</h2><Link href="/#movie-weekly" prefetch={false}>完整榜单 <span aria-hidden>›</span></Link></header>
      {items.length > 0 ? (
        <ol>{items.map((item, index) => {
          const current = normalizeTitle(item.title) === normalizeTitle(currentTitle);
          return <li key={item.id}>
            <Link className="watch-rank-row" href={'/?s=' + encodeURIComponent(item.title)} prefetch={false}>
              <span className="watch-rank-number">{String(index + 1).padStart(2, '0')}</span>
              <span className="watch-rank-thumb"><SmartImage url={compactPosterUrl(item.cover) || item.cover}
                mode={mode} customProxy={proxy} alt="" loading="lazy" fetchPriority="low" /></span>
              <span className="watch-rank-title">{item.title}<i aria-hidden>›</i>{current && <small>正在看</small>}</span>
              {item.rating && <span className="watch-rank-score" aria-label={'评分 ' + item.rating}><b aria-hidden>★</b> {item.rating}</span>}
            </Link>
          </li>;
        })}</ol>
      ) : <p className="watch-rank-status" role="status">{query.isError
        ? <button onClick={() => void query.refetch()}>榜单加载失败，点击重试</button>
        : query.isSuccess ? '本周榜单暂无影片' : '正在加载榜单…'}</p>}
    </section>
  );
}
