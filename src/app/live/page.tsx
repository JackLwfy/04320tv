'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/client-api';
import { copyToClipboard } from '@/lib/clipboard';
import { Header } from '@/components/header';
// 播放器（artplayer + hls.js）按需加载：拆出独立 chunk，不占首屏 First Load JS
import dynamic from 'next/dynamic';
const LivePlayer = dynamic(() => import('@/components/live-player').then((m) => m.LivePlayer), {
  ssr: false,
  loading: () => (
    <div className="w-full h-full flex items-center justify-center bg-black">
      <Spinner size="lg" />
    </div>
  ),
});
import type { LiveChannelItem } from '@/components/live-channel-list';
import { CuratedChannelList } from '@/components/curated-channel-list';
const LiveChannelList = dynamic(() => import('@/components/live-channel-list').then(m => m.LiveChannelList), {
  loading: () => <div className="p-4 text-sm text-faint">自定义频道加载中…</div>,
});
import { LiveEpgPanel } from '@/components/live-epg-panel';
import { Spinner } from '@/components/states';
import { useAuth } from '@/components/auth';
import { allLiveSources, useAppStore } from '@/lib/store';
import { curatedLiveChannels, curatedLiveSource, defaultLiveChannelUrls, isCuratedLiveSource } from '@/lib/curated-live';
import { nextDefaultChannel } from '@/lib/live-default-selection';
import { cn } from '@/lib/utils';
import { SmartImage } from '@/components/smart-image';
import { useFocusTrap } from '@/components/use-focus-trap';

/**
 * 直播页：左侧播放器 + 频道信息 + 节目单；右侧频道侧栏。
 * 状态由 URL 驱动（?url=&name=&group=&tvgId=&epg=），支持频道深链与刷新保持。
 * 换台路径：侧栏点击、全局 ↑↓ 键盘、播放器控制条上一台/下一台（全屏可用）。
 * 移动端侧栏为底部抽屉（播放器下方通栏按钮呼出，选中频道后自动收起）。
 */
export default function LivePage() {
  return (
    <Suspense>
      <LiveContent />
    </Suspense>
  );
}

function LiveContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  // 精确订阅所需字段：任何其他 store 变化（如测活写回）不应触发本组件重渲染
  const liveSelectedUrls = useAppStore((s) => s.liveSelectedUrls);
  const liveEnvSources = useAppStore((s) => s.liveEnvSources);
  const liveSubscriptions = useAppStore((s) => s.liveSubscriptions);
  const liveFavorites = useAppStore((s) => s.liveFavorites);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const { verified } = useAuth();
  const requestedUrl = searchParams.get('url') || '';
  const [catalogMode, setCatalogMode] = useState<'curated' | 'custom'>(
    () => requestedUrl && !curatedLiveChannels.some(c => c.url === requestedUrl) ? 'custom' : 'curated'
  );
  const [automaticUrl, setAutomaticUrl] = useState(defaultLiveChannelUrls[0]);
  const [fallbackNotice, setFallbackNotice] = useState('');
  const failedDefaults = useRef(new Set<string>());
  const manualSelectionRef = useRef(Boolean(requestedUrl));
  const liveRecent = useAppStore((s) => s.liveRecent);
  useEffect(() => {
    manualSelectionRef.current = Boolean(requestedUrl);
    if (!requestedUrl) {
      failedDefaults.current.clear();
      setAutomaticUrl(defaultLiveChannelUrls[0]);
      setFallbackNotice('');
    }
  }, [requestedUrl]);
  // Fetch the player chunk while access/status is resolving, not after the list has loaded.
  useEffect(() => { void import('@/components/live-player').catch(() => {}); }, []);
  const [copied, setCopied] = useState(false);
  // 移动端频道抽屉开合
  const [listOpen, setListOpen] = useState(false);
  const listPanelRef = useRef<HTMLElement>(null);
  useFocusTrap(listOpen, listPanelRef);
  useEffect(() => {
    if (!listOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setListOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (desktop.matches) setListOpen(false); };
    closeOnDesktop();
    desktop.addEventListener('change', closeOnDesktop);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      desktop.removeEventListener('change', closeOnDesktop);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [listOpen]);
  const [logoFailed, setLogoFailed] = useState(false);
  /** 侧栏上报的筛选排序结果（键盘换台沿此列表顺序）；ref 存储，不触发重渲染 */
  const filteredRef = useRef<LiveChannelItem[]>([]);
  /** 当前频道镜像：selectChannel 内读取最近一次播放的频道，用于记录"上一个频道" */
  const currentChannelRef = useRef<LiveChannelItem | undefined>(undefined);
  /** 上一个频道：退格键/按钮一键切回（电视遥控器 back 键习惯） */
  const lastChannelRef = useRef<LiveChannelItem | null>(null);

  // 仅聚合已启用的直播源（设置 → 直播源中的勾选状态）
  const sources = useMemo(() => {
    const selected = new Set(liveSelectedUrls);
    return allLiveSources({ liveEnvSources, liveSubscriptions }).filter((s) => selected.has(s.url) && !isCuratedLiveSource(s.url));
  }, [liveSelectedUrls, liveEnvSources, liveSubscriptions]);

  const curatedEnabled = liveEnvSources.some(s => isCuratedLiveSource(s.url) && liveSelectedUrls.includes(s.url));

  // 自定义入口打开后才聚合直播源的 M3U 解析结果（单源失败不影响整体）
  const playlistsQuery = useQuery({
    queryKey: ['livePlaylists', sources.map((s) => s.url).join('|')],
    queryFn: async () => {
      const results = await Promise.allSettled(sources.map((s) => api.livePlaylist(s.url)));
      return sources.map((source, i) => ({ source, result: results[i] }));
    },
    enabled: verified && catalogMode === 'custom' && sources.length > 0,
    staleTime: 10 * 60_000,
  });

  const { channels, groups, failedCount } = useMemo(() => {
    const list: LiveChannelItem[] = catalogMode === 'curated' && curatedEnabled
      ? curatedLiveChannels.map(c => ({ ...c, sourceUrl: curatedLiveSource.url })) : [];
    const seen = new Set<string>();
    let failed = 0;
    for (const { source, result } of catalogMode === 'custom' ? playlistsQuery.data ?? [] : []) {
      if (result.status !== 'fulfilled') {
        failed++;
        continue;
      }
      for (const c of result.value.channels) {
        if (seen.has(c.url)) continue;
        seen.add(c.url);
        list.push({ ...c, epg: source.epg, sourceUrl: source.url });
      }
    }
    const groups = [...new Set(list.map((c) => c.group).filter((g): g is string => Boolean(g)))].sort(
      (a, b) => a.localeCompare(b, 'zh')
    );
    return { channels: list, groups, failedCount: failed };
  }, [playlistsQuery.data, catalogMode, curatedEnabled]);

  // 当前频道：优先取列表内完整对象（含台标），否则由 URL 参数重建
  const currentUrl = requestedUrl || (curatedEnabled ? automaticUrl : '');
  const currentChannel = useMemo<LiveChannelItem | undefined>(() => {
    const found = curatedLiveChannels.find(c => c.url === currentUrl) || channels.find((c) => c.url === currentUrl);
    const recent = liveRecent.find(c => c.url === currentUrl);
    if (!found && recent) return { ...recent, id: recent.tvgId || recent.url } as LiveChannelItem;
    if (found) return { ...found, sourceUrl: isCuratedLiveSource((found as LiveChannelItem).sourceUrl || '') || curatedLiveChannels.some(c => c.url === found.url) ? curatedLiveSource.url : (found as LiveChannelItem).sourceUrl };
    if (!currentUrl) return undefined;
    return {
      id: searchParams.get('tvgId') || currentUrl,
      url: currentUrl,
      name: searchParams.get('name') || '未知频道',
      group: searchParams.get('group') || undefined,
      tvgId: searchParams.get('tvgId') || undefined,
      epg: searchParams.get('epg') || undefined,
    } as LiveChannelItem;
  }, [channels, currentUrl, searchParams, liveRecent]);

  useEffect(() => {
    setLogoFailed(false);
  }, [currentChannel?.url]);
  useEffect(() => {
    currentChannelRef.current = currentChannel;
  }, [currentChannel]);

  const selectChannel = useCallback(
    (c: LiveChannelItem) => {
      manualSelectionRef.current = true;
      setFallbackNotice('');
      const cur = currentChannelRef.current;
      if (cur && cur.url !== c.url) lastChannelRef.current = cur;
      const sp = new URLSearchParams({ url: c.url, name: c.name });
      if (c.group) sp.set('group', c.group);
      if (c.tvgId) sp.set('tvgId', c.tvgId);
      if (c.epg) sp.set('epg', c.epg);
      // Next 客户端路由仅更新频道参数；不使用 location 跳转或整页刷新。
      router.replace(`/live?${sp.toString()}`, { scroll: false });
      useAppStore.getState().addLiveRecent({
        url: c.url,
        name: c.name,
        logo: c.logo,
        group: c.group,
        tvgId: c.tvgId,
        epg: c.epg,
        sourceUrl: c.sourceUrl,
      });
    },
    [router]
  );

  const handlePlaybackFailure = useCallback((failedUrl: string) => {
    if (manualSelectionRef.current || requestedUrl || failedUrl !== currentChannelRef.current?.url) return;
    if (failedDefaults.current.has(failedUrl)) return;
    failedDefaults.current.add(failedUrl);
    const next = nextDefaultChannel(true, curatedEnabled ? defaultLiveChannelUrls : [], failedDefaults.current);
    if (next) {
      const name = curatedLiveChannels.find(c => c.url === next)?.name;
      setFallbackNotice(`当前频道暂不可用，正在尝试${name}`);
      setAutomaticUrl(next);
    } else {
      setFallbackNotice('默认候选频道暂不可用，请选择其他频道或重新加载。');
    }
  }, [requestedUrl, curatedEnabled]);

  const handlePlaybackStarted = useCallback((playingUrl: string) => {
    const channel = currentChannelRef.current;
    if (!channel || channel.url !== playingUrl) return;
    useAppStore.getState().addLiveRecent(channel);
    if (!manualSelectionRef.current && failedDefaults.current.size > 0) {
      setFallbackNotice(`已改播${channel.name}`);
    }
  }, []);

  const handleFilteredChange = useCallback((list: LiveChannelItem[]) => {
    filteredRef.current = list;
  }, []);

  /** 沿侧栏当前筛选排序的列表顺序切上一台/下一台（循环） */
  const switchChannelByOffset = useCallback(
    (delta: 1 | -1) => {
      const list = filteredRef.current;
      if (list.length === 0) return;
      const nowUrl = currentChannelRef.current?.url || '';
      const idx = list.findIndex((c) => c.url === nowUrl);
      const next =
        idx === -1 ? (delta === 1 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
      selectChannel(list[next]);
    },
    [selectChannel]
  );

  const goPrevChannel = useCallback(() => switchChannelByOffset(-1), [switchChannelByOffset]);
  const goNextChannel = useCallback(() => switchChannelByOffset(1), [switchChannelByOffset]);

  /** 切回上一个频道（Backspace / 信息条按钮） */
  const backToPrevChannel = useCallback(() => {
    const prev = lastChannelRef.current;
    if (!prev) return;
    lastChannelRef.current = null;
    selectChannel(prev);
  }, [selectChannel]);

  // 全局键盘：↑↓ 直接切台，Backspace 切回上一个频道。
  // 输入框/列表光标导航场景让位（列表聚焦时由列表内 ↑↓ 管理光标）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isChannelKey = e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Backspace';
      if (!isChannelKey) return;
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        if (target.isContentEditable) return;
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (target.closest('[data-channel-list]') || target.closest('[role="dialog"]')) return;
      }
      e.preventDefault();
      if (e.key === 'Backspace') backToPrevChannel();
      else switchChannelByOffset(e.key === 'ArrowDown' ? 1 : -1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [switchChannelByOffset, backToPrevChannel]);

  const handleSelect = useCallback(
    (c: LiveChannelItem) => {
      selectChannel(c);
      // 移动端抽屉：选中即收起
      setListOpen(false);
    },
    [selectChannel]
  );

  if (!verified) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-faint text-sm">等待访问验证...</p>
        </div>
      </div>
    );
  }

  const currentSource = isCuratedLiveSource(currentChannel?.sourceUrl || '')
    ? curatedLiveSource : sources.find(s => s.url === currentChannel?.sourceUrl);
  const logo = currentChannel?.logo;
  const isFavorite = currentChannel ? liveFavorites.includes(currentChannel.url) : false;

  return (
    <div className="min-h-screen flex flex-col">
      <Header showSearch />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4">
        <div className="mb-3 flex items-center gap-2" aria-label="直播目录">
          {(['curated', 'custom'] as const).map(mode => (
            <button key={mode} aria-pressed={catalogMode === mode}
              className={cn('rounded-full px-4 py-2 text-sm transition-colors', catalogMode === mode ? 'bg-accent text-on-accent' : 'bg-chip text-muted hover:text-content')}
              onClick={() => setCatalogMode(mode)}>
              {mode === 'curated' ? '精选直播' : '自定义源'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-4">
          {/* 主栏：播放器 + 信息条 + 节目单 */}
          <div className="min-w-0">
            <div className="aspect-video bg-black rounded-lg overflow-hidden">
              {currentUrl ? (
                <LivePlayer
                  url={currentUrl}
                  title={currentChannel?.name || '直播'}
                  analytics={{ media: 'live', sourceKey: currentSource?.key || 'custom-live', sourceName: currentSource?.name || '自定义直播', sourceOrigin: liveEnvSources.some((s) => s.url === currentChannel?.sourceUrl) ? 'site' : 'custom', vodId: currentChannel?.tvgId || currentChannel?.name || 'unknown', title: currentChannel?.name || '直播', episode: 0 }}
                  allowProxyFallback={!curatedLiveChannels.some(c => c.url === currentUrl)}
                  onFailure={handlePlaybackFailure}
                  onStarted={handlePlaybackStarted}
                  onPrevChannel={goPrevChannel}
                  onNextChannel={goNextChannel}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-black">
                  <span className="live-dot" />
                  <p className="px-4 text-center text-white/60 text-sm">
                    {catalogMode === 'curated'
                      ? '精选直播已停用，可在设置中启用或打开自定义源。'
                      : sources.length === 0
                        ? '暂无已启用的自定义源，可在设置中添加。'
                        : playlistsQuery.isLoading ? '频道列表加载中…' : '请选择频道开始观看'}
                  </p>
                </div>
              )}
            </div>

            {fallbackNotice && <p role="status" className="mt-3 rounded-lg bg-chip px-3 py-2 text-sm text-muted">{fallbackNotice}</p>}

            {/* 移动端频道入口：紧邻播放器，与视频同宽 */}
            {channels.length > 0 && (
              <button
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-accent px-4 py-3 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent lg:hidden"
                aria-expanded={listOpen}
                aria-controls="live-channel-panel"
                onClick={() => setListOpen(true)}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 6h16M4 12h16M4 18h16"
                  />
                </svg>
                频道
              </button>
            )}

            {/* 频道信息条 */}
            {currentChannel && (
              <div className="live-channel-info bg-surface-raised border border-line rounded-lg p-3 mt-3 flex items-center gap-3">
                <div className="w-10 h-10 shrink-0 rounded bg-chip flex items-center justify-center overflow-hidden">
                  {logo && !logoFailed ? (
                    <SmartImage
                      url={logo}
                      mode={imageProxyMode}
                      customProxy={customImageProxy}
                      alt=""
                      className="w-full h-full object-contain"
                      onExhausted={() => setLogoFailed(true)}
                    />
                  ) : (
                    <span className="text-xs text-faint">{currentChannel.name.slice(0, 1)}</span>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="live-dot shrink-0" />
                    <h1 className="text-sm font-semibold text-content truncate">{currentChannel.name}</h1>
                    {currentChannel.group && (
                      <span className="tag bg-chip text-faint shrink-0">{currentChannel.group}</span>
                    )}
                  </div>
                  {catalogMode === 'custom' && <p className="text-xs text-faint truncate mt-0.5">{currentChannel.url}</p>}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    className={cn(
                      'rounded-md p-2 transition-colors',
                      lastChannelRef.current
                        ? 'text-muted hover:text-accent hover:bg-hover'
                        : 'text-faint/40 cursor-default'
                    )}
                    aria-label="上一个频道"
                    title={lastChannelRef.current ? `上一个频道：${lastChannelRef.current.name}（Backspace）` : '暂无上一个频道'}
                    onClick={backToPrevChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M9 15L4 10l5-5m-5 5h10.5a5.5 5.5 0 015.5 5.5V17"
                      />
                    </svg>
                  </button>
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="上一台"
                    title="上一台（↑）"
                    onClick={goPrevChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M11 19l-7-7 7-7m8 14l-7-7 7-7"
                      />
                    </svg>
                  </button>
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="下一台"
                    title="下一台（↓）"
                    onClick={goNextChannel}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M13 5l7 7-7 7M5 5l7 7-7 7"
                      />
                    </svg>
                  </button>
                  <button
                    className={cn(
                      'rounded-md p-2 transition-colors',
                      isFavorite ? 'text-warning' : 'text-muted hover:text-warning hover:bg-hover'
                    )}
                    aria-label={isFavorite ? '取消收藏' : '收藏'}
                    title={isFavorite ? '取消收藏' : '收藏'}
                    onClick={() => useAppStore.getState().toggleLiveFavorite(currentChannel.url)}
                  >
                    <svg
                      className="w-4 h-4"
                      fill={isFavorite ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.196-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.783-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z"
                      />
                    </svg>
                  </button>
                  {catalogMode === 'custom' && (
                  <button
                    className="rounded-md p-2 text-muted hover:text-accent hover:bg-hover transition-colors"
                    aria-label="复制播放地址"
                    title="复制播放地址"
                    onClick={async () => {
                      const ok = await copyToClipboard(currentChannel.url);
                      if (ok) {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }
                    }}
                  >
                    {copied ? (
                      <span className="text-[10px] text-success">已复制</span>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h8a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3"
                        />
                      </svg>
                    )}
                  </button>
                  )}
                </div>
              </div>
            )}

            {/* 节目单 */}
            {currentChannel?.epg && currentChannel.tvgId && (
              <section className="bg-surface-raised border border-line rounded-lg p-3 mt-3">
                <h2 className="text-sm font-semibold text-content mb-2.5">节目单</h2>
                <LiveEpgPanel epgUrl={currentChannel.epg} tvgId={currentChannel.tvgId} />
              </section>
            )}
          </div>

          {/* 移动端抽屉遮罩 */}
          {listOpen && (
            <div
              className="fixed inset-0 z-50 bg-black/60 lg:hidden"
              aria-hidden="true"
              onClick={() => setListOpen(false)}
            />
          )}

          {/* 侧栏：桌面常驻 sticky；移动端底部抽屉 */}
          <aside
            id="live-channel-panel"
            ref={listPanelRef}
            role={listOpen ? 'dialog' : undefined}
            aria-modal={listOpen ? true : undefined}
            aria-label="频道列表"
            tabIndex={-1}
            className={cn(
              'live-channel-sheet bg-surface-raised border border-line flex-col overflow-hidden',
              'fixed inset-x-0 bottom-0 z-[60] h-[75vh] rounded-t-2xl shadow-2xl',
              listOpen ? 'flex' : 'hidden',
              'lg:sticky lg:z-auto lg:top-20 lg:flex lg:h-[calc(100vh-6.5rem)] lg:rounded-xl lg:shadow-none'
            )}
          >
            {/* 抽屉把手栏（仅移动端） */}
            <div className="flex items-center justify-between px-5 pt-4 pb-3 shrink-0 lg:hidden">
              <span className="text-xl font-semibold text-content">频道列表</span>
              <button
                className="flex h-11 w-11 items-center justify-center rounded-md text-muted hover:text-content hover:bg-hover transition-colors"
                aria-label="关闭频道列表"
                onClick={() => setListOpen(false)}
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col">
              {catalogMode === 'custom' && playlistsQuery.isLoading && channels.length === 0 ? (
                <div className="flex-1 flex items-center justify-center">
                  <Spinner size="lg" />
                </div>
              ) : catalogMode === 'curated' ? (
                <CuratedChannelList channels={channels} groups={groups} currentUrl={currentUrl}
                  onSelect={handleSelect} onFilteredChange={handleFilteredChange} />
              ) : (
                <LiveChannelList
                  key={catalogMode}
                  custom={catalogMode === 'custom'}
                  channels={channels}
                  groups={groups}
                  currentUrl={currentUrl}
                  onSelect={handleSelect}
                  onFilteredChange={handleFilteredChange}
                />
              )}
              {catalogMode === 'custom' && (failedCount > 0 || sources.length === 0) && (
                <p className="text-[10px] text-faint px-3 py-1.5 border-t border-line shrink-0">
                  {sources.length === 0
                    ? liveEnvSources.length + liveSubscriptions.length > 0
                      ? '所有直播源均已停用，请在设置中勾选启用'
                      : '暂无直播源，请在设置 → 直播源中添加'
                    : `${failedCount > 0 ? `${failedCount} 个订阅拉取失败 · ` : ''}共 ${sources.length} 个已启用源`}
                </p>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
