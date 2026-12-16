import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseM3u8Playlist } from '@/lib/m3u8-parse';
import { takeStartupSegment, startupSegmentBytes } from './startup-segment-cache';
import {
  armIpadStartupChannelHandoff, cancelIpadStartupChannel,
  getIpadStartupBufferPolicy, ipadStartupChannelStatus, ipadStartupSegmentCount, isSafeStartupFetchUrl,
  registerIpadStandby, releaseIpadStartupChannelOnDetailLeave,
  startIpadStartupChannel, takeIpadStandby,
} from './startup-channel-manager';

vi.mock('@/lib/m3u8-parse', () => ({ parseM3u8Playlist: vi.fn() }));

const hls = 'https://video.example/movie/playlist.m3u8';
const segment = 'https://video.example/movie/seg-01.ts';

beforeEach(() => {
  vi.stubGlobal('window', {});
  vi.stubGlobal('document', { visibilityState: 'visible' });
  vi.stubGlobal('navigator', { connection: { effectiveType: '4g', saveData: false } });
  vi.mocked(parseM3u8Playlist).mockResolvedValue({
    segments: [{ url: segment, duration: 6 }],
    totalDuration: 6, mediaSequence: 0, byterange: false,
  } as never);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), {
    headers: { 'content-length': '3' },
  })));
});
afterEach(() => {
  cancelIpadStartupChannel();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('V4 global startup channel', () => {
  it('prebuffers real TS bytes only for a validated HLS URL, ready for one hls.js handoff', async () => {
    expect(startIpadStartupChannel(hls)).toBe(true);
    expect(startIpadStartupChannel(hls)).toBe(true);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    expect(parseM3u8Playlist).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(takeStartupSegment(segment)?.data.byteLength).toBe(3);
    expect(takeStartupSegment(segment)).toBeNull();
  });

  it('downloads an identical startup fragment URL only once', async () => {
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      segments: [{ url: segment, duration: 6 }, { url: segment, duration: 6 }],
      totalDuration: 12, mediaSequence: 0, byterange: false,
    } as never);
    expect(startIpadStartupChannel(hls)).toBe(true);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(takeStartupSegment(segment)?.data.byteLength).toBe(3);
  });

  it('never speculatively fetches localhost, private LAN, credentials or unsafe schemes', () => {
    for (const target of [
      'http://localhost/media.m3u8', 'http://127.0.0.1/film.m3u8',
      'http://192.168.1.23/a.m3u8', 'http://169.254.169.254/video',
      'https://user:pass@video.example/master.m3u8', 'file:///tmp/movie.m3u8',
    ]) expect(isSafeStartupFetchUrl(target)).toBe(false);
    expect(isSafeStartupFetchUrl(hls)).toBe(true);
  });

  it('does not request any bytes in data saver, and adapts HLS buffer limits', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true, effectiveType: '2g' } });
    expect(startIpadStartupChannel(hls)).toBe(false);
    expect(ipadStartupSegmentCount({ saveData: true })).toBe(0);
    expect(ipadStartupSegmentCount({ effectiveType: '3g' })).toBe(1);
    expect(ipadStartupSegmentCount({ effectiveType: '4g' })).toBe(2);
    expect(getIpadStartupBufferPolicy({ effectiveType: '3g' }).maxBufferLength).toBe(16);
    expect(getIpadStartupBufferPolicy({ saveData: true }).maxBufferSize).toBe(16_000_000);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not prefetch encrypted streams, leaving regular HLS fallback intact', async () => {
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      segments: [{ url: segment, duration: 6 }], byterange: false,
      aesConf: { method: 'AES-128', uri: 'https://video.example/key' },
      totalDuration: 6, mediaSequence: 0,
    } as never);
    expect(startIpadStartupChannel(hls)).toBe(true);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('unavailable'));
    expect(fetch).not.toHaveBeenCalled();
    expect(startupSegmentBytes()).toBe(0);
  });

  it('prebuffers fMP4 initialization bytes together with the first media fragment', async () => {
    const init = 'https://video.example/movie/init.mp4';
    const frag = 'https://video.example/movie/chunk.m4s';
    vi.mocked(parseM3u8Playlist).mockResolvedValue({
      segments: [{ url: frag, duration: 4 }], initSegment: init,
      totalDuration: 4, mediaSequence: 0, byterange: false,
    } as never);
    expect(startIpadStartupChannel(hls)).toBe(true);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(takeStartupSegment(init)?.data.byteLength).toBe(3);
    expect(takeStartupSegment(frag)?.data.byteLength).toBe(3);
  });

  it('releases unseen buffer on detail exit and preserves only an explicit Play handoff', async () => {
    startIpadStartupChannel(hls);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    releaseIpadStartupChannelOnDetailLeave();
    expect(ipadStartupChannelStatus()).toBe('idle');
    expect(startupSegmentBytes()).toBe(0);
    startIpadStartupChannel(hls);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    armIpadStartupChannelHandoff(hls);
    releaseIpadStartupChannelOnDetailLeave();
    expect(ipadStartupChannelStatus()).toBe('ready');
  });

  it('ignores a late in-flight response after the old channel was cancelled', async () => {
    let finish: ((response: Response) => void) | undefined;
    const request = new Promise<Response>((resolve) => { finish = resolve; });
    vi.stubGlobal('fetch', vi.fn(() => request));
    expect(startIpadStartupChannel(hls)).toBe(true);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    cancelIpadStartupChannel();
    finish?.(new Response(new Uint8Array([1, 2, 3])));
    await Promise.resolve();
    await Promise.resolve();
    expect(startupSegmentBytes()).toBe(0);
    expect(ipadStartupChannelStatus()).toBe('idle');
  });

  it('drops stale primary fragments when the clicked episode URL differs', async () => {
    startIpadStartupChannel(hls);
    await vi.waitFor(() => expect(ipadStartupChannelStatus()).toBe('ready'));
    expect(startupSegmentBytes()).toBeGreaterThan(0);
    armIpadStartupChannelHandoff('https://video.example/other/episode.m3u8');
    expect(ipadStartupChannelStatus()).toBe('idle');
    expect(startupSegmentBytes()).toBe(0);
  });

  it('requires matching episode labels for multi-episode backup recovery', () => {
    const source = { key: 'backup', name: 'Backup', url: 'https://backup.example/api.php' };
    const result = {
      source, item: { sourceKey: 'backup', vodId: '44', name: 'Series' },
      episodeIndex: 1, episodeCount: 2,
      detail: {
        episodes: ['https://backup.example/1.m3u8', 'https://backup.example/2.m3u8'],
        episodeItems: [{ title: '第1集', url: 'https://backup.example/1.m3u8' },
          { title: '第2集', url: 'https://backup.example/2.m3u8' }],
      },
    };
    expect(registerIpadStandby('series-1', 'primary:11', result as never)).toBe(true);
    expect(takeIpadStandby('series-1', 'primary:11', 1, new Set(), '第3集')).toBeNull();
    expect(takeIpadStandby('series-1', 'primary:11', 1, new Set(), ' 第2集 ')?.vodId).toBe('44');
  });

  it('restricts prepared standby to the same media, first failing provider, and episode', () => {
    const backup = {
      source: { key: 'backup', name: 'Backup', url: 'https://backup.example/api.php' },
      item: { sourceKey: 'backup', vodId: '22', year: '2026', name: 'Film' },
      episodeIndex: 0, episodeCount: 1,
      detail: { episodes: ['https://backup.example/film.m3u8'] },
    };
    expect(registerIpadStandby('tmdb:film:1', 'primary:11', backup as never)).toBe(true);
    const firstKey = 'primary:11';
    expect(takeIpadStandby('tmdb:other:1', firstKey, 0, new Set())).toBeNull();
    expect(takeIpadStandby('tmdb:film:1', firstKey, 1, new Set())).toBeNull();
    expect(takeIpadStandby('tmdb:film:1', firstKey, 0, new Set(['backup:22']))).toBeNull();
    // The backup is keyed by provider, not film's CMS item ID.
    expect(takeIpadStandby('tmdb:film:1', 'primary:11', 0, new Set(), '正片')?.vodId).toBe('22');
    expect(takeIpadStandby('tmdb:film:1', 'primary', 0, new Set())).toBeNull();
  });
});
