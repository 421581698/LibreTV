import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }));

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: fetchMock,
}));

import { bridgeTmdbResponse, getTmdbBridgeBase } from './tmdb-bridge';

const cacheHeaders = {
  'Cache-Control': 'public, max-age=900, s-maxage=3600, stale-while-revalidate=3600',
  'Netlify-Vary': 'query',
};

describe('tmdb-bridge', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', '');
    vi.stubEnv('TMDB_API_KEY', '');
    vi.stubEnv('METADATA_API_KEY', '');
    vi.stubEnv('TMDB_BRIDGE_BASE', '');
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'false');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stays disabled outside public-browse preview so tests and production never call the Worker accidentally', async () => {
    expect(getTmdbBridgeBase()).toBeNull();
    const result = await bridgeTmdbResponse(new Request('https://example.test/api/tmdb/discover?type=movie'), {
      path: '/api/tmdb/discover',
      cacheHeaders,
    });
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards the same TMDB route and query to the original Preview Worker in public-browse preview', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      items: [{ id: '1881355', title: 'Orig TMDB', cover: 'https://image.tmdb.org/t/p/w500/x.jpg' }],
      page: 1,
      totalPages: 5,
      country: 'CN',
      mediaType: 'movie',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const result = await bridgeTmdbResponse(
      new Request('https://preview.test/api/tmdb/discover?type=movie&tag=%E7%83%AD%E9%97%A8&page=1&region=CN'),
      { path: '/api/tmdb/discover', cacheHeaders },
    );

    expect(result).not.toBeNull();
    expect(result?.status).toBe(200);
    expect(result?.headers.get('cache-control')).toContain('s-maxage=3600');
    expect(result?.headers.get('netlify-vary')).toBe('query');
    expect(await result?.json()).toMatchObject({ items: [{ id: '1881355' }] });
    const target = new URL(fetchMock.mock.calls[0][0] as string);
    expect(target.origin).toBe('https://libretv-ipad-edition-preview.bggdbh.workers.dev');
    expect(target.pathname).toBe('/api/tmdb/discover');
    expect(target.searchParams.get('type')).toBe('movie');
    expect(target.searchParams.get('region')).toBe('CN');
    expect(target.searchParams.get('__bridge')).toBeTruthy();
  });

  it('bypasses the bridge as soon as a native TMDB credential exists on Netlify', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'native-token');
    const result = await bridgeTmdbResponse(new Request('https://preview.test/api/tmdb/discover'), {
      path: '/api/tmdb/discover',
      cacheHeaders,
    });
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shares only identical concurrent public requests and returns independent response bodies', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    let finish!: (value: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; }));
    const options = { path: '/api/tmdb/discover', cacheHeaders };
    const makeRequest = () => new Request('https://preview.test/api/tmdb/discover?type=movie&page=1');
    const first = bridgeTmdbResponse(makeRequest(), options);
    const second = bridgeTmdbResponse(makeRequest(), options);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    finish(new Response('{"items":[]}', { status: 200 }));
    const [a, b] = await Promise.all([first, second]);
    expect(await a?.json()).toEqual({ items: [] });
    expect(await b?.json()).toEqual({ items: [] });
    fetchMock.mockResolvedValueOnce(new Response('{"items":[1]}', { status: 200 }));
    const next = await bridgeTmdbResponse(makeRequest(), options);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await next?.json()).toEqual({ items: [1] });
  });

  it('keeps distinct queries independent and releases failed in-flight requests', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    fetchMock.mockResolvedValueOnce(new Response('{"items":[2]}', { status: 200 }));
    const options = { path: '/api/tmdb/discover', cacheHeaders };
    const makeRequest = (page: number) => new Request('https://preview.test/api/tmdb/discover?type=movie&page=' + page);
    const [failed, other] = await Promise.all([
      bridgeTmdbResponse(makeRequest(1), options),
      bridgeTmdbResponse(makeRequest(2), options),
    ]);
    expect(failed).toBeNull();
    expect(await other?.json()).toEqual({ items: [2] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockResolvedValueOnce(new Response('{"items":[1]}', { status: 200 }));
    const retry = await bridgeTmdbResponse(makeRequest(1), options);
    expect(await retry?.json()).toEqual({ items: [1] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not cache Worker error responses', async () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'TMDB 中没有找到这部影片' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    }));
    const result = await bridgeTmdbResponse(new Request('https://preview.test/api/tmdb/details?type=movie&id=1'), {
      path: '/api/tmdb/details',
      cacheHeaders,
    });
    expect(result?.status).toBe(404);
    expect(result?.headers.get('cache-control')).toBe('no-store');
  });
  it('preserves non-JSON upstream rate limits and suppresses follow-up requests during Retry-After',async()=>{
    vi.useFakeTimers();
    try{
      vi.stubEnv('PUBLIC_BROWSE_MODE','true');
      fetchMock.mockResolvedValueOnce(new Response('<html>Too many requests</html>',{status:429,headers:{'Retry-After':'120'}}));
      const opts={path:'/api/tmdb/details',cacheHeaders};
      const req=(id:number)=>new Request('https://preview.test/api/tmdb/details?type=tv&id='+id);
      const first=await bridgeTmdbResponse(req(1),opts);
      expect(first?.status).toBe(429);
      expect(first?.headers.get('retry-after')).toBe('120');
      expect(first?.headers.get('cache-control')).toBe('no-store');
      const second=await bridgeTmdbResponse(req(2),opts);
      expect(second?.status).toBe(429);
      expect(second?.headers.get('x-libretv-metadata-backpressure')).toBe('bridge');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(120001);
      fetchMock.mockResolvedValueOnce(new Response('{"id":2}',{status:200}));
      expect((await bridgeTmdbResponse(req(2),opts))?.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }finally{vi.useRealTimers();}
  });


});
