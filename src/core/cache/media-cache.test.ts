import { describe, expect, it } from 'vitest';
import { MediaCache } from './media-cache';
describe('Media Core cache',()=>{
  const id = {mediaId:'tmdb:movie:1726',locale:'zh-CN'};
  it('isolates locale and expires on the boundary',()=>{
    let time=100;
    const cache=new MediaCache<string>(()=>time);
    cache.set(id,'钢铁侠',200);
    cache.set({...id,locale:'zh-TW'},'鋼鐵人',200);
    expect(cache.get(id)).toBe('钢铁侠');
    expect(cache.get({...id,locale:'zh-TW'})).toBe('鋼鐵人');
    time=300;
    expect(cache.get(id)).toBeUndefined();
  });
  it('is bounded and rejects URL-like identities',()=>{
    const cache=new MediaCache<number>();
    expect(()=>cache.set({mediaId:'https://stream.example/token',locale:'zh-CN'},1)).toThrow();
    for(let i=1;i<145;i++) cache.set({mediaId:'tmdb:movie:'+i,locale:'zh-CN'},i);
    expect(cache.size).toBeLessThanOrEqual(128);
  });
  it('does not treat a failed/non-positive TTL as a new entry',()=>{
    const cache=new MediaCache<number>();
    cache.set(id,1,0);
    expect(cache.get(id)).toBeUndefined();
  });
});
