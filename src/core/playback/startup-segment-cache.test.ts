import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearStartupSegments, startupSegmentBytes, startupSegmentCount, storeStartupSegment, takeStartupSegment, STARTUP_SEGMENT_BUDGET } from './startup-segment-cache';
afterEach(() => { clearStartupSegments(); vi.useRealTimers(); });
describe('4-hour accelerated startup-cache lifetime simulation', () => {
  it('never retains expired media and never exceeds the hard RAM budget', () => {
    vi.useFakeTimers();
    const fragment = new ArrayBuffer(1024 * 1024);
    for (let minute = 0; minute < 240; minute++) {
      for (let index = 0; index < 12; index++)
        expect(storeStartupSegment('https://video.example/'+minute+'/'+index,fragment,1)).toBe(true);
      expect(startupSegmentBytes()).toBeLessThanOrEqual(STARTUP_SEGMENT_BUDGET);
      expect(startupSegmentCount()).toBeLessThanOrEqual(8);
      vi.advanceTimersByTime(60_000);
      expect(startupSegmentCount()).toBe(0);
      expect(startupSegmentBytes()).toBe(0);
    }
  });
  it('consumes an exact fragment once and releases its retained bytes', () => {
    vi.useFakeTimers();
    storeStartupSegment('https://video.example/exact.ts',new ArrayBuffer(1024),1);
    expect(takeStartupSegment('https://video.example/exact.ts')?.data.byteLength).toBe(1024);
    expect(takeStartupSegment('https://video.example/exact.ts')).toBeNull();
    expect(startupSegmentBytes()).toBe(0);
  });
});
