import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchUpstream, setCache } from '@/lib/fetch-utils';
import { fetchTmdb, getTmdbPosterBase, isTmdbCountry } from './tmdb';

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: vi.fn(),
  getCache: vi.fn(() => undefined),
  setCache: vi.fn(),
}));

const mockedFetch = vi.mocked(fetchUpstream);

describe('TMDB server client', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('uses the Read Access Token as a Bearer credential', async () => {
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'test-read-token');
    mockedFetch.mockResolvedValue(new Response('{}', { status: 200 }));

    await fetchTmdb('/configuration/countries', { language: 'zh-CN' });

    expect(mockedFetch).toHaveBeenCalledWith(
      'https://api.themoviedb.org/3/configuration/countries?language=zh-CN',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer test-read-token',
          Accept: 'application/json',
        }),
      }),
    );
  });

  it('supports the legacy v3 API key without exposing it in headers', async () => {
    vi.stubEnv('TMDB_API_KEY', 'legacy-v3-key');
    mockedFetch.mockResolvedValue(new Response('{}', { status: 200 }));

    await fetchTmdb('/discover/movie', { with_origin_country: 'CN' });

    expect(mockedFetch).toHaveBeenCalledWith(
      'https://api.themoviedb.org/3/discover/movie?with_origin_country=CN&api_key=legacy-v3-key',
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    );
  });

  it('fails closed when no TMDB credential is configured', async () => {
    await expect(fetchTmdb('/configuration')).rejects.toThrow('TMDB_NOT_CONFIGURED');
    expect(mockedFetch).not.toHaveBeenCalled();
  });
});

describe('TMDB country validation', () => {
  it('accepts a valid ISO alpha-2 country record', () => {
    expect(isTmdbCountry({ iso_3166_1: 'CN', english_name: 'China', native_name: '中国' })).toBe(true);
  });

  it('rejects malformed or incomplete country records', () => {
    expect(isTmdbCountry({ iso_3166_1: 'CHN', english_name: 'China', native_name: '中国' })).toBe(false);
    expect(isTmdbCountry({ iso_3166_1: 'CN', english_name: 'China' })).toBe(false);
  });
});


describe('TMDB poster configuration request coalescing', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('shares concurrent configuration requests and retains official artwork sizes', async () => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'test-read-token');
    let release!: (response: Response) => void;
    mockedFetch.mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
    const first = getTmdbPosterBase();
    const second = getTmdbPosterBase();
    expect(mockedFetch).toHaveBeenCalledTimes(1);
    release(new Response(JSON.stringify({ images: { secure_base_url: 'https://image.tmdb.org/t/p/', poster_sizes: ['w500', 'original'] } })));
    expect(await Promise.all([first, second])).toEqual(Array(2).fill('https://image.tmdb.org/t/p/w500'));
    expect(setCache).toHaveBeenCalledTimes(1);
  });

  it('does not retain a failed configuration request or cache its fallback', async () => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'test-read-token');
    mockedFetch.mockRejectedValueOnce(new Error('temporary outage'));
    expect(await getTmdbPosterBase()).toBe('https://image.tmdb.org/t/p/w500');
    expect(setCache).not.toHaveBeenCalled();
    mockedFetch.mockResolvedValueOnce(new Response(JSON.stringify({ images: { secure_base_url: 'https://image.tmdb.org/t/p/', poster_sizes: ['w780'] } })));
    expect(await getTmdbPosterBase()).toBe('https://image.tmdb.org/t/p/w780');
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });
});
