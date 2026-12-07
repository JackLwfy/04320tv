'use client';

import { useQuery } from '@tanstack/react-query';
import { normalizeTitle } from './cms-parser';
import { issuePattern, seriesSearchTerm, watchSourcePattern, type WatchCard } from './watch-cards';
import type { VideoInfo } from './types';
export type { WatchCard } from './watch-cards';

interface WatchDiscoveryInput {
  sourceKey: string;
  vodId: string;
  issue: string | null;
  enabled: boolean;
  info?: VideoInfo;
}
async function load<T>(path: string, params: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/watch/' + path + '?' + params, { signal });
  if (!response.ok) throw new Error('暂时无法加载影片推荐');
  return response.json() as Promise<T>;
}

export function useWatchDiscovery({ sourceKey, vodId, info, issue, enabled }: WatchDiscoveryInput) {
  const base = new URLSearchParams({ source: sourceKey, id: vodId });
  const relatedParams = new URLSearchParams(base);
  if (info?.title) relatedParams.set('title', info.title);
  if (info?.typeName) relatedParams.set('genre', info.typeName);
  if (info?.typeId) relatedParams.set('typeId', info.typeId);
  if (info?.director) relatedParams.set('director', info.director);
  const related = useQuery({
    queryKey: ['watch-related', relatedParams.toString()],
    queryFn: ({ signal }) => load<WatchCard[]>('related', relatedParams, signal),
    enabled: enabled && Boolean(vodId && info), staleTime: 300_000, retry: false,
  });
  const seriesParams = new URLSearchParams(base);
  seriesParams.set('series', '1');
  seriesParams.set('title', info?.title || '');
  const series = useQuery({
    queryKey: ['watch-series', seriesParams.toString()],
    queryFn: ({ signal }) => load<WatchCard[]>('related', seriesParams, signal),
    enabled: enabled && Boolean(vodId && watchSourcePattern.test(sourceKey) && seriesSearchTerm(info?.title || '')),
    staleTime: 900_000, retry: false,
  });
  const issueParams = new URLSearchParams(base);
  if (issue) issueParams.set('issue', issue);
  const publication = useQuery({
    queryKey: ['watch-issue', issueParams.toString()],
    queryFn: ({ signal }) => load<{ issueDate: string | null; companions: WatchCard[] }>('issue', issueParams, signal),
    enabled: enabled && Boolean(vodId && issue && issuePattern.test(issue)), staleTime: 300_000, retry: false,
  });
  const companions = publication.data?.companions ?? [];
  const shown = new Set(companions.map(card => normalizeTitle(card.title)));
  const cards = [...(series.data ?? []), ...(related.data ?? [])].filter(card => {
    const title = normalizeTitle(card.title);
    if (shown.has(title)) return false;
    shown.add(title);
    return true;
  });
  return {
    related: cards.slice(0, 3),
    relatedPending: enabled && Boolean(vodId) && (!info || related.isLoading || series.isLoading),
    companions, issueDate: publication.data?.issueDate ?? null,
  };
}
