import { describe, expect, it, vi } from 'vitest';
import { NetlifyRegionalPosterStore, posterDigest, REGIONAL_POSTER_SLOTS } from './image-regional-cache';
import { PosterByteCache, IMAGE_BYTE_CACHE_LIMITS } from './image-byte-cache';
const url = (name='regional')=>'https://image.tmdb.org/t/p/w500/'+name+'.jpg';
const body = new TextEncoder().encode('original-bytes').buffer;
const headers = new Headers({'content-type':'image/jpeg','content-length':String(body.byteLength),'cache-control':'public, max-age=1800'});
function fixture(){
  const entries=new Map<string,Response>();
  const port={match:async(key:RequestInfo|URL)=>entries.get(String(key))?.clone(),put:async(key:RequestInfo|URL,value:Response)=>{entries.set(String(key),value.clone());}};
  let now=0;
  const make=()=>new NetlifyRegionalPosterStore(async()=>port,()=>now);
  return {entries,make,setTime:(value:number)=>{now=value;},now:()=>now};
}
describe('regional poster cache integration contract',()=>{
  it('reuses verified bytes after creating a new independent memory cache',async()=>{
    const f=fixture();
    const load=vi.fn(async()=>({res:new Response(body,{headers}),finalUrl:url()}));
    const run=(store:PosterByteCache)=>store.acquire({publicBrowse:true,request:new Request('https://example.test/api/media-proxy?url='+encodeURIComponent(url())),targetUrl:url(),load});
    const a=await run(new PosterByteCache(IMAGE_BYTE_CACHE_LIMITS,f.now,f.make()));
    expect(a&&'response' in a&&a.response.headers.get('x-libretv-image-origin-result')).toBe('origin');
    const b=await run(new PosterByteCache(IMAGE_BYTE_CACHE_LIMITS,f.now,f.make()));
    expect(b&&'response' in b&&b.response.headers.get('x-libretv-image-origin-result')).toBe('regional-hit');
    expect(b&&'response' in b&&await b.response.text()).toBe('original-bytes');
    expect(load).toHaveBeenCalledTimes(1);
    f.setTime(1800001);
    await run(new PosterByteCache(IMAGE_BYTE_CACHE_LIMITS,f.now,f.make()));
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('rejects corrupt bytes and bounds live storage slots without returning a different image',async()=>{
    const f=fixture(),store=f.make(),digest=await posterDigest(body);
    for(let i=0;i<REGIONAL_POSTER_SLOTS*2;i++)await store.write(url('slot'+i),body,digest,headers,1800000);
    expect(f.entries.size).toBeLessThanOrEqual(REGIONAL_POSTER_SLOTS);
    const found=await store.read(url('never-stored'));
    expect(found).toBeUndefined();
    await store.write(url(),body,digest,headers,1800000);
    for(const [key,value] of f.entries){
      if(value.headers.get('x-libretv-cache-key')?.includes('/regional.jpg'))f.entries.set(key,new Response(new Uint8Array(body.byteLength),{headers:value.headers}));
    }
    expect(await store.read(url())).toBeUndefined();
  });
  it('fails open to the existing origin path when the regional API is unavailable',async()=>{
    const store=new NetlifyRegionalPosterStore(async()=>{throw Error('unavailable');});
    expect(await store.read(url())).toBeUndefined();
    await expect(store.write(url(),body,await posterDigest(body),headers,Date.now()+60000)).resolves.toBeUndefined();
  });
});
