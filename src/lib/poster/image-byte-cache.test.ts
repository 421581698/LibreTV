import { describe, expect, it, vi } from 'vitest';
import { IMAGE_BYTE_CACHE_LIMITS, PosterByteCache } from './image-byte-cache';

const url = (name='a')=>'https://image.tmdb.org/t/p/w500/'+name+'.jpg';
const request = (target:string,headers:Record<string,string>={})=>new Request('https://example.test/api/media-proxy?url='+encodeURIComponent(target),{headers});
function upstream(target:string,body='abcdef',headers:Record<string,string>={}) {
  return {finalUrl:target,res:new Response(body,{headers:{'content-type':'image/jpeg','content-length':String(new TextEncoder().encode(body).byteLength),'cache-control':'public, max-age=120',...headers}})};
}
function call(cache:PosterByteCache,target:string,load:(signal:AbortSignal)=>Promise<ReturnType<typeof upstream>>,headers:Record<string,string>={}) {
  return cache.acquire({publicBrowse:true,request:request(target,headers),targetUrl:target,load});
}

describe('original poster byte cache',()=>{
  it('shares one origin request and independent byte-identical bodies',async()=>{
    const cache=new PosterByteCache();
    let release!:()=>void;
    const wait=new Promise<void>(resolve=>{release=resolve;});
    const load=vi.fn(async()=>{await wait;return upstream(url());});
    const a=call(cache,url(),load), b=call(cache,url(),load);
    // Wait for the load to start; a regional lookup may add a microtask.
    try { await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1)); }
    finally { release(); }
    const results=await Promise.all([a,b,call(cache,url(),load)]);
    for(const r of results) {
      expect(r && 'response' in r).toBe(true);
      if(r && 'response' in r) expect(await r.response.text()).toBe('abcdef');
    }
    const hit=await call(cache,url(),load);
    expect(hit && 'response' in hit && hit.response.headers.get('x-libretv-image-origin-result')).toBe('memory-hit');
    expect(load).toHaveBeenCalledTimes(1);
    expect(cache.snapshot()).toEqual({entries:1,objects:1,bytes:6,pending:0});
  });
  it('breaks down original transfer and digest timing without changing the bytes',async()=>{
    const cache=new PosterByteCache();
    const onTiming=vi.fn();
    const result=await cache.acquire({publicBrowse:true,request:request(url()),targetUrl:url(),load:async()=>upstream(url()),onTiming});
    expect(result && 'response' in result && await result.response.text()).toBe('abcdef');
    for(const name of ['poster_body','poster_digest']){
      const metric=onTiming.mock.calls.find(call=>call[0]===name);
      expect(metric?.[1]).toBeGreaterThanOrEqual(0);
    }
  });
  it('deduplicates identical content across exact independent file versions and expires indexes',async()=>{
    let now=0;
    const cache=new PosterByteCache(IMAGE_BYTE_CACHE_LIMITS,()=>now);
    for(const name of ['a','b']) await call(cache,url(name),async()=>upstream(url(name)));
    expect(cache.snapshot()).toEqual({entries:2,objects:1,bytes:6,pending:0});
    now=119000;
    const hit=await call(cache,url(),async()=>upstream(url(),'new'));
    expect(hit && 'response' in hit && hit.response.headers.get('cache-control')).toBe('public, max-age=1, no-transform');
    now=120001;
    expect(cache.snapshot()).toEqual({entries:0,objects:0,bytes:0,pending:0});
    const refreshed=await call(cache,url(),async()=>upstream(url(),'new'));
    if(refreshed && 'response' in refreshed) expect(await refreshed.response.text()).toBe('new');
    else throw Error('missing refreshed response');
  });
  it('bounds capacity and evicts least recently used resources',async()=>{
    const cache=new PosterByteCache({...IMAGE_BYTE_CACHE_LIMITS,bytes:10,imageBytes:8,entries:2});
    for(const name of ['a','b','c']) await call(cache,url(name),async()=>upstream(url(name),name.repeat(5)));
    expect(cache.snapshot()).toEqual({entries:2,objects:2,bytes:10,pending:0});
    const load=vi.fn(async()=>upstream(url(),'aaaaa'));
    await call(cache,url(),load);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('releases failed loads and truncated bodies, then retries correctly',async()=>{
    const cache=new PosterByteCache();
    const fail=vi.fn(async()=>{throw Error('origin failed');});
    expect(await Promise.all([call(cache,url(),fail),call(cache,url(),fail)])).toEqual([undefined,undefined]);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(await call(cache,url(),async()=>upstream(url(),'abc',{'content-length':'9'}))).toBeUndefined();
    expect(cache.snapshot()).toEqual({entries:0,objects:0,bytes:0,pending:0});
    const recovered=await call(cache,url(),async()=>upstream(url()));
    expect(recovered && 'response' in recovered).toBe(true);
  });
  it('does not share large/private streams, authenticated or conditional requests',async()=>{
    const cache=new PosterByteCache({...IMAGE_BYTE_CACHE_LIMITS,imageBytes:4});
    const load=vi.fn(async()=>upstream(url()));
    expect(await call(cache,url(),load,{cookie:'session=test'})).toBeUndefined();
    expect(await call(cache,url(),load,{'if-none-match':'"abc"'})).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    const result=await call(cache,url(),load);
    expect(result && 'upstream' in result && await result.upstream.res.text()).toBe('abcdef');
    const privateResult=await call(cache,url(),async()=>upstream(url(),'abc',{'cache-control':'private, max-age=60'}));
    expect(privateResult && 'upstream' in privateResult).toBe(true);
    expect(cache.snapshot()).toEqual({entries:0,objects:0,bytes:0,pending:0});
  });
  it('limits concurrent byte-buffer loads without blocking the existing stream path',async()=>{
    const cache=new PosterByteCache({...IMAGE_BYTE_CACHE_LIMITS,pending:1});
    let release!:()=>void;
    const wait=new Promise<void>(resolve=>{release=resolve;});
    const first=call(cache,url(),async()=>{await wait;return upstream(url());});
    const second=vi.fn(async()=>upstream(url('b')));
    expect(await call(cache,url('b'),second)).toBeUndefined();
    expect(second).not.toHaveBeenCalled();
    release();
    await first;
    expect(cache.snapshot().pending).toBe(0);
  });
});
