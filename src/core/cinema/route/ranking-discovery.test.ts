import { describe, expect, it } from 'vitest';
import { rankCinemaDiscoveryRoutes, rankCinemaRoutes } from './ranking';
import type { PlaybackHealthEntry } from '@/lib/playback-telemetry';

const sourceHealth = {};
const make = (overrides: Partial<PlaybackHealthEntry>): PlaybackHealthEntry => ({
  sampleCount: 3, lastSampleAt: 5000, playedSeconds: 180,
  recoveryCount: 0, throughputKbpsAvg: 8000, mediaBitrateKbpsAvg: 4000,
  stallsPerHour: 0, fatalErrorsPerHour: 0, ...overrides,
});

describe('sustainable route ranking', () => {
  it('prefers sustainable independent samples to a high but unsustainable 4K declaration', () => {
    const candidates = [
      { sourceKey: '4k', vodId: '1', segmentVerified: true,
        multiPoint: { status: 'sampled' as const, mediaKind: 'hls' as const, decoded: false as const,
          sampleCount: 3, declaredHeight: 2160, declaredBitrateKbps: 10000, sampledKbpsMin: 4000 } },
      { sourceKey: '1080', vodId: '2', segmentVerified: true,
        multiPoint: { status: 'sampled' as const, mediaKind: 'hls' as const, decoded: false as const,
          sampleCount: 3, declaredHeight: 1080, declaredBitrateKbps: 4000, sampledKbpsMin: 8000 } },
    ];
    const ranked = rankCinemaDiscoveryRoutes(candidates, {
      sourceHealth, resourceHealth: {}, qualityMap: {},
    }, 5000);
    expect(ranked.map(r => r.candidate.sourceKey)).toEqual(['1080', '4k']);
    expect(ranked[0].sustainable).toBe(true);
    expect(ranked[1].sustainable).toBe(false);
    expect(ranked[0].decodedHeight).toBeUndefined();
  });

  it('does not claim sustainable playback from one short sample', () => {
    const result = rankCinemaDiscoveryRoutes([{
      sourceKey: 'one', vodId: 'x',
      multiPoint: { status: 'sampled' as const, mediaKind: 'range' as const,
        sampleCount: 1, sampledKbpsMin: 50000, decoded: false as const },
    }], { sourceHealth, resourceHealth: {}, qualityMap: {} }, 5000);
    expect(result[0].sustainable).toBeNull();
  });

  it('legacy ranking applies bottleneck stability and preserves user minimum-height guard', () => {
    const entries = [
      { sourceKey: 'unstable', vodId: 'a', mediaPlayable: true },
      { sourceKey: 'stable', vodId: 'b', mediaPlayable: true },
    ];
    const ranked = rankCinemaRoutes(entries, {
      sourceHealth: {
        unstable: make({ stallsPerHour: 8, throughputKbpsAvg: 12000 }),
        stable: make({ stallsPerHour: 0, throughputKbpsAvg: 8000 }),
      }, resourceHealth: {}, qualityMap: {
        'unstable:a': { from: 'play', height: 1080, timestamp: 5000 },
        'stable:b': { from: 'play', height: 1080, timestamp: 5000 },
      },
    }, { minimumHeight: 1080 }, 5000);
    expect(ranked.map(x => x.candidate.sourceKey)).toEqual(['stable', 'unstable']);
    expect(ranked.every(x => x.compatibility === 'supported')).toBe(true);
  });
});
