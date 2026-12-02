import { describe, expect, it, vi } from 'vitest';
import { PauseResumeController, waitForSegmentRetry } from './m3u8-downloader';

describe('download cancellation while paused', () => {
  it('cancels the segment retry backoff timer immediately on abort', async () => {
    vi.useFakeTimers();
    try {
      const abort = new AbortController();
      const waiting = waitForSegmentRetry(3000, abort.signal);
      expect(vi.getTimerCount()).toBe(1);
      abort.abort();
      await waiting;
      expect(vi.getTimerCount()).toBe(0);
      await waitForSegmentRetry(3000, abort.signal);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
  it('wakes a paused worker on cancellation without requiring resume', async () => {
    const pause = new PauseResumeController();
    const abort = new AbortController();
    pause.pause();
    const waiting = pause.waitIfPaused(abort.signal);
    abort.abort();
    await waiting;
    expect(pause.getPaused()).toBe(true);
    pause.destroy();
  });
  it('handles already aborted signals and ordinary resume', async () => {
    const pause = new PauseResumeController();
    const abort = new AbortController();
    abort.abort();
    pause.pause();
    await pause.waitIfPaused(abort.signal);
    const waiting = pause.waitIfPaused();
    pause.resume();
    await waiting;
    expect(pause.getPaused()).toBe(false);
  });
});
