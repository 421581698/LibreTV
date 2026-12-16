import { describe,expect,it } from 'vitest';
import { buildCoreContinueWatchingUrl, buildCoreFavoriteDetailUrl, savedMediaIdentity } from './saved-media';
import { catalogueIdFromFavorite, verifiedCatalogueId } from './catalogue-id';
describe('State Core preserves existing user data identities',()=>{
  it('validates catalogue hints independently from resource IDs',()=>{
    expect(verifiedCatalogueId('tmdb:tv:1726')).toBe('tmdb:tv:1726');
    expect(verifiedCatalogueId('tmdb:tv:0000')).toBeUndefined();
    expect(verifiedCatalogueId('https://foo.example/key')).toBeUndefined();
    expect(catalogueIdFromFavorite('cms','1726')).toBeUndefined();
    expect(catalogueIdFromFavorite('tmdb:movie','1726')).toBe('tmdb:movie:1726');
    expect(catalogueIdFromFavorite('bangumi','42')).toBe('bangumi:42');
  });
  it('routes catalogue favorites back to their original detail providers',()=>{
    const savedFavorite={sourceKey:'tmdb:movie',vodId:'1726',title:'钢铁侠',sourceName:'TMDB'};
    const movie=new URL(buildCoreFavoriteDetailUrl(savedFavorite),'https://example.test');
    expect(movie.searchParams.get('tmdbId')).toBe('1726');
    expect(movie.searchParams.get('title')).toBe('钢铁侠');
    expect(movie.searchParams.has('source')).toBe(false);
    const anime=new URL(buildCoreFavoriteDetailUrl({...savedFavorite,sourceKey:'bangumi',vodId:'42'}),'https://example.test');
    expect(anime.searchParams.get('bangumiId')).toBe('42');
    const cms=new URL(buildCoreFavoriteDetailUrl({...savedFavorite,sourceKey:'cms',vodId:'1726'}),'https://example.test');
    expect(cms.searchParams.get('id')).toBe('1726');
    expect(cms.searchParams.has('tmdbId')).toBe(false);
    const tv=new URL(buildCoreFavoriteDetailUrl({...savedFavorite,sourceKey:'tmdb:tv'}),'https://example.test');
    expect(tv.searchParams.get('tmdbType')).toBe('tv');
    expect(tv.searchParams.get('tmdbId')).toBe('1726');
    const overlappingAnime=new URL(buildCoreFavoriteDetailUrl({...savedFavorite,sourceKey:'bangumi'}),'https://example.test');
    expect(overlappingAnime.searchParams.get('bangumiId')).toBe('1726');
    expect(overlappingAnime.searchParams.has('tmdbId')).toBe(false);
  });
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
  it('preserves verified catalogue aliases across history and resume navigation', () => {
    const uri = new URL(buildCoreContinueWatchingUrl({
      ...saved, title: '沙丘', identityTitles: ['沙丘', 'Dune', 'デューン 砂の惑星'],
      year: '2021', typeName: '电影',
    }), 'https://test.example');
    expect(uri.searchParams.get('identityPrimaryTitle')).toBe('沙丘');
    expect(uri.searchParams.get('identityOriginalTitle')).toBe('Dune');
    expect(uri.searchParams.getAll('identityAlias')).toContain('デューン 砂の惑星');
    expect(uri.searchParams.get('index')).toBe('3');
    expect(uri.searchParams.get('position')).toBe('126');
  });

  it('refuses untrusted media identity text in navigation',()=>{
    const uri=new URL(buildCoreContinueWatchingUrl({...saved,mediaId:'https://bad.example/token'}),'https://test.example');
    expect(uri.searchParams.get('mediaId')).toBeNull();
  });
});
