'use client';

import { useQuery } from '@tanstack/react-query';
import { issuePattern, type WatchCard } from './watch-cards';
export type { WatchCard } from './watch-cards';

interface WatchDiscoveryInput {
  sourceKey: string;
  vodId: string;
  issue: string | null;
  enabled: boolean;
}
async function load<T>(path: string, params: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/watch/' + path + '?' + params, { signal });
  if (!response.ok) throw new Error('暂时无法加载影片推荐');
  return response.json() as Promise<T>;
}

export function useWatchDiscovery({ sourceKey, vodId, issue, enabled }: WatchDiscoveryInput) {
  const issueParams = new URLSearchParams({ source: sourceKey, id: vodId });
  if (issue) issueParams.set('issue', issue);
  const publication = useQuery({
    queryKey: ['watch-issue', issueParams.toString()],
    queryFn: ({ signal }) => load<{ issueDate: string | null; companions: WatchCard[] }>('issue', issueParams, signal),
    enabled: enabled && Boolean(vodId && issue && issuePattern.test(issue)), staleTime: 300_000, retry: 1,
  });
  return { companions: publication.data?.companions ?? [], issueDate: publication.data?.issueDate ?? null };
}
