import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoPrefetcher } from './video-prefetcher';
import { getCinemaStreamingScheduler } from '@/core/playback/streaming-scheduler';
import { parseM3u8Playlist } from './m3u8-parse';
import { hasCachedSegment, loadCacheSettings, putCachedSegmentResilient } from './video-cache';

vi.mock('./m3u8-parse', () => ({ parseM3u8Playlist: vi.fn() }));
vi.mock('./video-cache', () => ({
  loadCacheSettings: vi.fn(),
  hasCachedSegment: vi.fn(async () => false),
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

  it('does not re-download a fragment already present in the exact-URL cache', async () => {
    vi.stubGlobal('window', { location: { pathname: '/ipad-edition/watch' } });
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.mocked(hasCachedSegment).mockResolvedValue(true);
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      byterange: false, segments: [{ url: 'https://video.example/known.ts', duration: 120 }],
    } as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    const pf = new VideoPrefetcher();
    pf.ensure({ ...options('already-cached'), currentTime: 0 });
    await vi.waitFor(() => expect(pf.getStats().state).toBe('done'));
    expect(pf.getStats().cached).toBe(1);
    expect(hasCachedSegment).toHaveBeenCalledWith('https://video.example/known.ts');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(putCachedSegmentResilient).not.toHaveBeenCalled();
    pf.stop();
  });

  it('cancels a pending playlist request when source selection changes', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    vi.stubGlobal('navigator', {});
    vi.mocked(hasCachedSegment).mockResolvedValue(false);
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    let staleSignal: AbortSignal | undefined;
    vi.mocked(parseM3u8Playlist).mockImplementation(async (url, _depth, _height, opts) => {
      if (url.includes('old')) {
        staleSignal = opts?.signal;
        return new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
        });
      }
      return { byterange: false, segments: [{ url: 'https://video.example/fresh.ts', duration: 10 }] } as Awaited<ReturnType<typeof parseM3u8Playlist>>;
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 })));
    vi.mocked(putCachedSegmentResilient).mockResolvedValue('ok');
    const pf = new VideoPrefetcher();
    pf.ensure(options('old'));
    expect(staleSignal?.aborted).toBe(false);
    pf.ensure(options('new'));
    expect(staleSignal?.aborted).toBe(true);
    await vi.waitFor(() => expect(pf.getStats().state).toBe('done'));
    expect(pf.getStats().cached).toBe(1);
    pf.stop();
  });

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
  it('cancels a throttled worker immediately on stop without leaving a resume listener', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    vi.stubGlobal('navigator', {});
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      byterange: false, segments: [{ url: 'https://video.example/paused.ts', duration: 10 }],
    } as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const pf = new VideoPrefetcher();
    pf.setThrottled(true);
    pf.ensure(options('throttled'));
    await vi.waitFor(() => expect(pf.getStats().state).toBe('running'));
    await tick();
    pf.stop();
    await tick();
    expect(pf.getStats().state).toBe('idle');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pf.getStats().state).toBe('idle');
  });

  it('resumes a stalled speculative worker immediately without a polling timer', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    vi.stubGlobal('navigator', {});
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      byterange: false, segments: [{ url: 'https://video.example/recovered.ts', duration: 10 }],
    } as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    vi.mocked(hasCachedSegment).mockResolvedValue(false);
    vi.mocked(putCachedSegmentResilient).mockResolvedValue('ok');
    const fetchSpy = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const pf = new VideoPrefetcher();
    pf.setThrottled(true);
    pf.ensure(options('wake'));
    await vi.waitFor(() => expect(pf.getStats().state).toBe('running'));
    await tick();
    expect(fetchSpy).not.toHaveBeenCalled();
    pf.setThrottled(false);
    await vi.waitFor(() => expect(pf.getStats().state).toBe('done'));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    pf.stop();
  });

  it('waits for real foreground HLS to free bandwidth rather than dropping the next fragment', async () => {
    vi.stubGlobal('window', { location: { pathname: '/ipad-edition/watch' } });
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
    vi.mocked(loadCacheSettings).mockReturnValue({ enabled: true, horizonSeconds: 300,
      maxBytesPerEpisode: 1000, maxTotalBytes: 10000 });
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      byterange: false, segments: [{ url: 'https://video.example/forward.ts', duration: 6 }],
    } as Awaited<ReturnType<typeof parseM3u8Playlist>>);
    vi.mocked(hasCachedSegment).mockResolvedValue(false);
    vi.mocked(putCachedSegmentResilient).mockResolvedValue('ok');
    const fetchSpy = vi.fn(async () => new Response(new Uint8Array([1]), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const scheduler = getCinemaStreamingScheduler();
    scheduler.invalidate();
    const foreground = scheduler.acquire('playback')!;
    const pf = new VideoPrefetcher();
    try {
      pf.ensure(options('busy-foreground'));
      await vi.waitFor(() => expect(pf.getStats().state).toBe('running'));
      expect(fetchSpy).not.toHaveBeenCalled();
      foreground.release();
      await vi.waitFor(() => expect(pf.getStats().state).toBe('done'));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(pf.getStats().cached).toBe(1);
    } finally {
      pf.stop();
      foreground.release();
      scheduler.invalidate();
    }
  });

});
