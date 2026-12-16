import { queryOptions } from '@tanstack/react-query';
import type { DoubanItem } from '@/lib/types';

export interface HomeTrendingResponse {
  movies: DoubanItem[];
  series: DoubanItem[];
  source: 'tmdb';
  updatedAt: string;
  stale: boolean;
}

async function fetchHomeTrending(signal?: AbortSignal): Promise<HomeTrendingResponse> {
  // Retain the existing homepage revalidation and server cache policy.
  const response = await fetch('/api/ipad-edition/trending', { signal, cache: 'no-cache' });
  if (!response.ok) throw new Error('当前热榜暂时不可用');
  return response.json() as Promise<HomeTrendingResponse>;
}

/** Both home and search use the same QueryClient cache and in-flight request. */
export const homeTrendingQueryOptions = () => queryOptions({
  queryKey: ['ipad-edition-home-trending'],
  queryFn: ({ signal }) => fetchHomeTrending(signal),
  staleTime: 15 * 60_000,
  retry: 1,
});
