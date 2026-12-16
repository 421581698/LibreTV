import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { bridgeTmdbResponse } from '@/lib/tmdb-bridge';
import { fetchTmdbJson, getTmdbPosterBase } from '@/lib/tmdb';
import { getCache, setCache } from '@/lib/fetch-utils';
import { officialImage } from '@/lib/poster/popular-image-plan.mjs';
import { TmdbResponseError } from '@/lib/tmdb-request-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface TmdbSearchItem {
  id: number;
  title?: string;
  original_title?: string;
  poster_path?: string | null;
}

interface TmdbSearchResponse {
  results?: TmdbSearchItem[];
}

interface TmdbReleaseDate {
  release_date?: string;
  type?: number;
}

interface TmdbReleaseRegion {
  iso_3166_1: string;
  release_dates?: TmdbReleaseDate[];
}

interface TmdbReleaseDatesResponse {
  results?: TmdbReleaseRegion[];
}

const CACHE_TTL = 60 * 60 * 1000;

function actualTheatricalReleaseDate(payload: TmdbReleaseDatesResponse, region: 'US' | 'CN'): string | undefined {
  const dates = (payload.results ?? [])
    .filter((entry) => entry.iso_3166_1 === region)
    .flatMap((entry) => entry.release_dates ?? [])
    // TMDB release types 2 and 3 are theatrical releases. Exclude premieres,
    // digital, physical and TV dates so the rail reflects cinema release dates.
    .filter((entry) => (entry.type === 2 || entry.type === 3) &&
      typeof entry.release_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}/.test(entry.release_date))
    .map((entry) => entry.release_date!.slice(0, 10))
    .sort();
  return dates[0];
}

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const catalogueParams=new URL(req.url).searchParams;
  if(catalogueParams.get('mode')==='catalogue'){
    const query=(catalogueParams.get('query')||'').trim();
    const headers:Record<string,string>={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};
    if(!query||query.length>50||catalogueParams.getAll('query').length!==1)return NextResponse.json({error:'检索词无效'},{status:400,headers});
    try{
      const bridge=await bridgeTmdbResponse(req,{path:'/api/tmdb/search',cacheHeaders:headers});
      if(bridge){
        if(!bridge.ok)return bridge;
        const data=await bridge.json();
        if(data.mode!=='catalogue'||!Array.isArray(data.items))return NextResponse.json({error:'目录搜索服务尚未就绪'},{status:502,headers});
        return NextResponse.json(data,{headers});
      }
      const response=await fetchTmdbJson<{results?:Array<{id:number;media_type?:string;title?:string;name?:string;poster_path?:string;backdrop_path?:string;vote_average?:number}>}>('/search/multi',{query,language:'zh-CN',include_adult:'false',page:'1'},{timeoutMs:5000,retries:0});
      const items=(response.results??[]).flatMap(item=>{
        const title=item.title||item.name;
        const cover=officialImage('https://image.tmdb.org/t/p/w500'+(item.poster_path||''));
        const backdrop=officialImage('https://image.tmdb.org/t/p/w1280'+(item.backdrop_path||''));
        if(!Number.isSafeInteger(item.id)||item.id<=0||!title||!cover||(item.media_type!=='movie'&&item.media_type!=='tv'))return [];
        return [{provider:'tmdb',id:String(item.id),title,cover,isTv:item.media_type==='tv',...(backdrop?{backdrop}:{}),...(typeof item.vote_average==='number'&&Number.isFinite(item.vote_average)?{rating:item.vote_average.toFixed(1)}:{})}];
      }).slice(0,20);
      return NextResponse.json({mode:'catalogue',items},{headers});
    }catch(error){
      if(error instanceof TmdbResponseError&&error.retryAfter)headers['Retry-After']=error.retryAfter;
      return NextResponse.json({error:'影视目录检索暂时不可用'},{status:error instanceof TmdbResponseError&&error.status===429?429:502,headers});
    }
  }

  // 公开浏览 Preview 缺少原生 TMDB 密钥时，服务端桥接原版 Preview Worker 的同一
  // TMDB 接口，保持原版 TMDB 身份、海报与详情数据；配置原生密钥后自动绕过。
  const bridged = await bridgeTmdbResponse(req, {
    path: '/api/tmdb/search',
    cacheHeaders: { 'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-while-revalidate=3600', 'Netlify-Vary': 'query' },
  });
  if (bridged) return bridged;

  const params = new URL(req.url).searchParams;
  const query = (params.get('query') || '').trim();
  const region = (params.get('region') || '').toUpperCase();

  if (query.length < 2 || query.length > 100) {
    return NextResponse.json({ error: '影片检索词长度必须为 2 至 100 个字符' }, { status: 400 });
  }
  if (!['US', 'CN'].includes(region)) {
    return NextResponse.json({ error: '上映地区仅支持 US 或 CN' }, { status: 400 });
  }

  const regionalCode = region as 'US' | 'CN';
  const cacheKey = `tmdb:search:movie:${regionalCode}:${query.toLocaleLowerCase()}`;
  const cached = getCache<{ items: unknown[] }>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, {
      headers: { 'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-while-revalidate=3600', 'Netlify-Vary': 'query' },
    });
  }

  try {
    const payload = await fetchTmdbJson<TmdbSearchResponse>('/search/movie', {
      query,
      region: regionalCode,
      language: 'zh-CN',
      include_image_language: 'zh,null,en',
      include_adult: 'false',
      page: '1',
    });
    const candidate = (Array.isArray(payload.results) ? payload.results : [])
      .find((item) => Number.isInteger(item.id) && item.id > 0 &&
        item.original_title?.trim().toLocaleLowerCase() === query.toLocaleLowerCase() &&
        Boolean(item.title?.trim()) && Boolean(item.poster_path));

    const imageBase = await getTmdbPosterBase();
    let items: Array<{ id: string; title: string; cover: string; releaseDate: string; releaseRegion: 'US' | 'CN'; isTv: false; provider: 'tmdb' }> = [];
    if (candidate?.poster_path) {
      const releases = await fetchTmdbJson<TmdbReleaseDatesResponse>(`/movie/${candidate.id}/release_dates`);
      const releaseDate = actualTheatricalReleaseDate(releases, regionalCode);
      if (releaseDate) {
        items = [{
          id: String(candidate.id),
          title: candidate.title || '',
          cover: imageBase + candidate.poster_path,
          releaseDate,
          releaseRegion: regionalCode,
          isTv: false,
          provider: 'tmdb',
        }];
      }
    }

    const result = { items };
    setCache(cacheKey, result, CACHE_TTL);
    return NextResponse.json(result, {
      headers: { 'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-while-revalidate=3600', 'Netlify-Vary': 'query' },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    const statusMatch = /^TMDB_HTTP_(\d{3})$/.exec(detail);
    const upstreamStatus = statusMatch ? Number(statusMatch[1]) : undefined;
    console.error('[TMDB movie search] request failed', {
      code: upstreamStatus ? `TMDB_HTTP_${upstreamStatus}` : 'TMDB_UPSTREAM_ERROR',
    });
    return NextResponse.json(
      { error: 'TMDB 影片检索暂时不可用', ...(upstreamStatus ? { upstreamStatus } : {}) },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
