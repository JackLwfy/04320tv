'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
const PlayerShell = dynamic(() => import('@/components/player-shell').then((m) => m.PlayerShell), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center">
      <Spinner size="lg" />
    </div>
  ),
});
import { EmptyState, LoadingState, Spinner } from '@/components/states';
import { SwitchSourceModal } from '@/components/switch-source';
import { enqueueDownload } from '@/components/download-manager';
import { Icon } from '@/components/icon';
import { useAuth } from '@/components/auth';
import { resolveSource, useAppStore } from '@/lib/store';
import {
  clearProgress,
  progressKeyOf,
  saveProgress,
  updateHistoryProgress,
  upsertHistory,
  db,
} from '@/lib/db';
import { cn, buildWatchUrl } from '@/lib/utils';
import { useWatchDiscovery, type WatchCard } from '@/lib/watch-discovery';
import { SmartImage } from '@/components/smart-image';
import { siteSettings } from '@/lib/site-settings';
import './watch.css';

/**
 * 播放页（唯一入口，替代旧版 watch.html → player.html 跳转链）。
 * 状态全部由 URL 驱动：/watch?source=xx&id=..&index=..&title=..
 * 集数列表由服务端详情接口获取；进度与历史走 IndexedDB。
 */
export default function WatchPage() {
  return (
    <Suspense>
      <WatchContent />
    </Suspense>
  );
}

function WatchContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const store = useAppStore();
  const { verified } = useAuth();

  const sourceKey = searchParams.get('source') || '';
  const vodId = searchParams.get('id') || '';
  const directUrl = searchParams.get('url') || '';
  const titleParam = searchParams.get('title') || '';
  const indexParam = parseInt(searchParams.get('index') || '0', 10) || 0;

  const [reversed, setReversed] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);

  const source = resolveSource(store, sourceKey, {
    url: searchParams.get('sourceUrl') || undefined,
    detail: searchParams.get('detail') || undefined,
  });

  // 详情查询：无 id（纯直连链接分享）时跳过
  const detailQuery = useQuery({
    queryKey: ['detail', sourceKey, vodId, source?.url],
    queryFn: ({ signal }) => api.detail(vodId, source!, signal),
    enabled: Boolean(source && vodId && verified),
    staleTime: 5 * 60_000,
  });

  const episodes = useMemo(() => detailQuery.data?.episodes ?? [], [detailQuery.data]);
  const videoTitle = titleParam || detailQuery.data?.videoInfo?.title || '未知视频';

  const info = detailQuery.data?.videoInfo;
  const series = episodes.length > 1 || /(?:电视剧|连续剧|国产剧|港剧|台剧|日剧|韩剧|美剧|英剧|海外剧|欧美剧|香港剧|台湾剧|韩国剧|日本剧|泰国剧)/.test(info?.typeName || '');
  const { related, companions, issueDate, relatedPending } = useWatchDiscovery({
    sourceKey, vodId, info, issue: searchParams.get('issue'), enabled: verified && Boolean(source),
  });
  const waitingForCards = relatedPending && !detailQuery.isError;
  const savedKey = JSON.stringify([sourceKey, vodId || directUrl]);
  const saved = store.savedFilms.some((item) => item.key === savedKey);

  // 当前播放地址：优先取剧集列表中的当前集，其次直连 URL 参数
  const currentUrl = useMemo(() => {
    if (episodes.length > 0) {
      const idx = Math.min(Math.max(indexParam, 0), episodes.length - 1);
      return episodes[idx] || directUrl;
    }
    return directUrl;
  }, [episodes, indexParam, directUrl]);

  const currentIndex = useMemo(() => {
    if (episodes.length > 0) return Math.min(Math.max(indexParam, 0), episodes.length - 1);
    return indexParam;
  }, [episodes, indexParam]);

  const goEpisode = useCallback(
    (index: number) => {
      const sp = new URLSearchParams(searchParams.toString());
      sp.set('index', String(index));
      sp.set('url', episodes[index] || directUrl);
      sp.delete('position');
      router.replace(`/watch?${sp.toString()}`, { scroll: false });
    },
    [router, searchParams, episodes, directUrl]
  );

  // 进度恢复优先级：URL position 参数 > IndexedDB 记录
  const getRestorePosition = useCallback(async () => {
    const urlPos = parseInt(searchParams.get('position') || '0', 10) || 0;
    if (urlPos > 0) return urlPos;
    if (!vodId) return 0;
    const entry = await db.progress.get(progressKeyOf(sourceKey, vodId, currentIndex));
    return entry?.position ?? 0;
  }, [searchParams, sourceKey, vodId, currentIndex]);

  // 写入观看历史（进入页面即记录，进度后续增量更新）
  useEffect(() => {
    if (!verified || !sourceKey || !currentUrl) return;
    const timer = setTimeout(() => {
      upsertHistory({
        sourceKey,
        sourceUrl: source?.url,
        vodId: vodId || currentUrl,
        title: videoTitle,
        pic: detailQuery.data?.videoInfo?.cover,
        episodeIndex: currentIndex,
        totalEpisodes: episodes.length,
        playbackPosition: 0,
        duration: 0,
        timestamp: Date.now(),
      }).catch(() => {});
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verified, sourceKey, vodId, currentIndex, videoTitle, currentUrl]);

  // 播放中与暂停时的进度落盘逻辑一致，共用同一回调
  const handleProgress = useCallback(
    (position: number, duration: number) => {
      if (vodId) {
        saveProgress(sourceKey, vodId, currentIndex, position, duration).catch(() => {});
        updateHistoryProgress(sourceKey, vodId || currentUrl, position, duration).catch(() => {});
      }
    },
    [sourceKey, vodId, currentIndex, currentUrl]
  );

  // 自动连播的 800ms 延迟切集要在卸载时取消，避免离开页面后跳转
  const autoNextTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (autoNextTimer.current) clearTimeout(autoNextTimer.current);
  }, [sourceKey, vodId, currentIndex]);

  const handleEnded = useCallback(() => {
    if (vodId) clearProgress(sourceKey, vodId, currentIndex).catch(() => {});
    if (store.autoplayNext && currentIndex < episodes.length - 1) {
      autoNextTimer.current = setTimeout(() => goEpisode(currentIndex + 1), 800);
    }
  }, [store.autoplayNext, currentIndex, episodes.length, goEpisode, sourceKey, vodId]);

  // Alt+←/→ 集数切换快捷键
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!e.altKey || (e.target instanceof HTMLInputElement)) return;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        e.preventDefault();
        goEpisode(currentIndex - 1);
      } else if (e.key === 'ArrowRight' && currentIndex < episodes.length - 1) {
        e.preventDefault();
        goEpisode(currentIndex + 1);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [currentIndex, episodes.length, goEpisode]);

  const orderedEpisodes = reversed ? [...episodes].map((_, i) => episodes.length - 1 - i) : episodes.map((_, i) => i);

  if (!verified) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-faint text-sm">等待访问验证...</p>
      </div>
    );
  }

  if (!source) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center max-w-md">
          <h1 className="text-content font-medium mb-2">点播源不存在</h1>
          <p className="text-sm text-muted mb-4">
            该视频来自点播源「{sourceKey}」，但它可能已被删除。请在设置中重新添加后重试。
          </p>
          <Link href="/" className="btn-primary">返回首页</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="watch-screen">
      <header className="watch-header">
        <div className="watch-mast">
          <BackButton />
          <Link href="/" className="watch-brand" aria-label="回首页">{siteSettings.name}</Link>
          <details className="watch-saved">
            <summary>我的片单</summary>
            <div>{store.savedFilms.length ? store.savedFilms.map((film) => (
              <Link href={film.href} key={film.key} onClick={(e) => e.currentTarget.closest('details')?.removeAttribute('open')}>{film.title}</Link>
            )) : <p>收藏的影片会显示在这里</p>}</div>
          </details>
          <form action="/" className="watch-search" role="search">
            <input aria-label="搜索影片" name="s" placeholder="搜索影片" required maxLength={100} />
            <button aria-label="搜索"><Icon name="search" /></button>
          </form>
        </div>
      </header>
      <main className={cn('watch-layout', (series || related.length > 0 || waitingForCards) && 'with-rail')}>
        <div className="watch-feature">
          <div className="watch-player">
            {currentUrl ? (
              <PlayerShell
                url={currentUrl}
                analytics={{ media: 'vod', sourceKey: sourceKey || 'direct', sourceName: source?.name || sourceKey, sourceOrigin: store.envSources.some((s) => s.key === sourceKey) && !store.customAPIs.some((s) => s.key === sourceKey) ? 'site' : 'custom', vodId: String(vodId), title: videoTitle, episode: currentIndex }}
                title={videoTitle}
                cover={info?.cover}
                adFilter={store.adFilter}
                autoplayNext={series && store.autoplayNext}
                episodeKey={`${sourceKey}:${vodId}:${currentIndex}`}
                nextUrl={currentIndex + 1 < episodes.length ? episodes[currentIndex + 1] : undefined}
                nextEpisodeKey={currentIndex + 1 < episodes.length ? `${sourceKey}:${vodId}:${currentIndex + 1}` : undefined}
                getRestorePosition={getRestorePosition}
                onTimeUpdate={handleProgress}
                onPause={handleProgress}
                onEnded={handleEnded}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center">
                {detailQuery.isLoading ? (
                  <Spinner size="lg" />
                ) : (
                  <p className="text-faint text-sm">
                    {detailQuery.isError ? '视频加载失败，请尝试其他资源' : '无可用播放地址'}
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="watch-caption">
            <div>
              <h1>{videoTitle}</h1>
              {issueDate && <p className="watch-issue-date">选自 {Number(issueDate.slice(5, 7))} 月 {Number(issueDate.slice(8, 10))} 日电影日报</p>}
              <p className="watch-meta">{[info?.year, info?.area, info?.typeName, source.name].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="watch-actions">
              <button onClick={() => setSwitchOpen(true)}><Icon name="refresh" />换源</button>
              <button aria-pressed={saved} disabled={!currentUrl || !videoTitle} onClick={() => store.toggleSavedFilm({
                key: savedKey, title: videoTitle, href: buildWatchUrl({ sourceKey, vodId, index: currentIndex, title: videoTitle,
                  sourceUrl: source.url, detail: source.detail, episodeUrl: vodId ? undefined : directUrl }),
              })}><span aria-hidden>{saved ? '★' : '☆'}</span>{saved ? '已收藏' : '收藏'}</button>
              <button disabled={!currentUrl} onClick={() => enqueueDownload({
                url: currentUrl, title: videoTitle + (episodes.length > 1 ? ' 第' + (currentIndex + 1) + '集' : ''), format: 'MP4',
              })}><Icon name="download" />下载</button>
            </div>
          </div>
          {series && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <button
                className="btn-ghost btn-sm"
                disabled={currentIndex <= 0}
                onClick={() => goEpisode(currentIndex - 1)}
              >
                上一集
              </button>
              <button
                className="btn-ghost btn-sm"
                disabled={episodes.length === 0 || currentIndex >= episodes.length - 1}
                onClick={() => goEpisode(currentIndex + 1)}
              >
                下一集
              </button>
              <label className="flex items-center gap-1.5 text-xs text-muted ml-auto cursor-pointer">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-[#2563eb]"
                  checked={store.autoplayNext}
                  onChange={(e) => store.updateSettings({ autoplayNext: e.target.checked })}
                />
                自动连播
              </label>
            </div>
          )}
          </div>

          {series && (
          <aside className="watch-episodes">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-semibold text-content">
                剧集列表{episodes.length > 0 && `（${episodes.length}）`}
              </h2>
              {/* 排列开关紧贴它所作用的列表：放在这里才看得出它管的是这一栏的顺序 */}
              {episodes.length > 1 && (
                <button
                  className="btn-ghost btn-sm shrink-0"
                  onClick={() => setReversed((v) => !v)}
                  aria-label={reversed ? '切换为正序排列' : '切换为倒序排列'}
                  title="调整剧集列表的排列顺序"
                >
                  <Icon
                    name="arrowDown"
                    className={cn('w-3.5 h-3.5 transition-transform', reversed && 'rotate-180')}
                  />
                  {reversed ? '正序排列' : '倒序排列'}
                </button>
              )}
            </div>
            {episodes.length === 0 ? (
              detailQuery.isLoading ? (
                <LoadingState />
              ) : (
                <EmptyState variant="plain" title={detailQuery.isError ? '获取剧集失败' : '暂无剧集信息'} />
              )
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-1.5 max-h-[65vh] overflow-y-auto scrollbar-thin pr-1">
                {orderedEpisodes.map((realIndex) => (
                  <EpisodeButton
                    key={realIndex}
                    index={realIndex}
                    active={realIndex === currentIndex}
                    onClick={() => goEpisode(realIndex)}
                  />
                ))}
              </div>
            )}
            <p className="hidden md:block text-[10px] text-faint mt-3 leading-relaxed">
              快捷键：空格 播放/暂停 · ←/→ 快退/快进 5s · ↑/↓ 音量 · F 全屏 · Alt+←/→ 切换集数
            </p>
          </aside>)}
          {companions.length > 0 && <CardList title="本期还推荐" cards={companions} className="watch-issue" />}
          {waitingForCards && !series && related.length === 0 && (
            <div className="watch-related watch-placeholder" aria-label="正在加载相关推荐" aria-busy="true">
              <i /><i /><i />
            </div>
          )}
          {related.length > 0 && <CardList title="相关推荐" cards={related} className={series ? 'watch-related below' : 'watch-related'} />}
      </main>

      {switchOpen && (
        <SwitchSourceModal
          currentTitle={videoTitle}
          currentSourceKey={sourceKey}
          currentVodId={vodId}
          currentIndex={currentIndex}
          onClose={() => setSwitchOpen(false)}
        />
      )}
    </div>
  );
}

/** 集数按钮：激活时自动滚动进可视区（长剧列表） */
function EpisodeButton({ index, active, onClick }: { index: number; active: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const button = ref.current;
    const list = button?.parentElement;
    if (!active || !button || !list) return;
    const offset = button.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0) list.scrollTop += offset;
    else if (offset + button.offsetHeight > list.clientHeight) list.scrollTop += offset + button.offsetHeight - list.clientHeight;
  }, [active]);

  return (
    <button
      ref={ref}
      aria-current={active ? 'true' : undefined}
      className={cn('btn btn-sm !px-1', active ? 'episode-active' : 'btn-ghost')}
      onClick={onClick}
    >
      第 {index + 1} 集
    </button>
  );
}

function BackButton() {
  const router = useRouter();
  return (
    <button
      className="p-2 -ml-2 rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
      onClick={() => {
        if (window.history.length > 1) router.back();
        else router.push('/');
      }}
      aria-label="返回"
    >
      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
    </button>
  );
}

function CardList({ title, cards, className }: { title: string; cards: WatchCard[]; className: string }) {
  const mode = useAppStore((state) => state.imageProxyMode);
  const proxy = useAppStore((state) => state.customImageProxy);
  return (
    <section className={cn('watch-list', className)} aria-label={title}>
      <h2>{title}</h2>
      <div className="watch-cards">{cards.map((card) => (
        <Link href={card.href} key={card.href} className="watch-card" prefetch={false}>
          <div className="watch-thumb">
            <SmartImage url={card.poster} mode={mode} customProxy={proxy} alt="" className="w-full h-full object-cover" />
          </div>
          <div><h3>{card.title}</h3>{card.reason && <p>{card.reason}</p>}</div>
        </Link>
      ))}</div>
    </section>
  );
}
