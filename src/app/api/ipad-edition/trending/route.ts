import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { isPublicBrowseMode } from '@/lib/auth';
import { publicCatalogCacheControl } from '@/lib/fetch-utils';
import { fetchTmdbJson, getTmdbPosterBase } from '@/lib/tmdb';
import { fetchDoubanRecommend } from '@/lib/douban';
import { combineRegionalTrending, type TrendingCandidate } from '@/lib/ipad-edition/home-trending';
import { fetchLicensedRankings, rankWithLicensedSignals } from '@/lib/ipad-edition/licensed-douban-rankings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A refresh means polling the provider, not promising that the provider's
// own rankings change every fifteen minutes.
const REFRESH_MS = 15 * 60_000;

interface TmdbEntry {
  id?: number;
  title?: string;
  name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  vote_average?: number;
  vote_count?: number;
}
interface TmdbPage { results?: TmdbEntry[] }
interface HomeTrendingResponse {
  movies: ReturnType<typeof combineRegionalTrending>;
  series: ReturnType<typeof combineRegionalTrending>;
  source: 'tmdb' | 'douban';
  rankingSource: 'tmdb' | 'licensed-douban-tmdb' | 'douban';
  updatedAt: string;
  stale: boolean;
}

let lastSuccess: HomeTrendingResponse | null = null;
let cacheExpiresAt = 0;
let pending: Promise<HomeTrendingResponse> | null = null;

function candidates(page: TmdbPage, base: string, isTv: boolean): TrendingCandidate[] {
  return (Array.isArray(page.results) ? page.results : [])
    .filter((item) => Number.isInteger(item.id) && (item.id ?? 0) > 0 &&
      Boolean((item.title || item.name)?.trim() && item.poster_path?.startsWith('/')))
    .map((item) => ({
      id: String(item.id),
      title: (item.title || item.name || '').trim(),
      cover: base + item.poster_path,
      ...(item.backdrop_path?.startsWith('/') ?
        { backdrop: 'https://image.tmdb.org/t/p/w1280' + item.backdrop_path } : {}),
      rating: typeof item.vote_average === 'number' && Number.isFinite(item.vote_average)
        ? item.vote_average.toFixed(1) : undefined,
      voteCount: item.vote_count,
      isTv,
      ...(item.release_date ? { releaseDate: item.release_date } : {}),
    }));
}

async function fetchCurrentRankings(): Promise<HomeTrendingResponse> {
  // A failed regional source must not blank a working worldwide chart, and
  // vice versa. Never invent titles, scores, source labels or freshness.
  const requests = await Promise.allSettled([
    fetchTmdbJson<TmdbPage>('/trending/movie/day', { language: 'zh-CN' }),
    fetchTmdbJson<TmdbPage>('/discover/movie', {
      language: 'zh-CN', with_origin_country: 'CN', sort_by: 'popularity.desc',
      include_adult: 'false', page: '1',
    }),
    fetchTmdbJson<TmdbPage>('/trending/tv/day', { language: 'zh-CN' }),
    fetchTmdbJson<TmdbPage>('/discover/tv', {
      language: 'zh-CN', with_origin_country: 'CN', sort_by: 'popularity.desc',
      include_adult: 'false', page: '1',
    }),
  ]);
  const get = (index: number): TmdbPage =>
    requests[index].status === 'fulfilled' ? requests[index].value : { results: [] };
  if (requests.every((result) => result.status === 'rejected')) {
    throw new Error('TMDB_TRENDING_UNAVAILABLE');
  }
  const imageBase = await getTmdbPosterBase();
  const movies = combineRegionalTrending(
    candidates(get(0), imageBase, false), candidates(get(1), imageBase, false),
  );
  const series = combineRegionalTrending(
    candidates(get(2), imageBase, true), candidates(get(3), imageBase, true),
  );
  if (!movies.length && !series.length) throw new Error('TMDB_TRENDING_EMPTY');

  // An explicitly licensed, fresh, externally normalized Douban ranking can
  // promote exact-matched TMDB titles. When absent or invalid, we retain the
  // real TMDB trend ranking and never claim a Douban score.
  const licensed = await fetchLicensedRankings().catch(() => null);
  const licensedMatches = licensed
    ? movies.some((item) => licensed.movies.some((rank) => rank.tmdbId === item.id)) ||
      series.some((item) => licensed.series.some((rank) => rank.tmdbId === item.id))
    : false;
  return {
    movies: licensed ? rankWithLicensedSignals(movies, licensed.movies) : movies,
    series: licensed ? rankWithLicensedSignals(series, licensed.series) : series,
    source: 'tmdb',
    rankingSource: licensedMatches ? 'licensed-douban-tmdb' : 'tmdb',
    updatedAt: new Date().toISOString(),
    stale: false,
  };
}

// PR #123 的公开目录缓存适配到最新版热榜：公开浏览模式下让 Netlify Edge 调用缓存头，
// 避免每次打开 iPad Edition 首页都跨境回源 TMDB/豆瓣。私有部署与错误响应保持 no-store。
function publicCacheHeaders(): { 'Cache-Control': string } {
  return {
    'Cache-Control': publicCatalogCacheControl(isPublicBrowseMode()) ?? 'no-store',
  };
}

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;
  const now = Date.now();
  if (lastSuccess && now < cacheExpiresAt) {
    return NextResponse.json(lastSuccess, { headers: publicCacheHeaders() });
  }
  if (!pending) {
    pending = fetchCurrentRankings().finally(() => { pending = null; });
  }
  try {
    const result = await pending;
    lastSuccess = result;
    cacheExpiresAt = Date.now() + REFRESH_MS;
    return NextResponse.json(result, { headers: publicCacheHeaders() });
  } catch {
    // Preserve the last actually fetched rankings on a temporary upstream
    // outage. Stale must be explicit, never presented as a current refresh.
    if (lastSuccess) {
      return NextResponse.json({ ...lastSuccess, stale: true },
        { headers: publicCacheHeaders() });
    }
    // Cold start without TMDB credentials/connectivity: use the legacy
    // LibreTV key-free Douban public catalogue so the iPad home rails and hero
    // still display real posters and titles. The `source` field says `douban`;
    // this is never labeled or scored as a TMDB/Douban licensed ranking.
    try {
      const [movies, series] = await Promise.all([
        fetchDoubanRecommend('movie', '热门', 0, 10),
        fetchDoubanRecommend('tv', '热门', 0, 10),
      ]);
      if (movies.length || series.length) {
        const fallback: HomeTrendingResponse = {
          movies, series, source: 'douban', rankingSource: 'douban',
          updatedAt: new Date().toISOString(), stale: false,
        };
        lastSuccess = fallback;
        cacheExpiresAt = Date.now() + REFRESH_MS;
        return NextResponse.json(fallback, { headers: publicCacheHeaders() });
      }
    } catch {
      // Both providers failed; report the original trend unavailability.
    }
    return NextResponse.json({ error: '实时热榜暂不可用', code: 'TRENDING_UNAVAILABLE' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
