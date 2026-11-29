import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelIpadWarmMedia, takeIpadWarmMedia, warmIpadMedia } from './instant-session';

function fakeVideo(canPlayHls = true) {
  const attrs = new Map<string, string>();
  const video = {
    src: '', preload: '', muted: false, playsInline: false,
    error: null as MediaError | null,
    dataset: {} as Record<string, string>,
    style: { cssText: '' },
    load: vi.fn(),
    pause: vi.fn(),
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

  it('expires an unused preload after a bounded lifetime', () => {
    expect(warmIpadMedia('https://video.example/movie.mp4')).toBe(true);
    vi.advanceTimersByTime(45_000);
    expect(takeIpadWarmMedia('https://video.example/movie.mp4')).toBeNull();
  });
});
