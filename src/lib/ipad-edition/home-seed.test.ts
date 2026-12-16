import { describe,expect,it } from 'vitest';
import { validatedHomeSeed } from './home-seed';

const now=Date.parse('2026-12-16T00:00:00Z');
const data={source:'tmdb',stale:false,updatedAt:new Date(now).toISOString(),
  movies:[{id:'42',title:'电影',cover:'https://image.tmdb.org/t/p/w500/a.jpg',backdrop:'https://image.tmdb.org/t/p/w1280/b.jpg',token:'not public'}],
  series:[{id:'42',title:'剧集',cover:'https://image.tmdb.org/t/p/w500/c.jpg',isTv:true}]};
describe('public home server seed',()=>{
  it('preserves exact artwork and separate catalogue identity without unrelated fields',()=>{
    const seed=validatedHomeSeed(data,now)!;
    expect(seed.movies[0]).toMatchObject({id:'42',isTv:false,provider:'tmdb',cover:data.movies[0].cover,backdrop:data.movies[0].backdrop});
    expect(seed.series[0]).toMatchObject({id:'42',isTv:true,provider:'tmdb'});
    expect(seed.movies[0]).not.toHaveProperty('token');
  });
  it('refuses stale, conflicting, incomplete or nonofficial snapshots',()=>{
    expect(validatedHomeSeed({...data,stale:true},now)).toBeUndefined();
    expect(validatedHomeSeed(data,now+31*60_000)).toBeUndefined();
    expect(validatedHomeSeed({...data,movies:[{...data.movies[0],provider:'bangumi'}]},now)).toBeUndefined();
    expect(validatedHomeSeed({...data,movies:[{...data.movies[0],cover:'https://example.com/private.jpg'}]},now)).toBeUndefined();
  });
});
