import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoPrefetcher } from './video-prefetcher';
import { parseM3u8Playlist } from './m3u8-parse';
import { loadCacheSettings, putCachedSegmentResilient } from './video-cache';

vi.mock('./m3u8-parse', () => ({ parseM3u8Playlist: vi.fn() }));
vi.mock('./video-cache', () => ({
  loadCacheSettings: vi.fn(),
  putCachedSegmentResilient: vi.fn(),
  buildSegmentCacheKey: (url: string) => url,
  enforceQuota: vi.fn(async () => 0),
  ensurePersistentStorage: vi.fn(async () => {}),
}));

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const options = (episodeKey: string) => ({
  m3u8Url: `https://example.test/${episodeKey}.m3u8`,
  currentTime: 0,
  episodeKey,
  concurrency: 1,
});

describe('prefetch lifecycle and stale write races', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

  it('does not let an old cache write publish status over the replacement run', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })));
    vi.mocked(parseM3u8Playlist).mockImplementation(async (url) => ({
      byterange: false,
      segments: [{ url: `${url}.ts`, duration: 10 }],
    }) as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    let finishOld!: (result: 'ok') => void;
    vi.mocked(putCachedSegmentResilient).mockImplementation(async (_key, _buffer, opts) =>
      opts.episodeKey === 'old' ? new Promise(resolve => { finishOld = resolve; }) : 'ok');
    const pf = new VideoPrefetcher();
    pf.ensure(options('old'));
    await vi.waitFor(() => expect(finishOld).toBeTypeOf('function'));
    pf.ensure(options('new'));
    await vi.waitFor(() => expect(pf.getStats().state).toBe('done'));
    const newState = pf.getStats();
    finishOld('ok');
    await tick();
    expect(pf.getStats()).toEqual(newState);
    pf.stop();
  });

  it('disables and aborts an active run, and ignores its delayed completion', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    vi.stubGlobal('navigator', {});
    let enabled = true;
    vi.mocked(loadCacheSettings).mockImplementation(() => ({ enabled, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 }));
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      byterange: false, segments: [{ url: 'https://example.test/segment1.ts', duration: 10 }],
    } as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })));
    let finish!: (result: 'ok') => void;
    vi.mocked(putCachedSegmentResilient).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pf = new VideoPrefetcher();
    pf.ensure(options('old'));
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    enabled = false;
    pf.ensure(options('old'));
    expect(pf.getStats().state).toBe('disabled');
    finish('ok');
    await tick();
    expect(pf.getStats().state).toBe('disabled');
    pf.stop();
  });
});
