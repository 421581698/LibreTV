import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, posterMock, doubanMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  posterMock: vi.fn(),
  doubanMock: vi.fn(),
}));
vi.mock('@/lib/api-guard', () => ({ guardRequest: vi.fn(() => null) }));
vi.mock('@/lib/tmdb', () => ({
  fetchTmdbJson: fetchMock,
  getTmdbPosterBase: posterMock,
}));
vi.mock('@/lib/douban', () => ({
  fetchDoubanRecommend: doubanMock,
}));

async function loadRoute() {
  // Module cache and in-flight request state must reset per scenario.
  vi.resetModules();
  return import('./route');
}
function request() {
  return new Request('https://example.test/api/ipad-edition/trending');
}

describe('PR99 15-minute homepage trend feed', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    doubanMock.mockRejectedValue(new Error('douban unavailable'));
    posterMock.mockResolvedValue('https://image.tmdb.org/t/p/w500');
    fetchMock.mockImplementation(async (path) => ({
      results: [{
        id: path.includes('discover') ? 22 : 11,
        title: path.includes('discover') ? '国产热映' : '世界热映',
        poster_path: '/real-poster.jpg',
        vote_average: 8.6,
        vote_count: 500,
      }],
    } as never));
  });

  it('emits shared CDN cache headers in public browse mode', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    const { GET } = await loadRoute();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('public');
    expect(response.headers.get('cache-control')).toContain('s-maxage=1800');
    expect(response.headers.get('cache-control')).toContain('stale-while-revalidate=600');
  });

  it('keeps no-store when public browse mode is disabled', async () => {
    const { GET } = await loadRoute();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('merges worldwide daily trends and Chinese-origin popularity without changing posters', async () => {
    const { GET } = await loadRoute();
    const response = await GET(request());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledWith('/trending/movie/day', expect.anything());
    expect(fetchMock).toHaveBeenCalledWith('/trending/tv/day', expect.anything());
    expect(fetchMock).toHaveBeenCalledWith('/discover/movie', expect.objectContaining({
      with_origin_country: 'CN',
    }));
    expect(body.source).toBe('tmdb');
    expect(body.stale).toBe(false);
    expect(body.movies.map((item: { id: string }) => item.id)).toEqual(['22', '11']);
    expect(body.movies[0].cover).toBe('https://image.tmdb.org/t/p/w500/real-poster.jpg');
  });

  it('does not refetch within the 15-minute cache window', async () => {
    const { GET } = await loadRoute();
    await GET(request());
    await GET(request());
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('returns visibly stale last-known-good data after upstream failure', async () => {
    const { GET } = await loadRoute();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));
    const initial = await (await GET(request())).json();
    vi.advanceTimersByTime(15 * 60_000 + 1);
    fetchMock.mockRejectedValue(new Error('temporary outage'));
    const failed = await GET(request());
    const body = await failed.json();
    expect(failed.status).toBe(200);
    expect(body.stale).toBe(true);
    expect(body.updatedAt).toBe(initial.updatedAt);
    expect(body.movies).toEqual(initial.movies);
    vi.useRealTimers();
  });

  it('returns 502 instead of fabricated rankings on a cold-start outage', async () => {
    const { GET } = await loadRoute();
    fetchMock.mockRejectedValue(new Error('down'));
    const response = await GET(request());
    expect(response.status).toBe(502);
    expect((await response.json()).code).toBe('TRENDING_UNAVAILABLE');
  });

  it('falls back to real Douban popular movies and series when TMDB is not configured', async () => {
    const { GET } = await loadRoute();
    fetchMock.mockRejectedValue(new Error('TMDB_NOT_CONFIGURED'));
    doubanMock.mockImplementation(async (type: 'movie' | 'tv') => [{
      id: type === 'movie' ? '37854570' : '37069655',
      title: type === 'movie' ? '以他人之名' : '云初令',
      cover: 'https://img3.doubanio.com/p.jpg',
      provider: 'douban',
      isTv: type === 'tv',
    }]);
    const response = await GET(request());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.source).toBe('douban');
    expect(body.rankingSource).toBe('douban');
    expect(body.stale).toBe(false);
    expect(body.movies[0]).toMatchObject({ id: '37854570', provider: 'douban', cover: 'https://img3.doubanio.com/p.jpg' });
    expect(body.series[0]).toMatchObject({ id: '37069655', provider: 'douban' });
  });
});
