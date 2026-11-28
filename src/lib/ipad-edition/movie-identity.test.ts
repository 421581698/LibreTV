import { describe, expect, it } from 'vitest';
import { assessIpadMovieIdentity, ipadIdentityKey, matchesIpadMovieIdentity } from './movie-identity';

describe('catalogue-driven iPad identity for all media types', () => {
  const dune = { titles: ['沙丘', 'Dune'], year: '2021', type: 'movie' as const };
  const show = { titles: ['葬送的芙莉莲', 'Frieren: Beyond Journey’s End'], year: '2023', type: 'tv' as const };
  it('accepts the alternate English catalogue title', () => {
    expect(matchesIpadMovieIdentity(dune, { title:'Dune', years:['2021'], typeNames:['科幻电影'] })).toBe(true);
  });
  it('matches canonical title with optional metadata absent', () =>
    expect(matchesIpadMovieIdentity(dune, { title:'沙丘' })).toBe(true));
  it('rejects a different sequel despite common words', () =>
    expect(assessIpadMovieIdentity(dune, { title:'Dune: Part Two', years:['2024'] }).status).toBe('rejected'));
  it('does not allow a misleading year to override an incompatible original title', () =>
    expect(assessIpadMovieIdentity(dune, {
      title:'沙丘', originalTitle:'Dune: Part Two', years:['2021'],
    }).status).toBe('uncertain'));
  it('treats missing or untrusted alternate metadata as unknown, never invents aliases', () =>
    expect(matchesIpadMovieIdentity({titles:['沙丘']}, {title:'Dune'})).toBe(false));
  it('flags wrong detail year, but prefers a confirmed detail year over stale search year', () => {
    expect(assessIpadMovieIdentity(dune, {title:'Dune', years:['2024','2021']}).status).toBe('uncertain');
    expect(assessIpadMovieIdentity(dune, {title:'Dune', years:['2021','2024']}).status).toBe('verified');
  });
  it('detects TV/movie category conflicts without blocking valid shows', () => {
    expect(matchesIpadMovieIdentity(show, {title:show.titles[0],years:['2023'],typeNames:['动漫剧集']})).toBe(true);
    expect(matchesIpadMovieIdentity(show, {title:show.titles[0],typeNames:['电影']})).toBe(false);
    expect(matchesIpadMovieIdentity(dune, {title:'Dune',typeNames:['短剧']})).toBe(false);
  });
  it('accepts literal same-work localized aliases for anime', () =>
    expect(matchesIpadMovieIdentity(show, {title:'Frieren: Beyond Journey’s End',years:['2023']})).toBe(true));
  it('does not confuse films by stripping a number embedded in their names', () =>
    expect(matchesIpadMovieIdentity({titles:['Blade Runner 2049']}, {title:'Blade Runner'})).toBe(false));
  it('canonicalizes same-work identity keys independent of alias order', () => {
    expect(ipadIdentityKey(dune)).toBe(ipadIdentityKey({...dune,titles:['Dune','沙丘']}));
    expect(ipadIdentityKey(dune)).not.toBe(ipadIdentityKey({...dune,year:'2024'}));
  });
  it('retains old Spider-Man examples only as test fixtures', () => {
    const far={titles:['蜘蛛侠：英雄远征','Spider-Man: Far From Home'],year:'2019',type:'movie' as const};
    expect(matchesIpadMovieIdentity(far,{title:'Spider-Man: Far From Home',years:['2019']})).toBe(true);
    expect(matchesIpadMovieIdentity(far,{title:'Spider-Man: Brand New Day',years:['2026']})).toBe(false);
    expect(assessIpadMovieIdentity(far,{title:'蜘蛛侠：英雄远征',originalTitle:'Spider-Man: Brand New Day',years:['2019']}).status).toBe('uncertain');
  });
});

 it('prefers detail category over stale search category', () => {
  expect(matchesIpadMovieIdentity({titles:['Example'],type:'movie'}, {title:'Example',typeNames:['电影','电视剧']})).toBe(true);
 });
