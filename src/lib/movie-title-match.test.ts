import { describe, expect, it } from 'vitest';
import { findMovieMatch, getMovieSearchTerms, matchesMovieTitle, normalizeMovieTitle } from './movie-title-match';
import type { SearchResultItem } from './types';

const item = (name: string): SearchResultItem => ({
  sourceKey: 'test', sourceName: '测试源', vodId: '1', name,
});

describe('catalogue-driven multilingual movie title matching', () => {
  it('uses same-work original and translated names supplied at runtime', () => {
    const aliases = ['Dune', '沙丘', 'デューン 砂の惑星'];
    expect(findMovieMatch('沙丘', [item('Dune')], aliases)?.name).toBe('Dune');
    expect(findMovieMatch('沙丘', [item('デューン 砂の惑星')], aliases)?.name).toBe('デューン 砂の惑星');
    expect(findMovieMatch('沙丘', [item('Dune: Part Two')], aliases)).toBeUndefined();
  });
  it('never invents the English title from a Chinese one', () => {
    expect(matchesMovieTitle('沙丘', 'Dune')).toBe(false);
    expect(matchesMovieTitle('沙丘', 'Dune', ['Dune'])).toBe(true);
  });
  it('matches Unicode width, punctuation and a separate release year', () => {
    expect(matchesMovieTitle('天空之城', '天空之城（1986）')).toBe(true);
    expect(matchesMovieTitle('Amélie', 'Ａｍéｌｉｅ')).toBe(true);
  });
  it('keeps internal numeric titles and distinct installments separate', () => {
    expect(normalizeMovieTitle('Blade Runner 2049')).not.toBe(normalizeMovieTitle('Blade Runner'));
    expect(matchesMovieTitle('Blade Runner 2049', 'Blade Runner')).toBe(false);
    expect(matchesMovieTitle('Dune', 'Dune: Part Two')).toBe(false);
  });
  it('deduplicates runtime aliases and bounds the search fan-out', () => {
    expect(getMovieSearchTerms('Dune', ['Ｄｕｎｅ', '沙丘', '沙丘'])).toEqual(['Dune', '沙丘']);
    expect(getMovieSearchTerms('Dune', Array.from({ length: 30 }, (_, i) => 'alias-' + i)).length).toBeLessThanOrEqual(12);
  });
  it('retains an older Spider-Man case solely as a metadata-fed regression', () => {
    const aliases = ['蜘蛛侠：英雄远征', 'Spider-Man: Far From Home', '蜘蛛人：離家日'];
    expect(findMovieMatch('蜘蛛侠：英雄远征', [item('Spider-Man: Far From Home')], aliases)).toBeDefined();
    expect(findMovieMatch('蜘蛛侠：英雄远征', [item('蜘蛛侠：英雄归来')], aliases)).toBeUndefined();
  });
});
