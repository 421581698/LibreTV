import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { armIpadWarmHandoff, beginIpadWarmPlayback, cancelIpadWarmMedia, releaseIpadWarmMediaOnDetailLeave, takeIpadWarmMedia, warmIpadMedia, warmIpadHlsManifest, releaseIpadHlsWarmOnDetailLeave } from './instant-session';

function fakeVideo(canPlayHls = true) {
  const attrs = new Map<string, string>();
  const video = {
    src: '', preload: '', muted: false, playsInline: false, readyState: 3,
    error: null as MediaError | null,
    dataset: {} as Record<string, string>,
    style: { cssText: '' },
    load: vi.fn(),
    pause: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn(),
    canPlayType: vi.fn(() => canPlayHls ? 'probably' : ''),
    addEventListener: vi.fn(),
    setAttribute: vi.fn((name: string, value: string) => { attrs.set(name, value); }),
    getAttribute: vi.fn((name: string) => name === 'src' ? video.src : attrs.get(name) ?? null),
    removeAttribute: vi.fn((name: string) => {
      if (name === 'src') video.src = '';
      else attrs.delete(name);
    }),
  };
  return video;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { connection: { saveData: false } });
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    body: { appendChild: vi.fn() },
    createElement: vi.fn(() => fakeVideo()),
  });
});

afterEach(() => {
  cancelIpadWarmMedia();
  releaseIpadHlsWarmOnDetailLeave();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('native iPad preload channel', () => {
  it('uses one stream and transfers only the exact URL without repeating load', () => {
    const url = 'https://video.example/movie.mp4';
    expect(warmIpadMedia(url)).toBe(true);
    expect(warmIpadMedia(url)).toBe(true);
    expect(document.createElement).toHaveBeenCalledTimes(1);
    expect(takeIpadWarmMedia('https://video.example/other.mp4')).toBeNull();
    const video = takeIpadWarmMedia(url)!;
    expect(video.dataset.libretvWarmUrl).toBe(url);
    expect(video.load).toHaveBeenCalledTimes(1);
    expect(takeIpadWarmMedia(url)).toBeNull();
  });

  it('never autoplays while browsing and starts muted only on an exact user choice', () => {
    const url = 'https://video.example/movie.mp4';
    warmIpadMedia(url);
    const video = vi.mocked(document.createElement).mock.results[0].value as ReturnType<typeof fakeVideo>;
    expect(video.play).not.toHaveBeenCalled();
    expect(beginIpadWarmPlayback('https://video.example/other.mp4')).toBe(false);
    expect(video.play).not.toHaveBeenCalled();
    expect(beginIpadWarmPlayback(url)).toBe(true);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(video.muted).toBe(true);
  });

  it('releases old prebuffers when another title replaces the session', () => {
    expect(warmIpadMedia('https://video.example/first.mp4')).toBe(true);
    const first = vi.mocked(document.createElement).mock.results[0].value as ReturnType<typeof fakeVideo>;
    expect(warmIpadMedia('https://video.example/second.mp4')).toBe(true);
    expect(first.pause).toHaveBeenCalledTimes(1);
    expect(first.remove).toHaveBeenCalledTimes(1);
    expect(document.createElement).toHaveBeenCalledTimes(2);
  });

  it('respects data saver and declines non-native HLS', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(warmIpadMedia('https://video.example/movie.mp4')).toBe(false);
    expect(document.createElement).not.toHaveBeenCalled();
  });

  it('cancels unseen buffering on normal detail exit but keeps an explicitly armed handoff', () => {
    const url = 'https://video.example/movie.mp4';
    warmIpadMedia(url);
    releaseIpadWarmMediaOnDetailLeave();
    expect(takeIpadWarmMedia(url)).toBeNull();

    warmIpadMedia(url);
    armIpadWarmHandoff(url);
    releaseIpadWarmMediaOnDetailLeave();
    expect(takeIpadWarmMedia(url)).not.toBeNull();
  });

  it('warms only one non-native HLS manifest, respects data saver and bounds repeated requests', async () => {
    const abort = vi.fn();
    const fetcher = vi.fn().mockResolvedValue({
      ok: true, headers: { get: () => '16' },
      body: { getReader: () => ({ read: async () => ({ done: true }), releaseLock: () => {}, cancel: abort }) },
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('fetch', fetcher);
    const url = 'https://video.example/film.m3u8';
    expect(warmIpadHlsManifest(url)).toBe(true);
    expect(warmIpadHlsManifest(url)).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    releaseIpadHlsWarmOnDetailLeave();
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(warmIpadHlsManifest(url)).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('expires an unused preload after a bounded lifetime', () => {
    expect(warmIpadMedia('https://video.example/movie.mp4')).toBe(true);
    vi.advanceTimersByTime(45_000);
    expect(takeIpadWarmMedia('https://video.example/movie.mp4')).toBeNull();
  });
});
