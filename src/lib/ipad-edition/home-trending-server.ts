import { NextResponse } from 'next/server';
import { fetchTmdbJson, getTmdbPosterBase } from '@/lib/tmdb';
import { isPublicBrowseMode } from '@/lib/auth';
import { publicCatalogCacheControl } from '@/lib/fetch-utils';
import { validatedHomeSeed } from '@/lib/ipad-edition/home-seed';
import { bridgeTmdbResponse } from '@/lib/tmdb-bridge';
import { combineRegionalTrending, type TrendingCandidate } from '@/lib/ipad-edition/home-trending';
import { fetchLicensedRankings, rankWithLicensedSignals } from '@/lib/ipad-edition/licensed-douban-rankings';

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
  source: 'tmdb';
  rankingSource: 'tmdb' | 'licensed-douban-tmdb';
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
  // Independent artwork configuration and the optional licensed feed must not
  // add serial round trips to the first-screen catalogue request.
  const [requests, imageBase, licensed] = await Promise.all([
    Promise.allSettled([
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
    ]),
    getTmdbPosterBase(),
    fetchLicensedRankings().catch(() => null),
  ]);
  const get = (index: number): TmdbPage =>
    requests[index].status === 'fulfilled' ? requests[index].value : { results: [] };
  if (requests.every((result) => result.status === 'rejected')) {
    throw new Error('TMDB_TRENDING_UNAVAILABLE');
  }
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

// 公开浏览模式下让 Netlify Edge 缓存公开目录响应，避免每次打开 iPad Edition
// 首页都跨境回源 TMDB；私有部署与错误响应保持 no-store。
function publicCacheHeaders(): Record<string, string> {
  // The feed is identical for every anonymous visitor. Target Netlify's own
  // cache explicitly; do not depend on the framework's generic cache defaults.
  if (!isPublicBrowseMode()) return { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store' };
  return {
    'Cache-Control': publicCatalogCacheControl(true) ?? 'no-store',
    'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=900, stale-while-revalidate=60',
    'Netlify-Vary': 'query',
  };
}

export async function loadHomeTrendingResponse(req: Request) {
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
        { headers: { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store' } });
    }
    // 公开浏览 Preview 未配置 TMDB 密钥时，从原版 Preview Worker 取回原版
    // TMDB 热榜数据；桥接失败则仍明确返回不可用，不返回虚构或替代数据。
    const cacheHeaders = publicCacheHeaders();
    const bridged = await bridgeTmdbResponse(req, {
      path: '/api/ipad-edition/trending',
      cacheHeaders,
    });
    if (bridged) {
      // Never extend the lifetime of a stale or malformed bridge response.
      // Return its original body unchanged; only fresh real rankings may be cached.
      try {
        const body = await bridged.clone().json();
        const seed=bridged.ok?validatedHomeSeed(body):undefined;
        if (!seed) {
          bridged.headers.set('Cache-Control', 'no-store');
          bridged.headers.set('Netlify-CDN-Cache-Control', 'no-store');
        } else {
          // ISR and /trending can call the same loader on one instance.
          // Keep original ranking metadata and upstream timestamp, never reset
          // freshness when the bridge itself served a cached response.
          lastSuccess={...seed,rankingSource:body.rankingSource==='licensed-douban-tmdb'?'licensed-douban-tmdb':'tmdb'};
          cacheExpiresAt=Math.max(Date.now(),Date.parse(seed.updatedAt)+REFRESH_MS);
        }
      } catch {
        bridged.headers.set('Cache-Control', 'no-store');
        bridged.headers.set('Netlify-CDN-Cache-Control', 'no-store');
      }
      return bridged;
    }
    return NextResponse.json({ error: '实时热榜暂不可用', code: 'TRENDING_UNAVAILABLE' },
      { status: 502, headers: { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store' } });
  }
}
