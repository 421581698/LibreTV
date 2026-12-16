import type { HomeTrendingResponse } from './home-trending-query';
import type { DoubanItem } from '@/lib/types';
import { officialImage } from '@/lib/poster/popular-image-plan.mjs';

/** Narrow public projection: no private configuration or arbitrary URLs,
 * preserve provider identity, exact rendition, rank and actual timestamp. */
export function validatedHomeSeed(input:unknown, now=Date.now()):HomeTrendingResponse|undefined {
  if(!input||typeof input!=='object')return;
  const value=input as Record<string,unknown>;
  if(value.source!=='tmdb'||value.stale!==false||typeof value.updatedAt!=='string')return;
  const time=Date.parse(value.updatedAt);
  if(!Number.isFinite(time)||time>now+60_000||now-time>30*60_000)return;
  const read=(raw:unknown,isTv:boolean):DoubanItem[]=>{
    if(!Array.isArray(raw))return [];
    const result:DoubanItem[]=[];
    const seen=new Set<string>();
    for(const entry of raw.slice(0,30)){
      if(!entry||typeof entry!=='object')continue;
      const x=entry as Record<string,unknown>;
      const cover=officialImage(x.cover);
      if(typeof x.id!=='string'||!/^[1-9]\d{0,11}$/.test(x.id)||seen.has(x.id)||typeof x.title!=='string'||!x.title.trim()||x.title.length>300||!cover||
        (x.provider!==undefined&&x.provider!=='tmdb')||(typeof x.isTv==='boolean'&&x.isTv!==isTv))continue;
      const backdrop=officialImage(x.backdrop),coverHdr=officialImage(x.coverHdr);
      seen.add(x.id);
      result.push({id:x.id,title:x.title,cover,provider:'tmdb',isTv,
        ...(backdrop?{backdrop}:{}),...(coverHdr?{coverHdr}:{}),
        ...(typeof x.rating==='string'&&/^\d{1,2}(\.\d{1,2})?$/.test(x.rating)?{rating:x.rating}:{}),
        ...(typeof x.releaseDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x.releaseDate)?{releaseDate:x.releaseDate}:{})});
    }
    return result;
  };
  const movies=read(value.movies,false),series=read(value.series,true);
  if(!movies.length||!series.length)return;
  return {movies,series,source:'tmdb',updatedAt:value.updatedAt,stale:false};
}
