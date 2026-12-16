import type { DoubanItem } from '@/lib/types';

export type PosterOrigin = { provider: 'tmdb'; type: 'movie' | 'tv' } | { provider: 'bangumi' };
const validId = (id: string | null): id is string => Boolean(id && /^[1-9]\d{0,11}$/.test(id));

/** Use only the authoritative source field or the actual catalogue endpoint
 * context. Never infer a provider or media type from title, image host, or ID. */
export function buildPosterDetailParams(movie: DoubanItem, origin?: PosterOrigin): URLSearchParams | null {
  if (!validId(movie.id) || !movie.title?.trim()) return null;
  if (origin && movie.provider !== undefined && movie.provider !== origin.provider) return null;
  const provider = origin?.provider ?? movie.provider;
  if (provider !== 'tmdb' && provider !== 'bangumi') return null;
  if (origin?.provider === 'tmdb' && typeof movie.isTv === 'boolean' && movie.isTv !== (origin.type === 'tv')) return null;
  // A legacy TMDB item without an explicit type must have trusted context.
  if (provider === 'tmdb' && origin?.provider !== 'tmdb' && typeof movie.isTv !== 'boolean') return null;
  const params = new URLSearchParams({title:movie.title});
  if (movie.cover) params.set('pic',movie.cover);
  if (movie.rating) params.set('rating',movie.rating);
  if (movie.backdrop) params.set('backdrop',movie.backdrop);
  if (provider === 'tmdb') {
    params.set('tmdbId', movie.id);
    params.set('tmdbType', origin?.provider === 'tmdb' ? origin.type : movie.isTv ? 'tv' : 'movie');
  } else {
    params.set('bangumiId', movie.id);
  }
  return params;
}

type DetailIdentity = {kind:'tmdb';id:string;type:'movie'|'tv'} | {kind:'bangumi';id:string} | {kind:'cms'} | {kind:'invalid'};
/** CMS resource links retain their own namespace and existing routing.
 * Malformed/conflicting explicit catalogue links never fall through to CMS
 * or silently select one of the competing provider IDs. */
export function parseDetailIdentity(params: Pick<URLSearchParams,'get'|'getAll'|'has'>): DetailIdentity {
  const tmdb=params.has('tmdbId'),bangumi=params.has('bangumiId'),type=params.has('tmdbType');
  if (!tmdb && !bangumi && !type) return {kind:'cms'};
  if ((tmdb && bangumi) || (!tmdb && type) ||
      ['tmdbId','bangumiId','tmdbType'].some(key=>params.getAll(key).length>1) ||
      params.has('source') || params.has('id')) return {kind:'invalid'};
  if (tmdb) {
    const id=params.get('tmdbId'), mediaType=params.get('tmdbType');
    if (!validId(id) || (mediaType!=='movie' && mediaType!=='tv')) return {kind:'invalid'};
    return {kind:'tmdb',id,type:mediaType};
  }
  const id=params.get('bangumiId');
  return validId(id) ? {kind:'bangumi',id} : {kind:'invalid'};
}
