import { describe, expect, it } from 'vitest';
import { resolveStableBuffer, SameRouteRecovery, matchesPinnedLevel } from './stability-policy';
describe('cinema stability', () => {
  it('bounds high bitrate buffering by memory', () => {
    expect(resolveStableBuffer(40000, 0.8).maxBufferLength).toBe(12);
    expect(resolveStableBuffer(4000, 0.8).maxBufferLength).toBe(90);
  });
  it('bounds retries and resets only after healthy buffering', () => {
    const r = new SameRouteRecovery();
    expect([r.next(),r.next(),r.next(),r.next()]).toEqual([1000,2000,4000,null]);
    r.buffered(); r.buffered(); r.buffered();
    expect(r.next()).toBe(1000);
  });
  it('rejects unexpected rendition', () => {
    expect(matchesPinnedLevel(2,1)).toBe(false);
    expect(matchesPinnedLevel(2,2)).toBe(true);
  });
});
