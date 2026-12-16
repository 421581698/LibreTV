import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock, posterMock } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  posterMock: vi.fn(),
}));
vi.mock('@/lib/api-guard', () => ({ guardRequest: vi.fn(() => null) }));
vi.mock('@/lib/tmdb', () => ({
  fetchTmdbJson: fetchMock,
  getTmdbPosterBase: posterMock,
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
    expect(response.headers.get('netlify-cdn-cache-control')).toBe('public, durable, s-maxage=900, stale-while-revalidate=60');
    expect(response.headers.get('netlify-vary')).toBe('query');
  });

  it('keeps no-store when public browse mode is disabled', async () => {
    const { GET } = await loadRoute();
    const response = await GET(request());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('netlify-cdn-cache-control')).toBe('no-store');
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

  it('starts poster configuration while the ranking requests are still pending', async () => {
    const { GET } = await loadRoute();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    fetchMock.mockImplementation(async () => {
      await gate;
      return { results: [{ id: 11, title: '真实影片', poster_path: '/poster.jpg' }] };
    });
    const response = GET(request());
    try {
      expect(fetchMock).toHaveBeenCalledTimes(4);
      expect(posterMock).toHaveBeenCalledTimes(1);
    } finally {
      release();
      await response;
    }
    expect((await response).status).toBe(200);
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
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    const initial = await (await GET(request())).json();
    vi.advanceTimersByTime(15 * 60_000 + 1);
    fetchMock.mockRejectedValue(new Error('temporary outage'));
    const failed = await GET(request());
    const body = await failed.json();
    expect(failed.status).toBe(200);
    expect(body.stale).toBe(true);
    expect(failed.headers.get('netlify-cdn-cache-control')).toBe('no-store');
    expect(body.updatedAt).toBe(initial.updatedAt);
    expect(body.movies).toEqual(initial.movies);
    vi.useRealTimers();
  });

  it('returns 502 instead of fabricated rankings on a cold-start outage', async () => {
    const { GET } = await loadRoute();
    fetchMock.mockRejectedValue(new Error('down'));
    const response = await GET(request());
    expect(response.status).toBe(502);
    expect(response.headers.get('netlify-cdn-cache-control')).toBe('no-store');
    expect((await response.json()).code).toBe('TRENDING_UNAVAILABLE');
  });

});
