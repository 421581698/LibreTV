import { describe, expect, it } from 'vitest';
import { CinemaStreamingScheduler } from './streaming-scheduler';
import { cinemaIsSustainable, resolveCinemaStreamingPolicy } from './streaming-policy';

describe('V3.0.4 streaming transport scheduler', () => {
  it('gives playback priority and rejects competing speculative prefetch', () => {
    const scheduler = new CinemaStreamingScheduler();
    const play = scheduler.acquire('playback');
    expect(play?.current()).toBe(true);
    expect(scheduler.acquire('prefetch')).toBeNull();
    play?.release();
    const prefetch = scheduler.acquire('prefetch');
    expect(prefetch?.current()).toBe(true);
    expect(scheduler.acquire('prefetch')).toBeNull();
    prefetch?.release();
    expect(scheduler.acquire('prefetch')).not.toBeNull();
    scheduler.dispose();
  });
  it('cancels stale generations after seek and prevents late releases from affecting a new playback request', () => {
    const scheduler = new CinemaStreamingScheduler();
    const old = scheduler.acquire('playback')!;
    const signal = old.signal;
    scheduler.invalidate();
    expect(signal.aborted).toBe(true);
    expect(old.current()).toBe(false);
    const current = scheduler.acquire('playback')!;
    old.release();
    expect(scheduler.hasActivePlayback).toBe(true);
    current.release();
    expect(scheduler.hasActivePlayback).toBe(false);
  });
  it('does not count a preempted ticket late release against a new prefetch slot', () => {
    const scheduler = new CinemaStreamingScheduler(1);
    const old = scheduler.acquire('prefetch')!;
    const playback = scheduler.acquire('playback')!;
    expect(old.signal.aborted).toBe(true);
    playback.release();
    const current = scheduler.acquire('prefetch')!;
    expect(current.current()).toBe(true);
    old.release();
    // The current slot remains occupied: no second speculative request.
    expect(scheduler.acquire('prefetch')).toBeNull();
    current.release();
    expect(scheduler.acquire('prefetch')).not.toBeNull();
    scheduler.dispose();
  });
  it('does not change resolution when network is constrained; only prefetch/buffer transport', () => {
    const slow = resolveCinemaStreamingPolicy({ saveData: true, effectiveType: '2g' });
    const fast = resolveCinemaStreamingPolicy({ effectiveType: '4g' });
    expect(slow.prefetchSegments).toBe(0);
    expect(fast.prefetchSegments).toBe(2);
    expect(slow.maxBufferSize).toBeLessThan(fast.maxBufferSize);
    expect(cinemaIsSustainable(8000, 8000)).toBe(false);
    expect(cinemaIsSustainable(12000, 8000)).toBe(true);
    expect(cinemaIsSustainable(0, 8000)).toBeNull();
  });
  it('preempts an in-flight speculative fragment when real playback begins', () => {
    const scheduler = new CinemaStreamingScheduler(1);
    const background = scheduler.acquire('prefetch')!;
    const foreground = scheduler.acquire('playback')!;
    expect(background.signal.aborted).toBe(true);
    expect(background.current()).toBe(false);
    expect(scheduler.hasActivePlayback).toBe(true);
    expect(scheduler.acquire('prefetch')).toBeNull();
    background.release();
    foreground.release();
    expect(scheduler.acquire('prefetch')).not.toBeNull();
    scheduler.dispose();
  });

  it('defers but never blocks playback while a prefetch worker waits for spare capacity', async () => {
    const scheduler = new CinemaStreamingScheduler(1);
    const playback = scheduler.acquire('playback')!;
    const waiting = scheduler.waitForPrefetchSlot(new AbortController().signal, 500);
    expect(scheduler.acquire('prefetch')).toBeNull();
    playback.release();
    expect(await waiting).toBe(true);
    const prefetch = scheduler.acquire('prefetch')!;
    expect(prefetch.current()).toBe(true);
    const urgent = scheduler.acquire('playback')!;
    expect(prefetch.signal.aborted).toBe(true);
    urgent.release();
    scheduler.dispose();
  });
  it('drops stale waiters on AbortSignal cancellation or finite timeout', async () => {
    const scheduler = new CinemaStreamingScheduler();
    const playback = scheduler.acquire('playback')!;
    const scope = new AbortController();
    const cancelled = scheduler.waitForPrefetchSlot(scope.signal, 500);
    scope.abort();
    expect(await cancelled).toBe(false);
    expect(await scheduler.waitForPrefetchSlot(new AbortController().signal, 5)).toBe(false);
    playback.release();
    expect(await scheduler.waitForPrefetchSlot(new AbortController().signal)).toBe(true);
    scheduler.dispose();
  });

});
