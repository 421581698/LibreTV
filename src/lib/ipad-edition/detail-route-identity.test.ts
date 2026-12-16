import { describe, expect, it } from 'vitest';
import { buildPosterDetailParams,parseDetailIdentity } from './detail-route-identity';

const item={id:'42',title:'同名作品',cover:'https://image.tmdb.org/t/p/w500/x.jpg'};
describe('explicit catalogue identity',()=>{
  it('preserves distinct movie, TV and anime identities even with the same title and numeric ID',()=>{
    const movie=buildPosterDetailParams(item,{provider:'tmdb',type:'movie'})!;
    const tv=buildPosterDetailParams(item,{provider:'tmdb',type:'tv'})!;
    const anime=buildPosterDetailParams(item,{provider:'bangumi'})!;
    expect(parseDetailIdentity(movie)).toEqual({kind:'tmdb',id:'42',type:'movie'});
    expect(parseDetailIdentity(tv)).toEqual({kind:'tmdb',id:'42',type:'tv'});
    expect(parseDetailIdentity(anime)).toEqual({kind:'bangumi',id:'42'});
    expect(movie.get('pic')).toBe(item.cover);
  });
  it('uses trusted catalogue context for legacy cache but rejects unknown source and type conflicts',()=>{
    expect(buildPosterDetailParams(item)).toBeNull();
    expect(buildPosterDetailParams({...item,provider:'tmdb'})).toBeNull();
    expect(buildPosterDetailParams({...item,provider:'tmdb',isTv:true})?.get('tmdbType')).toBe('tv');
    expect(buildPosterDetailParams({...item,provider:'bangumi'},{provider:'tmdb',type:'movie'})).toBeNull();
    expect(buildPosterDetailParams({...item,isTv:false},{provider:'tmdb',type:'tv'})).toBeNull();
    expect(buildPosterDetailParams({...item,id:'0'},{provider:'bangumi'})).toBeNull();
  });
  it('never guesses a provider or falls back from ambiguous explicit route parameters',()=>{
    for(const query of ['tmdbId=42&bangumiId=42&tmdbType=movie','tmdbId=42','tmdbId=42&tmdbType=anime','bangumiId=42&bangumiId=43','tmdbId=42&tmdbType=tv&source=cms&id=42','tmdbType=tv','bangumiId=0']){
      expect(parseDetailIdentity(new URLSearchParams(query))).toEqual({kind:'invalid'});
    }
    expect(parseDetailIdentity(new URLSearchParams('source=cms&id=42'))).toEqual({kind:'cms'});
  });
});
