import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/client-api';
import { probeCinemaMediaPoints } from '@/core/cinema/route/media-probe-series';
import { findRankedIpadResources } from './coordinator';

vi.mock('@/core/cinema/route/media-probe-series', () => ({
  probeCinemaMediaPoints: vi.fn(),
}));

const sources = [
  { key: 'high', name: 'High', url: 'https://high.example/api.php' },
  { key: 'smooth', name: 'Smooth', url: 'https://smooth.example/api.php' },
  { key: 'empty', name: 'Empty', url: 'https://empty.example/api.php' },
];
const title = 'Verified Identity Film';
const expected = { titles: [title], year: '2026', type: 'movie' as const };
const high = { sourceKey: 'high', sourceName: 'High', vodId: 'h1', name: title, year: '2026' };
const smooth = { sourceKey: 'smooth', sourceName: 'Smooth', vodId: 's1', name: title, year: '2026' };
const evidence = { qualityMap: {}, sourceHealth: {}, resourceHealth: {} };

beforeEach(() => {
  vi.mocked(probeCinemaMediaPoints).mockImplementation(async ({ url }) => ({
    status: 'sampled', mediaKind: 'hls', sampleCount: 3, decoded: false,
    declaredHeight: url.includes('/h1/') ? 2160 : 1080,
    declaredBitrateKbps: url.includes('/h1/') ? 10000 : 4000,
    sampledKbpsMin: url.includes('/h1/') ? 2000 : 8500,
  }));
  vi.spyOn(api, 'search').mockImplementation(async (_term, enabled, _filter, options) => {
    const list = [high, smooth];
    for (const source of enabled)
      options?.onSource?.({ sourceKey: source.key, ok: true,
        list: list.filter(item => item.sourceKey === source.key) });
    return { list, failures: [] } as never;
  });
  vi.spyOn(api, 'detail').mockImplementation(async (id) => ({
    videoInfo: { title, year: '2026', typeName: '电影' },
    episodes: ['https://video.example/' + id + '/movie.m3u8'],
  } as never));
  vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
    results: urls.map(url => ({ url, ok: true, status: 206, level: 'segment' as const })),
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('poster detail bounded full-source selection', () => {
  it('examines both providers, rejects unsustainable declared 4K and selects sustainable 1080P', async () => {
    const result = await findRankedIpadResources({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      routeEvidence: evidence,
    });
    expect(result.searchComplete).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.primary?.source.key).toBe('smooth');
    expect(result.standby?.source.key).toBe('high');
    expect(result.ranked).toHaveLength(2);
    expect(api.detail).toHaveBeenCalledTimes(2);
    expect(api.liveProbe).toHaveBeenCalledTimes(2);
    expect(probeCinemaMediaPoints).toHaveBeenCalledTimes(2);
    expect(result.sources).toEqual([
      { sourceKey: 'high', state: 'verified', searched: true, candidates: 1, inspected: 1 },
      { sourceKey: 'smooth', state: 'verified', searched: true, candidates: 1, inspected: 1 },
      { sourceKey: 'empty', state: 'no-match', searched: true, candidates: 0, inspected: 0 },
    ]);
  });

  it('reports definitive failure without promoting a broken high-resolution stream', async () => {
    vi.spyOn(api, 'liveProbe').mockImplementation(async urls => ({
      results: [{ url: urls[0], ok: !urls[0].includes('/h1/'),
        status: urls[0].includes('/h1/') ? 404 : 206, level: 'segment' as const }],
    }));
    const result = await findRankedIpadResources({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result.primary?.source.key).toBe('smooth');
    expect(result.standby).toBeUndefined();
    expect(result.sources.find(s => s.sourceKey === 'high')?.state).toBe('unverified');
  });

  it('does not select a conflicting-title or year standby for automatic recovery', async () => {
    vi.spyOn(api, 'detail').mockImplementation(async id => ({
      videoInfo: { title, year: id === 'h1' ? '2025' : '2026', typeName: '电影' },
      episodes: ['https://video.example/' + id + '/movie.m3u8'],
    } as never));
    const result = await findRankedIpadResources({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      routeEvidence: evidence,
    });
    expect(result.primary?.source.key).toBe('smooth');
    expect(result.standby).toBeUndefined();
  });

  it('aborts before touching the network when the detail route was abandoned', async () => {
    const abort = new AbortController(); abort.abort();
    const result = await findRankedIpadResources({
      expected, sources, yellowFilter: false, signal: abort.signal,
    });
    expect(result.primary).toBeUndefined();
    expect(api.search).not.toHaveBeenCalled();
  });
});
