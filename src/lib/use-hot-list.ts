'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from './client-api';
import type { DoubanItem, HotListResponse } from './types';
import movieSnapshot from './movie-weekly-snapshot.json';

export const movieChartId = 'douban_movie_weekly';

/** Small same-origin posters for verified snapshot entries. A changed cover still uses the live feed. */
export function weeklyThumbnail(item: DoubanItem) {
  return movieSnapshot.items.some(known => known.id === item.id && known.cover === item.cover)
    ? '/weekly-posters/' + item.id + '.webp' : undefined;
}

export function useHotList(id: string) {
  const isMovie = id === movieChartId;
  return useQuery<HotListResponse>({
    queryKey: ['hot-list', id],
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      if (signal.aborted) cancel();
      const timer = setTimeout(cancel, 10_000);
      try {
        return await api.hotList(id, controller.signal);
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
    },
    initialData: isMovie ? movieSnapshot : undefined,
    initialDataUpdatedAt: 0,
    staleTime: 10 * 60_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    refetchInterval: query => isMovie && (query.state.data?.snapshot || query.state.status === 'error') ? 60_000 : false,
  });
}
