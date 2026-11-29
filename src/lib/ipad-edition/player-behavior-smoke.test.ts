import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isDistinctIpadEpisode,
  resolveIpadCrossSourceEpisodeIndex,
  resolveIpadEpisodeUrl,
} from '@/core/playback/episode-navigation';
import {
  bindWatchPlaybackState,
  seekWatchPlayback,
  toggleWatchPlayback,
} from '@/lib/watch-playback-state';

// Simulated HTMLMediaElement integration only. Not evidence of real Safari, CMS, or decoding.
type VideoFixture = HTMLVideoElement & { setPaused(value: boolean): void };
function makeVideo(): VideoFixture {
  const video = new EventTarget() as VideoFixture;
  let paused = true;
  let time = 0;
  Object.defineProperties(video, {
    paused: { get: () => paused },
    ended: { get: () => false },
    playbackRate: { get: () => 1 },
    currentTime: { get: () => time, set: (value: number) => { time = value; } },
    seekable: { get: () => ({ length: 1, start: () => 0, end: () => 120 }) },
  });
  video.setPaused = value => { paused = value; };
  video.play = vi.fn(async () => {
    paused = false;
    video.dispatchEvent(new Event('playing'));
  });
  video.pause = vi.fn(() => {
    paused = true;
    video.dispatchEvent(new Event('pause'));
  });
  return video;
}
class MutationObserverFixture {
  static current: MutationObserverFixture | null = null;
  private disconnected = false;
  constructor(private readonly notify: MutationCallback) {
    MutationObserverFixture.current = this;
  }
  observe() {}
  disconnect() { this.disconnected = true; }
  trigger() {
    if (!this.disconnected) this.notify([], this as unknown as MutationObserver);
  }
}

afterEach(() => {
  MutationObserverFixture.current = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('iPad playback behavior across episode and media replacement', () => {
  it('does not substitute stale episode URLs, duplicate episodes, or an ambiguous source match', () => {
    const a = 'https://fixture.invalid/episode-one.m3u8';
    const b = 'https://fixture.invalid/episode-two.m3u8';
    expect(resolveIpadEpisodeUrl([a, b], 2, a)).toBe('');
    expect(isDistinctIpadEpisode([a, a], 1, 0, a)).toBe(false);
    const reversed = [{ title: '第2集', url: b }, { title: '第1集', url: a }];
    const reorderedUrls = reversed.map(item => item.url);
    const target = resolveIpadCrossSourceEpisodeIndex(reorderedUrls, reversed, 1, '第2集');
    expect(target).toBe(0);
    expect(resolveIpadEpisodeUrl(reorderedUrls, target)).toBe(b);
    const ambiguous = [{ title: 'EP02', url: a }, { title: '第2集', url: b }];
    expect(resolveIpadCrossSourceEpisodeIndex([a, b], ambiguous, 1, '第2集')).toBe(-1);
  });

  it('routes play, pause and seek through the currently mounted media element after replacement', async () => {
    vi.stubGlobal('MutationObserver', MutationObserverFixture);
    const first = makeVideo();
    const second = makeVideo();
    let mounted: VideoFixture = first;
    const snapshots: Array<{ isPlaying: boolean; playbackRate: number | null }> = [];
    const frame = { querySelector: () => mounted } as unknown as ParentNode;
    const cleanup = bindWatchPlaybackState(frame, state => snapshots.push(state));

    toggleWatchPlayback(first, candidate => mounted === candidate, () => {});
    await Promise.resolve();
    expect(snapshots.at(-1)?.isPlaying).toBe(true);
    expect(seekWatchPlayback(first, 42)).toBe(true);
    expect(first.currentTime).toBe(42);
    toggleWatchPlayback(first, candidate => mounted === candidate, () => {});
    expect(first.paused).toBe(true);

    mounted = second;
    MutationObserverFixture.current?.trigger();
    expect(snapshots.at(-1)?.isPlaying).toBe(false);
    first.setPaused(false);
    first.dispatchEvent(new Event('playing'));
    expect(snapshots.at(-1)?.isPlaying).toBe(false);

    toggleWatchPlayback(second, candidate => mounted === candidate, () => {});
    await Promise.resolve();
    expect(snapshots.at(-1)?.isPlaying).toBe(true);
    expect(seekWatchPlayback(second, 90)).toBe(true);
    expect(second.currentTime).toBe(90);
    expect(first.currentTime).toBe(42);
    cleanup();
  });

  it('does not publish late success for play on a video that has been replaced', async () => {
    const old = makeVideo();
    const replacement = makeVideo();
    let completePlay: (() => void) | undefined;
    old.play = vi.fn(() => new Promise<void>(resolve => { completePlay = resolve; }));
    let mounted: VideoFixture = old;
    const reported = vi.fn();
    toggleWatchPlayback(old, candidate => mounted === candidate, reported);
    mounted = replacement;
    old.setPaused(false);
    completePlay?.();
    await Promise.resolve();
    expect(reported).not.toHaveBeenCalled();
  });
});
