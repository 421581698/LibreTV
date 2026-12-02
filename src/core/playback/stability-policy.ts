/** Transport-only adaptive buffering and bounded same-instance recovery. */
export function resolveStableBuffer(bitrateKbps: number, headroom: number, budgetBytes = 60_000_000) {
  const bitrate = Number.isFinite(bitrateKbps) && bitrateKbps > 0 ? bitrateKbps : 8000;
  const budget = Math.max(1, Math.floor(budgetBytes * 8 / (bitrate * 1000)));
  const target = headroom < 1.25 ? 90 : 45;
  return { maxBufferLength: Math.min(target, budget), maxMaxBufferLength: Math.min(120, budget) };
}

/**
 * Retry bursts can be rearmed only by real sustained playback progression,
 * not by a flurry of buffered fragments that may still leave the video stalled.
 * A hard lifetime cap prevents a repeatedly failing provider from looping.
 */
export class SameRouteRecovery {
  private attempts = 0;
  private totalAttempts = 0;
  private healthy = false;
  private progressAnchor: number | null = null;
  private stableSeconds = 0;
  constructor(private readonly maxBurst = 3, private readonly maxTotal = 6) {}
  next(): number | null {
    this.healthy = false;
    this.progressAnchor = null;
    this.stableSeconds = 0;
    if (this.attempts >= this.maxBurst || this.totalAttempts >= this.maxTotal) return null;
    const delay = 1000 * 2 ** this.attempts;
    this.attempts++;
    this.totalAttempts++;
    return delay;
  }
  buffered(): void { this.healthy = true; }
  progressed(position: number): void {
    if (!this.healthy || !Number.isFinite(position) || position < 0) return;
    if (this.progressAnchor !== null) {
      const delta = position - this.progressAnchor;
      // A seek, dropped timeupdate or rewind is NOT sustained smooth playback.
      if (delta > 0 && delta <= 2.5) this.stableSeconds += delta;
      else if (delta < 0 || delta > 2.5) this.stableSeconds = 0;
    }
    this.progressAnchor = position;
    if (this.stableSeconds >= 30) {
      this.attempts = 0;
      this.stableSeconds = 0;
    }
  }
  get exhausted(): boolean { return this.totalAttempts >= this.maxTotal || this.attempts >= this.maxBurst; }
}

/**
 * hls.js remains the ABR engine. This controller only places a temporary
 * *upper ceiling* when actual main-fragment throughput and forward buffer
 * prove a sustained problem. It never chooses a rendition for manual modes.
 */
export class CinemaAutoQualityGuard {
  private weakSamples = 0;
  private healthySamples = 0;
  private cap = -1;
  reset(): void { this.weakSamples = 0; this.healthySamples = 0; this.cap = -1; }
  observe(input: {
    levels: readonly { bitrate: number }[];
    throughputKbps: number;
    renditionKbps: number;
    bufferedAheadSeconds: number;
    waiting: boolean;
  }): number | null {
    const { levels, throughputKbps, renditionKbps, bufferedAheadSeconds, waiting } = input;
    if (!Number.isFinite(throughputKbps) || throughputKbps <= 0 ||
      !Number.isFinite(renditionKbps) || renditionKbps <= 0 ||
      !Number.isFinite(bufferedAheadSeconds) || bufferedAheadSeconds < 0 ||
      levels.length < 2 || levels.some(level => !Number.isFinite(level.bitrate) || level.bitrate <= 0)) return null;
    const weak = throughputKbps < renditionKbps * 1.2 && (bufferedAheadSeconds < 10 || waiting);
    if (weak) { this.weakSamples++; this.healthySamples = 0; }
    else {
      this.weakSamples = 0;
      this.healthySamples = throughputKbps > renditionKbps * 1.5 &&
        bufferedAheadSeconds >= 15 && !waiting ? this.healthySamples + 1 : 0;
    }
    if (this.weakSamples >= 2) {
      const safeBps = throughputKbps * 1000 * 0.8;
      const eligible = levels.map((level, index) => ({ index, bitrate: level.bitrate }))
        .filter(level => level.bitrate <= safeBps);
      const next = eligible.length ? eligible[eligible.length - 1].index : 0;
      // Never tighten a cap from an unrelated alternate; only hls.js auto mode calls us.
      if (this.cap !== next) { this.cap = next; return next; }
    }
    if (this.cap >= 0 && this.healthySamples >= 3) {
      this.cap = -1;
      this.healthySamples = 0;
      return -1;
    }
    return null;
  }
}
export function matchesPinnedLevel(expected: number, actual: number): boolean {
  return expected >= 0 && actual === expected;
}
