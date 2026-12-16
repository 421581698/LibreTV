import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { bridgeTmdbResponse } from '@/lib/tmdb-bridge';
import { fetchTmdbJson } from '@/lib/tmdb';
import { TmdbResponseError } from '@/lib/tmdb-request-gate';
import { isPublicBrowseMode } from '@/lib/auth';
import { assertMetadataIdentity, loadDetail, isTransientMetadataError } from '@/lib/ipad-edition/detail-cache';
import { selectPreferredTmdbBackdrop, selectPreferredTmdbPoster, type TmdbPosterImage } from '@/lib/poster/tmdb-poster-preference';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type MediaType = 'movie' | 'tv';
const CACHE_TTL = 6 * 60 * 60 * 1000;

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const params = new URL(req.url).searchParams;
  const type = params.get('type');
  const id = params.get('id') || '';
  if (type !== 'movie' && type !== 'tv') {
    return NextResponse.json({ error: 'type 仅支持 movie 或 tv' }, { status: 400 });
  }
  if (!/^\d{1,12}$/.test(id) || Number(id) <= 0) {
    return NextResponse.json({ error: 'TMDB ID 无效' }, { status: 400 });
  }

  const language = (params.get('language') || 'zh-CN').slice(0, 12);
  if (!/^[a-z]{2}-[A-Z]{2}$/.test(language)) {
    return NextResponse.json({ error: 'language 无效' }, { status: 400 });
  }
  const cacheKey = `tmdb:details:v3:${type}:${id}:${language}`;
  const publicHeaders:Record<string,string> = isPublicBrowseMode()
    ? {'Cache-Control':'public, max-age=900, s-maxage=21600, stale-while-revalidate=600','Netlify-CDN-Cache-Control':'public, durable, s-maxage=21600, stale-while-revalidate=600','Netlify-Vary':'query'}
    : {'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};

  try {
    const detail = await loadDetail(cacheKey,CACHE_TTL,async()=>{
    const bridged=await bridgeTmdbResponse(req,{path:'/api/tmdb/details',cacheHeaders:publicHeaders});
    if(bridged){
      if(!bridged.ok)throw new TmdbResponseError(bridged.status,bridged.headers.get('retry-after'),'bridge',bridged.headers.get('x-libretv-metadata-backpressure')==='bridge');
      const data:unknown=await bridged.json();
      assertMetadataIdentity(data,id,type==='movie'?['title','original_title']:['name','original_name']);
      return {data,partial:bridged.headers.get('X-LibreTV-Metadata-Partial')==='true'||bridged.headers.get('X-LibreTV-Metadata-Stale')==='true'};
    }
    type DetailPayload = Record<string, unknown> & {poster_path?:string|null;backdrop_path?:string|null;images?:{posters?:TmdbPosterImage[];backdrops?:TmdbPosterImage[];logos?:unknown[]}};
    let payload:DetailPayload;
    let partial=false;
    try {
    payload = await fetchTmdbJson<DetailPayload>(`/${type}/${id}`, {
      language,
      append_to_response: 'images,credits,videos,release_dates,content_ratings,translations,alternative_titles',
      // Include transparent title art for the cinematic detail page; server-only TMDB request.
      // TMDB returns localized and language-neutral logo variants in the appended images response.
      include_image_language: 'zh,null,en',
    });
    } catch(error) {
      if(!isTransientMetadataError(error)||(error instanceof Error&&error.message==='TMDB_HTTP_429')||(error instanceof TmdbResponseError&&error.localBackpressure))throw error;
      payload=await fetchTmdbJson<DetailPayload>(`/${type}/${id}`,{language},{timeoutMs:4000,retries:0});
      partial=true;
    }
    assertMetadataIdentity(payload,id,type==='movie'?['title','original_title']:['name','original_name']);
    const originalLanguage = payload.original_language;
    if (!partial && typeof originalLanguage === 'string' && /^[a-z]{2}$/.test(originalLanguage)
      && originalLanguage !== 'zh' && originalLanguage !== 'en') {
      try {
        const originalImages = await fetchTmdbJson<{ logos?: unknown[] }>(`/${type}/${id}/images`, {
          include_image_language: originalLanguage,
        },{timeoutMs:2500,retries:0});
        if (Array.isArray(originalImages.logos)) {
          payload.images = { ...payload.images, logos: [...(payload.images?.logos ?? []), ...originalImages.logos] };
        }
      } catch { partial=true; /* Keep all verified base and appended data. */ }
    }
    const preferredPoster = selectPreferredTmdbPoster(payload.images?.posters, payload.poster_path);
    const preferredBackdrop = selectPreferredTmdbBackdrop(payload.images?.backdrops, payload.backdrop_path);
    const result = {
      ...payload,
      ...(preferredPoster ? { poster_path: preferredPoster } : {}),
      ...(preferredBackdrop ? { backdrop_path: preferredBackdrop } : {}),
    };
    return {data:result,partial};
    });
    const headers:Record<string,string> = detail.stale||detail.partial
      ? {'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'} : {...publicHeaders};
    if(detail.stale)headers['X-LibreTV-Metadata-Stale']='true';
    if(detail.partial)headers['X-LibreTV-Metadata-Partial']='true';
    return NextResponse.json(detail.data,{headers});
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const status = /^TMDB_HTTP_(404|401|403|429)$/.exec(message)?.[1];
    const httpStatus = status === '404' ? 404 : status === '429' ? 429 : 502;
    const safeMessage = status === '404'
      ? 'TMDB 中没有找到这部影片'
      : status === '401' || status === '403'
        ? 'TMDB 访问凭据无效，请检查 Preview 环境配置'
        : status === '429'
          ? 'TMDB 请求过于频繁，请稍后重试'
          : '暂时无法获取 TMDB 影片详情';
    const headers:Record<string,string>={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};
    if(error instanceof TmdbResponseError){
      headers['X-LibreTV-Metadata-Transport']=error.lane;
      if(error.retryAfter)headers['Retry-After']=error.retryAfter;
      if(error.localBackpressure)headers['X-LibreTV-Metadata-Backpressure']=error.lane;
    }
    console.error('[TMDB details] request failed', { type, code: status ? `TMDB_HTTP_${status}` : 'TMDB_UPSTREAM_ERROR', transport: error instanceof TmdbResponseError?error.lane:'unknown', localBackpressure:error instanceof TmdbResponseError&&error.localBackpressure });
    return NextResponse.json({ error: safeMessage }, { status: error instanceof TmdbResponseError&&error.localBackpressure&&error.status===503?503:httpStatus, headers });
  }
}
