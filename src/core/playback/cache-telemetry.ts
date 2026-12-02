/**
 * Ephemeral per-page playback cache accounting. Never stores URLs, tokens,
 * source IDs or media bytes. Validated fragment responses only.
 */
export interface CinemaCacheMetrics {
  readonly hits: number;
  readonly misses: number;
  readonly requests: number;
  readonly hitRate: number;
  readonly startupHits: number;
  readonly persistentHits: number;
}
let hits = 0;
let misses = 0;
let startupHits = 0;
let persistentHits = 0;
export function resetCinemaCacheMetrics(): void {
  hits = 0;
  misses = 0;
  startupHits = 0;
  persistentHits = 0;
}
export function recordCinemaCacheProbe(kind: 'startup' | 'persistent' | 'miss'): void {
  // Avoid eventually overflowing integer counters on always-on playback.
  if (hits + misses >= 1_000_000) resetCinemaCacheMetrics();
  if (kind === 'miss') misses++;
  else {
    hits++;
    if (kind === 'startup') startupHits++;
    else persistentHits++;
  }
}
export function getCinemaCacheMetrics(): CinemaCacheMetrics {
  const requests = hits + misses;
  return Object.freeze({ hits, misses, requests,
    hitRate: requests ? hits / requests : 0, startupHits, persistentHits });
}
