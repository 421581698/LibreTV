import { describe, expect, it } from 'vitest';
import {
  parseLicensedRankings, rankWithLicensedSignals,
} from './licensed-douban-rankings';
import type { DoubanItem } from '@/lib/types';

const NOW = Date.parse('2026-12-03T12:00:00Z');

describe('licensed-only Douban ranking ingestion', () => {
  const current = {
    updatedAt: '2026-12-03T11:55:00Z',
    movies: [{ tmdbId: '123', rank: 1, rating: 9.1, votes: 40000 }],
    series: [{ tmdbId: '456', rank: 2, rating: 8.9, votes: 12000 }],
  };

  it('accepts a recently refreshed feed with exact mapped TMDB identities', () => {
    expect(parseLicensedRankings(current, NOW)).toEqual(current);
  });

  it('refuses expired, future-dated and structurally invalid feeds', () => {
    expect(parseLicensedRankings({ ...current, updatedAt: '2026-12-01T11:00:00Z' }, NOW)).toBeNull();
    expect(parseLicensedRankings({ ...current, updatedAt: '2026-12-04T11:00:00Z' }, NOW)).toBeNull();
    expect(parseLicensedRankings({ ...current, movies: [{ tmdbId: '123', rank: 0 }] }, NOW)).toBeNull();
    expect(parseLicensedRankings({ ...current, movies: [{ tmdbId: '123', rank: 1, rating: 11 }] }, NOW)).toBeNull();
    expect(parseLicensedRankings({ ...current, movies: [{ tmdbId: '123', rank: 1 }, { tmdbId: '123', rank: 2 }] }, NOW)).toBeNull();
    expect(parseLicensedRankings({ ...current, movies: [{ tmdbId: 'unknown', rank: 1 }] }, NOW)).toBeNull();
  });

  it('only changes ranking, never existing TMDB covers or shown scores', () => {
    const items: DoubanItem[] = [
      { id: '11', title: 'Global', cover: 'https://image.tmdb.org/t/p/w500/world.jpg', rating: '7.4' },
      { id: '123', title: 'China', cover: 'https://image.tmdb.org/t/p/w500/cn.jpg', rating: '8.2' },
    ];
    const ranked = rankWithLicensedSignals(items, current.movies);
    expect(ranked.map((item) => item.id)).toEqual(['123', '11']);
    expect(ranked.find((item) => item.id === '123')).toBe(items[1]);
    expect(ranked[0].rating).toBe('8.2');
    expect(ranked[0].cover).toBe('https://image.tmdb.org/t/p/w500/cn.jpg');
  });
});
