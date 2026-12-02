import { describe, expect, it } from 'vitest';
import { resolveStableBuffer, SameRouteRecovery, CinemaAutoQualityGuard, matchesPinnedLevel } from './stability-policy';

describe('cinema stability', () => {
  it('bounds high bitrate buffering by available memory', () => {
    expect(resolveStableBuffer(40000, 0.8).maxBufferLength).toBe(12);
    expect(resolveStableBuffer(4000, 0.8).maxBufferLength).toBe(90);
  });
  it('caps retry bursts and total retries, never rearming from buffered events alone', () => {
    const r = new SameRouteRecovery();
    expect([r.next(), r.next(), r.next(), r.next()]).toEqual([1000, 2000, 4000, null]);
    for (let i = 0; i < 20; i++) r.buffered();
    expect(r.next()).toBeNull();
    for (let i = 0; i < 32; i++) { r.buffered(); r.progressed(i); }
    expect(r.next()).toBe(1000);
    expect([r.next(), r.next(), r.next()]).toEqual([2000, 4000, null]);
    for (let i = 0; i < 32; i++) { r.buffered(); r.progressed(40 + i); }
    expect(r.next()).toBeNull(); // Total retry budget exhausted, not infinite.
  });
  it('does not count a seek as sustained healthy playback', () => {
    const r = new SameRouteRecovery();
    r.next(); r.next(); r.next();
    r.buffered(); r.progressed(5); r.progressed(60); r.progressed(61);
    expect(r.next()).toBeNull();
  });
  it('limits auto ABR only after sustained weak real throughput, then releases on recovery', () => {
    const guard = new CinemaAutoQualityGuard();
    const levels = [{ bitrate: 500_000 }, { bitrate: 2_000_000 }, { bitrate: 5_000_000 }];
    const poor = { levels, throughputKbps: 1200, renditionKbps: 5000, bufferedAheadSeconds: 3, waiting: true };
    expect(guard.observe(poor)).toBeNull();
    expect(guard.observe(poor)).toBe(0);
    expect(guard.observe(poor)).toBeNull();
    const healthy = { levels, throughputKbps: 8000, renditionKbps: 2000, bufferedAheadSeconds: 20, waiting: false };
    expect(guard.observe(healthy)).toBeNull();
    expect(guard.observe(healthy)).toBeNull();
    expect(guard.observe(healthy)).toBe(-1);
  });
  it('declines unknown metrics instead of forcing a speculative bitrate', () => {
    const guard = new CinemaAutoQualityGuard();
    expect(guard.observe({levels: [], throughputKbps: 0, renditionKbps: 0, bufferedAheadSeconds: 0, waiting: false})).toBeNull();
    expect(matchesPinnedLevel(2, 1)).toBe(false);
    expect(matchesPinnedLevel(2, 2)).toBe(true);
  });
});
