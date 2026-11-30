import { describe, expect, it, vi } from 'vitest';
import { CinemaPlaybackController } from './cinema-controller';
import { transitionCinemaPlayback } from './playback-state';

type FakeVideo = HTMLVideoElement & {
  setPaused: (paused: boolean) => void;
  setTime: (time: number) => void;
};

function fakeVideo(): FakeVideo {
  const element = new EventTarget() as FakeVideo;
  let paused = true;
  let time = 10;
  let rate = 1;
  Object.defineProperties(element, {
    paused: { get: () => paused },
    ended: { get: () => false },
    readyState: { get: () => 2 },
    currentTime: { get: () => time, set: (v: number) => { time = v; } },
    duration: { get: () => 120 },
    playbackRate: { get: () => rate, set: (v: number) => { rate = v; } },
    defaultPlaybackRate: { writable: true, value: 1 },
    seekable: { get: () => ({ length: 1, start: () => 0, end: () => 120 }) },
    buffered: { get: () => ({ length: 1, start: () => 0, end: () => 35 }) },
  });
  element.setPaused = (v: boolean) => { paused = v; };
  element.setTime = (v: number) => { time = v; };
  element.pause = vi.fn(() => { paused = true; element.dispatchEvent(new Event('pause')); });
  element.play = vi.fn(async () => {
    paused = false;
    element.dispatchEvent(new Event('playing'));
  });
  return element;
}

describe('Cinema Engine 3.0 phase 02 state machine', () => {
  it('tracks initialize, buffering, playing, seeking, pause, and end without forcing source changes', () => {
    expect(transitionCinemaPlayback('initializing', 'resolve')).toBe('resolving');
    expect(transitionCinemaPlayback('resolving', 'load')).toBe('buffering');
    expect(transitionCinemaPlayback('buffering', 'playing')).toBe('playing');
    expect(transitionCinemaPlayback('playing', 'seek-start')).toBe('seeking');
    expect(transitionCinemaPlayback('seeking', 'seek-end', true)).toBe('paused');
    expect(transitionCinemaPlayback('playing', 'end')).toBe('ended');
    expect(transitionCinemaPlayback('destroyed', 'playing')).toBe('destroyed');
  });

  it('controls play, pause, bounded seek, skip, and speed through one media owner', async () => {
    const c = new CinemaPlaybackController('source:1:0');
    const v = fakeVideo();
    c.attach(v);
    expect(await c.play()).toBe(true);
    expect(c.getSnapshot().status).toBe('playing');
    expect(c.getSnapshot().bufferedAhead).toBe(25);
    expect(c.seek(999)).toBe(true);
    expect(v.currentTime).toBe(120);
    expect(c.skip(-10)).toBe(true);
    expect(v.currentTime).toBe(110);
    expect(c.setRate(1.5)).toBe(true);
    expect(v.playbackRate).toBe(1.5);
    expect(c.setRate(20)).toBe(false);
    expect(c.pause()).toBe(true);
    expect(c.getSnapshot().status).toBe('paused');
    c.dispose();
    expect(c.getSnapshot().status).toBe('destroyed');
    expect(c.seek(50)).toBe(false);
  });

  it('does not resurrect playing after a late play promise settles behind pause', async () => {
    const c = new CinemaPlaybackController('a:0');
    const v = fakeVideo();
    let resolvePlay: (() => void) | undefined;
    v.play = vi.fn(() => new Promise<void>(r => { resolvePlay = r; }));
    c.attach(v);
    const pending = c.play();
    c.pause();
    v.setPaused(false);
    resolvePlay?.();
    expect(await pending).toBe(false);
    expect(c.getSnapshot().status).toBe('paused');
    c.dispose();
  });

  it('does not accept events from a replaced video or disposed controller', async () => {
    const c = new CinemaPlaybackController('a:0');
    const old = fakeVideo();
    const current = fakeVideo();
    c.attach(old);
    c.attach(current);
    old.setPaused(false);
    old.dispatchEvent(new Event('playing'));
    expect(c.getSnapshot().status).toBe('paused');
    current.setPaused(false);
    current.dispatchEvent(new Event('playing'));
    expect(c.getSnapshot().status).toBe('playing');
    c.beginSession('a:1');
    expect(c.getSnapshot().sessionKey).toBe('a:1');
    expect(c.getSnapshot().status).toBe('resolving');
    c.dispose();
    current.dispatchEvent(new Event('playing'));
    expect(c.getSnapshot().status).toBe('destroyed');
  });

  it('rejects silent automatic route switching and keeps casting transport separate', () => {
    const c = new CinemaPlaybackController('a:0');
    c.attach(fakeVideo());
    expect(c.requestManualRouteSwitch(false)).toBe(false);
    expect(c.getSnapshot().status).toBe('paused');
    expect(c.requestManualRouteSwitch(true)).toBe(true);
    expect(c.getSnapshot().status).toBe('switching');
    c.notifyCastSession(true);
    expect(c.getSnapshot().status).toBe('casting');
    c.notifyCastSession(false);
    expect(c.getSnapshot().status).toBe('paused');
    c.dispose();
  });

  it('notifies subscribers on real changes and stops notifications after cleanup', () => {
    const c = new CinemaPlaybackController('a:0');
    const seen = vi.fn();
    const unsubscribe = c.subscribe(seen);
    c.attach(fakeVideo());
    expect(seen).toHaveBeenCalled();
    unsubscribe();
    const calls = seen.mock.calls.length;
    c.pause();
    expect(seen).toHaveBeenCalledTimes(calls);
    c.dispose();
  });
});
