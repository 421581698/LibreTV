import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchUpstream } from '@/lib/fetch-utils';
import { fetchTmdbJson } from './tmdb';
import { nativeTmdbCircuit } from './upstream-circuit';

vi.mock('@/lib/fetch-utils', () => ({
  fetchUpstream: vi.fn(),
  getCache: vi.fn(() => undefined),
  setCache: vi.fn(),
}));

const mockedFetch = vi.mocked(fetchUpstream);

function ok(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'retry-after': '' } });
}

describe('TMDB JSON request coalescing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'test-read-token');
    nativeTmdbCircuit.recordSuccess();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('shares one cross-border request between concurrent identical reads', async () => {
    let release!: (response: Response) => void;
    mockedFetch.mockImplementation(() => new Promise<Response>((resolve) => { release = resolve; }));
    const first = fetchTmdbJson<{ results: number[] }>('/trending/movie/day', { language: 'zh-CN' });
    const second = fetchTmdbJson<{ results: number[] }>('/trending/movie/day', { language: 'zh-CN' });
    expect(mockedFetch).toHaveBeenCalledTimes(1);
    release(ok({ results: [1, 2, 3] }));
    expect(await Promise.all([first, second])).toEqual([{ results: [1, 2, 3] }, { results: [1, 2, 3] }]);
  });

  it('gives every caller an independent payload so one route cannot mutate another', async () => {
    mockedFetch.mockImplementation(() => Promise.resolve(ok({ poster_path: '/a.jpg' })));
    const first = await fetchTmdbJson<Record<string, string>>('/movie/550', { language: 'zh-CN' });
    const second = await fetchTmdbJson<Record<string, string>>('/movie/550', { language: 'zh-CN' });
    expect(second).toEqual({ poster_path: '/a.jpg' });
    expect(second).not.toBe(first);
  });

  it('does not retain a settled response, so sequential reads still reach the provider', async () => {
    mockedFetch.mockImplementation(() => Promise.resolve(ok({ page: 1 })));
    await fetchTmdbJson('/discover/movie', { page: '1' });
    await fetchTmdbJson('/discover/movie', { page: '1' });
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });

  it('keeps different queries separate', async () => {
    mockedFetch.mockImplementation(() => Promise.resolve(ok({ page: 1 })));
    await Promise.all([
      fetchTmdbJson('/discover/movie', { page: '1' }),
      fetchTmdbJson('/discover/movie', { page: '2' }),
    ]);
    expect(mockedFetch).toHaveBeenCalledTimes(2);
  });
});

describe('TMDB circuit integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_READ_ACCESS_TOKEN', 'test-read-token');
    nativeTmdbCircuit.recordSuccess();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('opens after three consecutive transport faults and then fails fast', async () => {
    mockedFetch.mockRejectedValue(new Error('ECONNRESET'));
    for (let i = 0; i < 3; i++) {
      await expect(fetchTmdbJson('/trending/tv/day', { language: 'zh-CN' })).rejects.toThrow();
    }
    expect(mockedFetch).toHaveBeenCalledTimes(3);
    await expect(fetchTmdbJson('/trending/tv/day', { language: 'zh-CN' })).rejects.toThrow('TMDB_HTTP_503');
    // No fourth cross-border attempt: the caller's stale/bridge path runs instead.
    expect(mockedFetch).toHaveBeenCalledTimes(3);
  });

  it('recovers after a successful probe once the cooldown has passed', async () => {
    mockedFetch.mockRejectedValue(new Error('ETIMEDOUT'));
    for (let i = 0; i < 3; i++) await fetchTmdbJson('/trending/movie/day', {}).catch(() => undefined);
    const realNow = Date.now();
    // The first cooldown is 30s; simulate its expiry without waiting.
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 31_000);
    mockedFetch.mockImplementation(() => Promise.resolve(ok({ results: [7] })));
    await expect(fetchTmdbJson('/trending/movie/day', {})).resolves.toEqual({ results: [7] });
    expect(nativeTmdbCircuit.phase()).toBe('closed');
    vi.restoreAllMocks();
  });

  it('does not open the circuit on a provider 404', async () => {
    mockedFetch.mockImplementation(() => Promise.resolve(new Response('{"status_message":"not found"}', { status: 404 })));
    for (let i = 0; i < 5; i++) await fetchTmdbJson('/movie/1', {}).catch(() => undefined);
    expect(nativeTmdbCircuit.phase()).toBe('closed');
  });
});
