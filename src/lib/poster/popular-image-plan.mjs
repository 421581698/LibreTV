/** Shared exact-rendition warm-up selection. Eligibility is NOT a cache hit. */
export const POPULAR_IMAGE_LIMIT=10;
export function officialImage(value) {
  if(typeof value!=='string')return null;
  try {
    const u=new URL(value);
    return u.origin==='https://image.tmdb.org' && !u.username && !u.password && !u.search && !u.hash &&
      /^\/t\/p\/(original|w[1-9]\d{1,3}|h[1-9]\d{1,3})\/[A-Za-z0-9_-]{1,180}\.(jpg|jpeg|png|webp|avif)$/i.test(u.pathname) ? u.href : null;
  } catch {return null;}
}
export function popularImagePlan(data) {
  if(!data||data.source!=='tmdb'||data.stale!==false||!Array.isArray(data.movies))return [];
  const picks=[],seen=new Set();
  const add=(kind,value)=>{
    const url=officialImage(value);
    if(!url||seen.has(url))return;
    seen.add(url);picks.push({kind,url});
  };
  add('backdrop',data.movies[0]?.backdrop);
  for(const item of data.movies.slice(0,4))add('movie-poster',item?.cover);
  for(const item of (Array.isArray(data.series)?data.series:[]).slice(0,3))add('series-poster',item?.cover);
  for(const item of data.movies.slice(4,6))add('next-movie-poster',item?.cover);
  return picks.slice(0,POPULAR_IMAGE_LIMIT);
}
export function popularImageProxyUrl(url) {
  const canonical=officialImage(url);
  return canonical ? '/api/media-proxy?url='+encodeURIComponent(canonical) : null;
}
