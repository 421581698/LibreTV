import { describe, expect, it } from 'vitest';
import { preferOriginalCinemaImage, selectCinemaTitleLogo } from './cinema-artwork-policy';

describe('Cinema artwork policy', () => {
  it('rejects superwide logo canvases and uses another usable language', () => {
    expect(selectCinemaTitleLogo([
      { file_path: '/too-wide.png', width: 1200, height: 72, iso_639_1: 'zh' },
      { file_path: '/english.png', width: 540, height: 210, iso_639_1: 'en' },
    ])).toBe('/english.png');
  });
  it('prioritizes explicitly simplified Chinese artwork over English and accepts generic Chinese artwork', () => {
    expect(selectCinemaTitleLogo([
      { file_path: '/english.png', width: 540, height: 210, iso_639_1: 'en' },
      { file_path: '/zh.png', width: 490, height: 150, iso_639_1: 'zh-Hans' },
    ])).toBe('/zh.png');
    expect(selectCinemaTitleLogo([{ file_path: '/ambiguous.png', width: 490, height: 150, iso_639_1: 'zh' }])).toBe('/ambiguous.png');
    expect(selectCinemaTitleLogo([{ file_path: '/bad.jpg', width: 500, height: 200 }])).toBeUndefined();
    expect(selectCinemaTitleLogo([{ file_path: '/bad.png', width: 200, height: 0 }])).toBeUndefined();
  });
  it('preserves original bytes first for opt-in iPad proxy media only', () => {
    const original = 'https://image.tmdb.org/t/p/original/sample.jpg';
    const proxy = '/api/media-proxy?url=sample';
    expect(preferOriginalCinemaImage([proxy, original], original, 'proxy', true)).toEqual([original, proxy]);
    expect(preferOriginalCinemaImage([proxy], original, 'proxy', false)).toEqual([proxy]);
    expect(preferOriginalCinemaImage([proxy], original, 'custom', true)).toEqual([proxy]);
    expect(preferOriginalCinemaImage([proxy], 'http://example.org/x', 'proxy', true)).toEqual([proxy]);
  });
  it('keeps the original fallback image ahead of transcoding proxy URLs', () => {
    const original = 'https://image.tmdb.org/t/p/original/fallback.jpg';
    const proxy = '/api/media-proxy?url=fallback';
    expect(preferOriginalCinemaImage([proxy], original, 'proxy', true)).toEqual([original, proxy]);
    expect(preferOriginalCinemaImage([proxy], original, 'proxy', false)).toEqual([proxy]);
  });
});


describe('identity-matched CMS cinema artwork', () => {
  it('chooses a film-specific Chinese title logo when its verified TMDB record has one', () => {
    const logos = [
      { file_path: '/english-film.png', iso_639_1: 'en', width: 1200, height: 400 },
      { file_path: '/chinese-film.png', iso_639_1: 'zh', width: 1200, height: 400 },
    ];
    expect(selectCinemaTitleLogo(logos, 'en')).toBe('/chinese-film.png');
  });

  it('does not fabricate a logo for films with no supplied transparent artwork', () => {
    expect(selectCinemaTitleLogo([], 'en')).toBeUndefined();
    expect(selectCinemaTitleLogo([{ file_path: '/poster.jpg', iso_639_1: 'zh', width: 1200, height: 400 }], 'en')).toBeUndefined();
  });
});
