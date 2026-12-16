import { queryOptions } from '@tanstack/react-query';
import type { DoubanItem } from '@/lib/types';
import { registerPopularPosterPlan } from '@/lib/poster/image-registry';

export interface HomeTrendingResponse {
  movies: DoubanItem[];
  series: DoubanItem[];
  source: 'tmdb';
  updatedAt: string;
  stale: boolean;
}

async function fetchHomeTrending(signal?: AbortSignal): Promise<HomeTrendingResponse> {
  // Match the public HTML fetch preload (same-origin credentials and default
  // cache mode). Private browsing keeps explicit revalidation.
  const response = await fetch('/api/ipad-edition/trending', {
    signal,
    cache: process.env.PUBLIC_BROWSE_MODE === 'true' ? 'default' : 'no-cache',
  });
  if (!response.ok) throw new Error('当前热榜暂时不可用');
  const data = await response.json() as HomeTrendingResponse;
  if (process.env.PUBLIC_BROWSE_MODE === 'true' && typeof window !== 'undefined') registerPopularPosterPlan(data);
  return data;
}

/** Both home and search use the same QueryClient cache and in-flight request. */
export const homeTrendingQueryOptions = () => queryOptions({
  queryKey: ['ipad-edition-home-trending'],
  queryFn: ({ signal }) => fetchHomeTrending(signal),
  staleTime: 15 * 60_000,
  retry: 1,
});
