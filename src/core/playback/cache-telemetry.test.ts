import { beforeEach, describe, expect, it } from 'vitest';
import { getCinemaCacheMetrics, recordCinemaCacheProbe, resetCinemaCacheMetrics } from './cache-telemetry';
beforeEach(resetCinemaCacheMetrics);
describe('long-running cache hit measurements', () => {
  it('counts only sanitized fragment outcomes, without storing playback URLs', () => {
    recordCinemaCacheProbe('startup');
    recordCinemaCacheProbe('persistent');
    recordCinemaCacheProbe('miss');
    expect(getCinemaCacheMetrics()).toEqual({
      requests: 3, hits: 2, misses: 1, hitRate: 2 / 3,
      startupHits: 1, persistentHits: 1,
    });
    expect(JSON.stringify(getCinemaCacheMetrics())).not.toContain('https://');
  });
  it('keeps constant-size accounting across 4 simulated hours of playback requests', () => {
    // This is an accelerated accounting test, not a physical four-hour soak.
    for (let minute = 0; minute < 240; minute++) {
      for (let fragment = 0; fragment < 12; fragment++) recordCinemaCacheProbe(fragment % 3 ? 'persistent' : 'miss');
    }
    expect(getCinemaCacheMetrics()).toMatchObject({
      requests: 2880, hits: 1920, misses: 960,
      hitRate: 2 / 3, persistentHits: 1920,
    });
  });
});
