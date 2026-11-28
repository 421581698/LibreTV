import { describe,expect,it } from 'vitest';
import { buildCoreContinueWatchingUrl, savedMediaIdentity } from './saved-media';
describe('State Core preserves existing user data identities',()=>{
  const saved={sourceKey:'cms',vodId:'movie_42',title:'示例',episodeIndex:3,playbackPosition:126};
  it('reuses collision-safe existing history and favorite IDs',()=>{
    expect(savedMediaIdentity(saved)).toEqual({mediaId:undefined,
      resourceId:JSON.stringify(['cms','movie_42']),favoriteId:JSON.stringify(['cms','movie_42'])});
  });
  it('does not infer catalogue IDs from a CMS resource or title',()=>{
    const uri=new URL(buildCoreContinueWatchingUrl(saved),'https://test.example');
    expect(uri.searchParams.get('mediaId')).toBeNull();
    expect(uri.searchParams.get('position')).toBe('126');
    expect(uri.searchParams.get('index')).toBe('3');
  });
  it('keeps a validated catalogue ID when it was previously recorded',()=>{
    const uri=new URL(buildCoreContinueWatchingUrl({...saved,mediaId:'tmdb:movie:1726'}),'https://test.example');
    expect(uri.searchParams.get('mediaId')).toBe('tmdb:movie:1726');
    expect(savedMediaIdentity({...saved,mediaId:'tmdb:movie:1726'}).mediaId).toBe('tmdb:movie:1726');
  });
  it('refuses untrusted media identity text in navigation',()=>{
    const uri=new URL(buildCoreContinueWatchingUrl({...saved,mediaId:'https://bad.example/token'}),'https://test.example');
    expect(uri.searchParams.get('mediaId')).toBeNull();
  });
});
