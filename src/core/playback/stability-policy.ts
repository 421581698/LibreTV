/** Transport-only adaptive buffering and bounded same-instance recovery. */
export function resolveStableBuffer(bitrateKbps: number, headroom: number, budgetBytes = 60_000_000) {
  const bitrate = Number.isFinite(bitrateKbps) && bitrateKbps > 0 ? bitrateKbps : 8000;
  const budget = Math.max(1, Math.floor(budgetBytes * 8 / (bitrate * 1000)));
  const target = headroom < 1.25 ? 90 : 45;
  return { maxBufferLength: Math.min(target, budget), maxMaxBufferLength: Math.min(120, budget) };
}
export class SameRouteRecovery {
  private attempts = 0;
  private healthy = 0;
  next(): number | null {
    this.healthy = 0;
    if (this.attempts >= 3) return null;
    return 1000 * 2 ** this.attempts++;
  }
  buffered(): void { if (++this.healthy >= 3) { this.attempts = 0; this.healthy = 0; } }
}
export function matchesPinnedLevel(expected: number, actual: number): boolean {
  return expected >= 0 && actual === expected;
}
