'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LiveChannelItem } from './live-channel-list';
import { useAppStore } from '@/lib/store';
import { matchesKeyword, normalizeForSearch } from '@/lib/live-channel-filter';
import { cn } from '@/lib/utils';

interface CuratedChannelListProps {
  channels: LiveChannelItem[];
  groups: string[];
  currentUrl: string;
  onSelect: (channel: LiveChannelItem) => void;
  onFilteredChange?: (list: LiveChannelItem[]) => void;
}

/** 七条精选的轻量列表；批量测速和大列表组件只在自定义源入口加载。 */
export function CuratedChannelList({ channels, groups, currentUrl, onSelect, onFilteredChange }: CuratedChannelListProps) {
  const favorites = useAppStore((s) => s.liveFavorites);
  const recent = useAppStore((s) => s.liveRecent);
  const [view, setView] = useState<'all' | 'fav' | 'recent'>('all');
  const [group, setGroup] = useState('');
  const [keyword, setKeyword] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => {
    const list = view === 'recent'
      ? recent.map(r => channels.find(c => c.url === r.url)).filter((c): c is LiveChannelItem => Boolean(c))
      : view === 'fav' ? channels.filter(c => favorites.includes(c.url)) : channels;
    const query = normalizeForSearch(keyword.trim());
    return list.filter(c => (!group || c.group === group) && matchesKeyword(c, query));
  }, [channels, favorites, recent, view, group, keyword]);

  useEffect(() => { onFilteredChange?.(filtered); }, [filtered, onFilteredChange]);

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-channel-button]') ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.findIndex(button => button.parentElement?.contains(document.activeElement));
    const next = index < 0 ? (event.key === 'ArrowDown' ? 0 : buttons.length - 1)
      : Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
    buttons[next].focus();
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="live-channel-tabs flex shrink-0 gap-1 border-b border-line px-3 py-2">
        {([['all', `全部 ${channels.length}`], ['fav', '收藏'], ['recent', '最近']] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)}
            className={cn('rounded-md px-3 py-2 text-xs transition-colors', view === value ? 'bg-accent/10 font-medium text-accent' : 'text-muted hover:bg-hover hover:text-content')}>
            {label}
          </button>
        ))}
      </div>
      <div className="live-channel-search shrink-0 px-3 py-2">
        <input className="input w-full !py-2 text-sm" aria-label="搜索频道" placeholder="搜索频道"
          value={keyword} maxLength={60} onChange={event => setKeyword(event.target.value)} />
      </div>
      <div className="live-channel-groups flex shrink-0 flex-wrap gap-1.5 px-3 pb-2">
        {['', ...groups].map(value => (
          <button key={value} type="button" aria-pressed={group === value} onClick={() => setGroup(value)}
            className={cn('rounded-full border px-3 py-1.5 text-xs transition-colors', group === value ? 'border-accent bg-accent text-on-accent' : 'border-line bg-chip text-muted hover:text-content')}>
            {value || '全部分组'}
          </button>
        ))}
      </div>
      <div ref={listRef} data-channel-list tabIndex={0} aria-label="精选频道列表" onKeyDown={navigate}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40">
        {filtered.length === 0 && <p className="px-3 py-8 text-center text-sm text-faint">{view === 'fav' ? '暂无匹配的收藏频道' : view === 'recent' ? '暂无匹配的观看记录' : '没有匹配的频道'}</p>}
        {filtered.map(channel => {
          const active = channel.url === currentUrl;
          const favorite = favorites.includes(channel.url);
          return (
            <div key={channel.url} className={cn('live-channel-row my-1 flex min-w-0 items-center rounded-lg', active ? 'bg-accent/10' : 'hover:bg-hover')}>
              <button type="button" data-channel-button aria-current={active ? 'true' : undefined} onClick={() => onSelect(channel)}
                className="!flex min-h-14 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-chip text-xs text-muted">{channel.name.replace(/[^\u4e00-\u9fff]/g, '').slice(0, 2) || channel.name.slice(0, 2)}</span>
                <span className="min-w-0 flex-1">
                  <span className={cn('live-channel-name block whitespace-normal break-words text-sm leading-5', active ? 'font-semibold text-accent' : 'text-content')}>{channel.name}</span>
                  <span className="block text-xs text-faint">{channel.group}</span>
                </span>
              </button>
              <button type="button" aria-label={`${favorite ? '取消收藏' : '收藏'}${channel.name}`} aria-pressed={favorite}
                onClick={() => useAppStore.getState().toggleLiveFavorite(channel.url)}
                className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', favorite ? 'text-warning' : 'text-faint hover:text-warning')}>
                <span aria-hidden="true">{favorite ? '★' : '☆'}</span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
