/**
 * Streaming transport constraints: preserve user-selected picture quality.
 * Configures bytes in flight, not HLS rendition or source selection.
 */
export interface CinemaStreamingNetwork {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
  readonly downlink?: number;
  readonly rtt?: number;
}
export interface CinemaStreamingPolicy {
  readonly prefetchSegments: number;
  readonly startupMaxWaitMs: number;
  readonly maxSegmentBytes: number;
  readonly maxBufferLength: number;
  readonly maxMaxBufferLength: number;
  readonly maxBufferSize: number;
}
export function resolveCinemaStreamingPolicy(connection?: CinemaStreamingNetwork): CinemaStreamingPolicy {
  const constrained = connection?.saveData === true || /^(slow-)?2g$/.test(connection?.effectiveType ?? '');
  const unstable = connection?.effectiveType === '3g' ||
    (typeof connection?.downlink === 'number' && connection.downlink < 2) ||
    (typeof connection?.rtt === 'number' && connection.rtt > 500);
  if (constrained) return {
    prefetchSegments: 0, startupMaxWaitMs: 0, maxSegmentBytes: 0,
    maxBufferLength: 10, maxMaxBufferLength: 20, maxBufferSize: 16_000_000,
  };
  if (unstable) return {
    prefetchSegments: 1, startupMaxWaitMs: 60, maxSegmentBytes: 4 * 1024 * 1024,
    maxBufferLength: 16, maxMaxBufferLength: 30, maxBufferSize: 32_000_000,
  };
  return {
    prefetchSegments: 2, startupMaxWaitMs: 80, maxSegmentBytes: 4 * 1024 * 1024,
    maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 60_000_000,
  };
}
export function cinemaThroughputHeadroom(downloadKbps: number, mediaKbps: number): number | null {
  if (!Number.isFinite(downloadKbps) || !Number.isFinite(mediaKbps) ||
    downloadKbps <= 0 || mediaKbps <= 0) return null;
  return downloadKbps / mediaKbps;
}
export function cinemaIsSustainable(downloadKbps: number, mediaKbps: number): boolean | null {
  const headroom = cinemaThroughputHeadroom(downloadKbps, mediaKbps);
  return headroom === null ? null : headroom >= 1.25;
}
