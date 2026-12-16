import { afterEach, describe, expect, it, vi } from 'vitest';
import { tmdbImageIdentity, observePosterCandidate, preferObservedPosterPath, preferAutomaticPosterPath, registerPopularPosterPlan } from './image-registry';
import { popularImagePlan, popularImageProxyUrl } from './popular-image-plan.mjs';
import { publicTmdbImageCacheHeaders } from './image-cache-policy';

const image = 'https://image.tmdb.org/t/p/w1280/PosterV2.jpg';
const proxy = '/api/media-proxy?url=' + encodeURIComponent(image);
const response = (headers: Record<string,string> = {}, status=200) => new Response('fixture', { status, headers: { 'Content-Type':'image/jpeg', 'Cache-Control':'public, max-age=7200', ...headers } });
const request = (headers: Record<string,string> = {}) => new Request('https://example.test'+proxy, {headers});
const policy = (overrides: Partial<Parameters<typeof publicTmdbImageCacheHeaders>[0]> = {}) => publicTmdbImageCacheHeaders({ publicBrowse:true, request:request(), targetUrl:image, finalUrl:image, response:response(), ...overrides });

describe('Poster Engine V2 resource and cache policy', () => {
  afterEach(() => vi.useRealTimers());
  it('uses exact version/rendition identities and never indexes signed or unrelated sources', () => {
    expect(tmdbImageIdentity(image)?.rendition).toBe('w1280');
    expect(tmdbImageIdentity(image)?.key).not.toEqual(tmdbImageIdentity(image.replace('w1280','original'))?.key);
    expect(tmdbImageIdentity(image+'?token=private')).toBeUndefined();
    expect(tmdbImageIdentity('https://example.test/poster.jpg')).toBeUndefined();
  });
  it('preserves original cache restrictions and sets bounded public image CDN policy', () => {
    expect(policy()?.['Netlify-CDN-Cache-Control']).toBe('public, durable, max-age=3600, no-transform');
    expect(policy({response:response({'Cache-Control':'public, max-age=100',age:'40'})})?.['Cache-Control']).toBe('public, max-age=60, no-transform');
  });
  it('does not share private, partial, credentialed, failed, expired or non-raster responses', () => {
    for (const item of [
      {publicBrowse:false},
      {request:request({cookie:'session=test'})},
      {request:request({authorization:'Bearer test'})},
      {request:request({range:'bytes=0-1'})},
      {response:response({'Cache-Control':'private, max-age=300'})},
      {response:response({'Cache-Control':'public, no-store, max-age=300'})},
      {response:response({'Cache-Control':'public, max-age=100',age:'100'})},
      {response:response({'set-cookie':'session=test'})},
      {response:response({vary:'Cookie'})},
      {response:response({'content-type':'text/html'})},
      {response:response({},206)},
      {response:response({},404)},
      {finalUrl:image.replace('w1280','original')},
    ]) expect(policy(item)).toBeUndefined();
  });
  it('prefers a recently successful identical route only after an observed direct failure', () => {
    vi.useFakeTimers();
    observePosterCandidate(image,{ok:false});
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([image,proxy]);
    observePosterCandidate(proxy,{ok:true,width:1280,height:720});
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([proxy,image]);
    expect(preferObservedPosterPath([image,proxy],'direct')).toEqual([image,proxy]);
    expect(preferObservedPosterPath([image,proxy],'custom')).toEqual([image,proxy]);
    vi.advanceTimersByTime(5*60_000+1);
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([image,proxy]);
  });
});

describe('automatic public poster routing',()=>{
  afterEach(()=>{registerPopularPosterPlan(null);vi.useRealTimers();});
  const asset=(name:string,size='w500')=>'https://image.tmdb.org/t/p/'+size+'/'+name+'.jpg';
  const candidates=(url:string)=>[url,popularImageProxyUrl(url)!];
  it('uses the exact shared warm-up cohort, never changes the rendition or expands stale data',()=>{
    const first=asset('cohort-first'),next=asset('cohort-next'),backdrop=asset('cohort-backdrop','w1280');
    const data={source:'tmdb',stale:false,movies:[{cover:first,backdrop},...Array.from({length:4},(_,i)=>({cover:asset('cohort-'+i)})),{cover:next}],series:[{cover:asset('cohort-series')}]};
    const plan=popularImagePlan(data);
    expect(plan[0]).toEqual({kind:'backdrop',url:backdrop});
    expect(plan.some(x=>x.url===next)).toBe(true);
    registerPopularPosterPlan(data);
    expect(preferAutomaticPosterPath(candidates(first))).toEqual([...candidates(first)].reverse());
    expect(preferAutomaticPosterPath(candidates(asset('cohort-first','original')))).toEqual(candidates(asset('cohort-first','original')));
    expect(preferAutomaticPosterPath([first,'https://other.test/p.jpg'])).toEqual([first,'https://other.test/p.jpg']);
    registerPopularPosterPlan({...data,stale:true});
    expect(preferAutomaticPosterPath(candidates(first))).toEqual(candidates(first));
  });
  it('uses real recent proxy failures and comparable latency to preserve the direct fallback',()=>{
    vi.useFakeTimers();
    const failed=asset('auto-failed'),slow=asset('auto-slow');
    registerPopularPosterPlan({source:'tmdb',stale:false,movies:[{cover:failed},{cover:slow}],series:[]});
    observePosterCandidate(popularImageProxyUrl(failed)!,{ok:false});
    expect(preferAutomaticPosterPath(candidates(failed))).toEqual(candidates(failed));
    observePosterCandidate(slow,{ok:true,networkDurationMs:60});
    observePosterCandidate(popularImageProxyUrl(slow)!,{ok:true,networkDurationMs:250});
    expect(preferAutomaticPosterPath(candidates(slow))).toEqual(candidates(slow));
    vi.advanceTimersByTime(15*60_000+1);
    expect(preferAutomaticPosterPath(candidates(failed))).toEqual(candidates(failed));
  });
  it('does not infer comparable transfer time from opaque or cached resource timing',()=>{
    const url=asset('auto-opaque','w780');
    registerPopularPosterPlan({source:'tmdb',stale:false,movies:[{cover:url}],series:[]});
    observePosterCandidate(url,{ok:true,durationMs:1});
    observePosterCandidate(popularImageProxyUrl(url)!,{ok:true,durationMs:500});
    expect(preferAutomaticPosterPath(candidates(url))).toEqual([...candidates(url)].reverse());
  });
});
