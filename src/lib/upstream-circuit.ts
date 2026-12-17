/**
 * Process-local circuit breaker for a single cross-border upstream.
 *
 * Scope and honest limits:
 * - It is NOT a distributed quota and NOT a second data source. Each server
 *   instance only remembers the real failures it observed itself.
 * - It never invents data: an open circuit makes the caller fail fast so the
 *   route can serve its own existing stale cache, bridge or error page instead
 *   of stacking more cross-border timeouts onto the first screen.
 * - Only transport faults and provider backpressure (429 / 5xx) count as
 *   failures. Caller errors (400/401/404, invalid payload) never open it.
 * - While open, one probe is allowed per cooldown window (half-open). A probe
 *   that fails again doubles the cooldown up to a hard ceiling.
 */

export type CircuitPhase = 'closed' | 'open' | 'half-open';

export interface CircuitOptions {
  /** Consecutive transport failures that open the circuit. */
  threshold?: number;
  /** First cooldown window; doubles while failures continue. */
  baseCooldownMs?: number;
  /** Hard ceiling for the cooldown window. */
  maxCooldownMs?: number;
}

export class UpstreamCircuit {
  private consecutiveFailures = 0;
  private openUntil = 0;
  private cooldownMs: number;
  private probeInFlight = false;
  private readonly threshold: number;
  private readonly baseCooldownMs: number;
  private readonly maxCooldownMs: number;

  constructor(readonly name: string, options: CircuitOptions = {}) {
    this.threshold = Math.max(1, options.threshold ?? 3);
    this.baseCooldownMs = Math.max(1, options.baseCooldownMs ?? 30_000);
    this.maxCooldownMs = Math.max(this.baseCooldownMs, options.maxCooldownMs ?? 5 * 60_000);
    this.cooldownMs = this.baseCooldownMs;
  }

  phase(now = Date.now()): CircuitPhase {
    if (this.consecutiveFailures < this.threshold) return 'closed';
    return now < this.openUntil ? 'open' : 'half-open';
  }

  /** False means: do not dial out, fail fast with the circuit's own cooldown. */
  allow(now = Date.now()): boolean {
    const phase = this.phase(now);
    if (phase === 'open') return false;
    if (phase === 'closed') return true;
    // half-open: exactly one probe at a time, so a dead upstream is not
    // re-flooded by every concurrent request the moment the window expires.
    if (this.probeInFlight) return false;
    this.probeInFlight = true;
    return true;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntil = 0;
    this.cooldownMs = this.baseCooldownMs;
    this.probeInFlight = false;
  }

  recordFailure(now = Date.now()): void {
    this.probeInFlight = false;
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures < this.threshold) return;
    // Doubling only after the circuit has already opened keeps the first
    // cooldown at baseCooldownMs instead of 2x.
    if (this.openUntil !== 0) {
      this.cooldownMs = Math.min(this.maxCooldownMs, this.cooldownMs * 2);
    }
    this.openUntil = now + this.cooldownMs;
  }

  /** Whole seconds remaining in the current cooldown, for Retry-After. */
  retryAfterSeconds(now = Date.now()): number {
    return Math.max(1, Math.ceil((this.openUntil - now) / 1000));
  }
}

/** Native TMDB API. In mainland China api.themoviedb.org is not reachable, so
 * three consecutive transport faults already justify failing fast to the
 * existing bridge/stale path instead of repeating 8s timeouts on first screen. */
export const nativeTmdbCircuit = new UpstreamCircuit('tmdb-native', {
  threshold: 3,
  baseCooldownMs: 30_000,
  maxCooldownMs: 5 * 60_000,
});
