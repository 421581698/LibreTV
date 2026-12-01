import { describe, expect, it } from 'vitest';
import { PauseResumeController } from './m3u8-downloader';

describe('download cancellation while paused', () => {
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
