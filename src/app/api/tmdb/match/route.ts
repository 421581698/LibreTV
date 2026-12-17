import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { bridgeTmdbResponse } from '@/lib/tmdb-bridge';
import { fetchTmdbJson } from '@/lib/tmdb';
import { TmdbResponseError } from '@/lib/tmdb-request-gate';
import { getCache, setCache } from '@/lib/fetch-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SearchItem = {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
};
type SearchResponse = { results?: SearchItem[] };
type MediaType = 'movie' | 'tv';

function normalizeTitle(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase()
    // Remove only a trailing release-year suffix. Years can be part of a
    // genuine title (for example "1917" or "2001: A Space Odyssey").
    .replace(/[\s(（\[]+(?:19|20)\d{2}[)）\]]?$/u, '')
    .replace(/[\s\p{P}\p{S}\p{Z}]+/gu, '');
}

function yearOf(item: SearchItem, type: MediaType): string {
  const date = type === 'movie' ? item.release_date : item.first_air_date;
  return typeof date === 'string' ? date.slice(0, 4) : '';
}

function mediaTitle(item: SearchItem, type: MediaType): string {
  return type === 'movie' ? item.title || '' : item.name || '';
}

function originalMediaTitle(item: SearchItem, type: MediaType): string {
  return type === 'movie' ? item.original_title || '' : item.original_name || '';
}

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  // 公开浏览 Preview 缺少原生 TMDB 密钥时，服务端桥接原版 Preview Worker 的同一
  // TMDB 接口，保持原版 TMDB 身份、海报与详情数据；配置原生密钥后自动绕过。
  const bridged = await bridgeTmdbResponse(req, {
    path: '/api/tmdb/match',
    cacheHeaders: { 'Cache-Control': 'public, max-age=900, s-maxage=21600, stale-while-revalidate=86400', 'Netlify-Vary': 'query' },
  });
  if (bridged) return bridged;

  const params = new URL(req.url).searchParams;
  const type = params.get('type');
  const year = (params.get('year') || '').trim();
  const titles = [...new Set([
    params.get('title') || '',
    params.get('alternateTitle') || '',
    params.get('originalTitle') || '',
    ...params.getAll('alias'),
  ].map((value) => value.trim().slice(0, 100)).filter((value) => value.length >= 2))];

  if (!titles.length || (type !== 'movie' && type !== 'tv')) {
    return NextResponse.json({ error: '影片标题或类型无效' }, { status: 400 });
  }
  if (year && !/^\d{4}$/.test(year)) {
    return NextResponse.json({ error: '年份必须为四位数字' }, { status: 400 });
  }

  const mediaType = type as MediaType;
  const normalized = [...new Set(titles.map(normalizeTitle).filter(Boolean))];
  const cacheKey = `tmdb:match:${mediaType}:${year}:${normalized.slice().sort().join('|')}`;
  const cached = getCache<Record<string, unknown>>(cacheKey);
  if (cached) return NextResponse.json(cached, {
    headers: { 'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-while-revalidate=3600', 'Netlify-Vary': 'query' },
  });

  try {
    const byId = new Map<number, { item: SearchItem; score: number; yearMatch: boolean }>();
    // Search all known titles concurrently to avoid serial API latency. Do not
    // stop at the first partial hit: aliases may reveal the correct candidate.
    const searchResults = await Promise.allSettled(titles.slice(0, 4).map((searchTerm) =>
      fetchTmdbJson<SearchResponse>(`/search/${mediaType}`, {
        query: searchTerm,
        language: 'zh-CN',
        include_image_language: 'zh,null,en',
        include_adult: 'false',
        page: '1',
      },{timeoutMs:4000,retries:0}),
    ));
    const hasSearchFailure = searchResults.some((result) => result.status === 'rejected');
    const searchPayloads = searchResults.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    if (!searchPayloads.length) {
      const failed = searchResults.find((result) => result.status === 'rejected');
      throw failed?.status === 'rejected' ? failed.reason : new Error('TMDB_SEARCH_UNAVAILABLE');
    }
    // A partial alias search cannot prove that a candidate is unambiguous.
    // Preserve the original artwork and allow a fresh retry instead of caching it.
    if (hasSearchFailure) {
      const limited=searchResults.find(result=>result.status==='rejected'&&result.reason instanceof TmdbResponseError&&(result.reason.status===429||result.reason.status===503));
      if(limited?.status==='rejected')throw limited.reason;
      return NextResponse.json({ match: null }, { headers: { 'Cache-Control': 'no-store' } });
    }
    for (const payload of searchPayloads) {
      for (const item of Array.isArray(payload.results) ? payload.results : []) {
        if (!Number.isInteger(item.id) || item.id <= 0) continue;
        const localized = normalizeTitle(mediaTitle(item, mediaType));
        const original = normalizeTitle(originalMediaTitle(item, mediaType));
        const localizedMatch = normalized.includes(localized) && Boolean(localized);
        const originalMatch = normalized.includes(original) && Boolean(original);
        if (!localizedMatch && !originalMatch) continue;

        const candidateYear = yearOf(item, mediaType);
        if (year && candidateYear !== year) continue;
        const yearMatch = Boolean(year && candidateYear === year);
        const score = (localizedMatch ? 4 : 0)
          + (originalMatch ? 3 : 0)
          + (yearMatch ? 4 : 0);
        const previous = byId.get(item.id);
        if (!previous || score > previous.score) byId.set(item.id, { item, score, yearMatch });
      }
    }

    const ranked = [...byId.values()].sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const second = ranked[1];
    // If same-title remakes remain indistinguishable, preserve source artwork
    // instead of risking a high-resolution image from the wrong film.
    const ambiguous = Boolean(best && (
      (second && (best.score === second.score || !year))
      || (!year && ranked.length > 1)
    ));
    // Without a release year, require both localized and original title
    // identity signals and a single exact candidate. A lone localized-title
    // hit is not enough to replace the source poster safely.
    const hasConfidentNoYearMatch = Boolean(best && best.score >= 7 && ranked.length === 1);
    if (!best || ambiguous || (year ? best.score < 3 : !hasConfidentNoYearMatch)) {
      const empty = { match: null };
      setCache(cacheKey, empty, 30 * 60 * 1000);
      return NextResponse.json(empty, {
        headers: { 'Cache-Control': 'public, max-age=300, s-maxage=1800', 'Netlify-Vary': 'query' },
      });
    }

    const candidate = best.item;
    const result = {
      match: {
        id: candidate.id,
        type: mediaType,
        title: mediaTitle(candidate, mediaType),
        year: yearOf(candidate, mediaType),
        posterUrl: candidate.poster_path ? `https://image.tmdb.org/t/p/original${candidate.poster_path}` : '',
        backdropUrl: candidate.backdrop_path ? `https://image.tmdb.org/t/p/original${candidate.backdrop_path}` : '',
      },
    };
    setCache(cacheKey, result, 6 * 60 * 60 * 1000);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'public, max-age=900, s-maxage=21600, stale-while-revalidate=86400', 'Netlify-Vary': 'query' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const status = /^TMDB_HTTP_(401|403|429)$/.exec(message)?.[1];
    console.error('[TMDB match] request failed', { type: mediaType, code: status ? `TMDB_HTTP_${status}` : 'TMDB_UPSTREAM_ERROR' });
    return NextResponse.json({ error: 'TMDB 高清图片匹配暂时不可用' }, {
      status: error instanceof TmdbResponseError&&(error.status===429||error.status===503)?error.status:502,
      headers: { 'Cache-Control': 'no-store','Netlify-CDN-Cache-Control':'no-store',...(error instanceof TmdbResponseError&&error.retryAfter?{'Retry-After':error.retryAfter}:{}) },
    });
  }
}
