import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearStartupSegments, startupSegmentBytes, storeStartupSegment,
  takeStartupSegment, trackStartupSegment, awaitStartupSegment, STARTUP_SEGMENT_BUDGET } from './startup-segment-cache';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-29T00:00:00Z')); clearStartupSegments(); });
afterEach(() => { clearStartupSegments(); vi.useRealTimers(); });

describe('V4 bounded startup bytes', () => {
  it('only serves an exact URL once with the original measured network cost', () => {
    const url = 'https://stream.example/film/segment0001.ts?token=a';
    expect(storeStartupSegment(url, new Uint8Array([1, 2, 3]).buffer, 47)).toBe(true);
    expect(takeStartupSegment('https://stream.example/film/segment0001.ts?token=b')).toBeNull();
    expect(takeStartupSegment(url)).toMatchObject({ costMs: 47 });
    expect(takeStartupSegment(url)).toBeNull();
    expect(startupSegmentBytes()).toBe(0);
  });

  it('never exceeds the 8 MiB ceiling and discards older entries before new media', () => {
    const size = STARTUP_SEGMENT_BUDGET / 2 + 32;
    expect(storeStartupSegment('https://v.example/old.ts', new ArrayBuffer(size), 10)).toBe(true);
    expect(storeStartupSegment('https://v.example/new.ts', new ArrayBuffer(size), 10)).toBe(true);
    expect(startupSegmentBytes()).toBe(size);
    expect(takeStartupSegment('https://v.example/old.ts')).toBeNull();
    expect(takeStartupSegment('https://v.example/new.ts')?.data.byteLength).toBe(size);
    expect(storeStartupSegment('https://v.example/huge.ts', new ArrayBuffer(STARTUP_SEGMENT_BUDGET + 1), 10)).toBe(false);
  });

  it('holds only one expiry timer per exact segment during repeated replacements', () => {
    const url = 'https://v.example/replaced.ts';
    for (let i = 0; i < 100; i++) {
      expect(storeStartupSegment(url, new Uint8Array([i]).buffer, 5)).toBe(true);
    }
    expect(startupSegmentBytes()).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    clearStartupSegments();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('expires unused bytes after 30 seconds and clears them when leaving', () => {
    const url = 'https://v.example/s.ts';
    storeStartupSegment(url, new Uint8Array([1]).buffer, 5);
    vi.advanceTimersByTime(30_001);
    expect(takeStartupSegment(url)).toBeNull();
    expect(startupSegmentBytes()).toBe(0);
    storeStartupSegment(url, new Uint8Array([1]).buffer, 5);
    clearStartupSegments();
    expect(takeStartupSegment(url)).toBeNull();
  });
});

describe('V5 in-flight handoff', () => {
  it('transfers the exact pending fragment once without waiting the full deadline', async () => {
    const url = 'https://v.example/pending.ts';
    const task = new Promise<void>((resolve) => setTimeout(() => {
      storeStartupSegment(url, new Uint8Array([7]).buffer, 20);
      resolve();
    }, 20));
    trackStartupSegment(url, task);
    const result = awaitStartupSegment(url);
    await vi.advanceTimersByTimeAsync(20);
    expect(await result).toMatchObject({ costMs: 20 });
    expect(takeStartupSegment(url)).toBeNull();
  });
  it('invalidates a pending handoff when the player changes channels', async () => {
    const url = 'https://v.example/old.ts';
    let finish: (() => void) | undefined;
    const task = new Promise<void>((resolve) => { finish = resolve; });
    trackStartupSegment(url, task);
    const waiting = awaitStartupSegment(url);
    clearStartupSegments();
    storeStartupSegment(url, new Uint8Array([4]).buffer, 9);
    finish?.();
    await vi.runAllTicks();
    expect(await waiting).toBeNull();
    expect(takeStartupSegment(url)?.costMs).toBe(9);
  });

  it('falls back after 80ms and never waits on a different URL', async () => {
    const url = 'https://v.example/slow.ts';
    const task = new Promise<void>((resolve) => setTimeout(resolve, 200));
    trackStartupSegment(url, task);
    expect(await awaitStartupSegment(url + '?other')).toBeNull();
    const result = awaitStartupSegment(url);
    await vi.advanceTimersByTimeAsync(80);
    expect(await result).toBeNull();
    await vi.advanceTimersByTimeAsync(120);
  });
});
