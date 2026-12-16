import { describe, expect, it } from 'vitest';
import { combineRegionalTrending, rankTrendingCandidates, type TrendingCandidate } from './home-trending';

const item = (id: string, rating = '7.0', voteCount = 200): TrendingCandidate => ({
  id, title: '影片' + id, cover: 'https://image.tmdb.org/t/p/w500/' + id + '.jpg',
  rating, voteCount,
});

describe('iPad current-trending ordering', () => {
  it('does not silently relabel TMDB votes or replace poster URLs', () => {
    const global = [item('global-1'), item('global-2'), item('global-3')];
    const cn = [item('cn-1'), item('cn-2')];
    const result = combineRegionalTrending(global, cn);
    expect(result.map(x => x.id)).toEqual(['cn-1', 'cn-2', 'global-1', 'global-2', 'global-3']);
    expect(result[0].cover).toBe(cn[0].cover);
    expect(result[0].rating).toBe(cn[0].rating);
    expect(result.every(item => item.provider === 'tmdb')).toBe(true);
    expect(result[0]).not.toHaveProperty('voteCount');
  });

  it('deduplicates repeated TMDB identities across regional and worldwide charts', () => {
    const result = combineRegionalTrending([item('same'), item('world')], [item('same'), item('cn')]);
    expect(result.map(x => x.id)).toEqual(['same', 'cn', 'world']);
  });

  it('rejects empty metadata, keeps a working source when the other is empty', () => {
    expect(combineRegionalTrending([item('global')], [])).toHaveLength(1);
    expect(combineRegionalTrending([], [item('cn')])).toHaveLength(1);
    expect(combineRegionalTrending([{ ...item('bad'), cover: '' }], [])).toHaveLength(0);
  });

  it('ratings only influence close rankings, not the whole daily heat chart', () => {
    const sorted = rankTrendingCandidates([
      item('first', '6.0', 100),
      item('second', '9.5', 30000),
      item('third', '10.0', 50000),
      item('fourth', '8.0', 100),
    ]);
    expect(sorted[0].id).toBe('second');
    expect(sorted.at(-1)?.id).toBe('fourth');
  });

  it('limits output without filling it with invented items', () => {
    expect(combineRegionalTrending([item('world')], [item('cn')], 1).map(x => x.id)).toEqual(['cn']);
  });
});
