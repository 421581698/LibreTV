/**
 * V3.0.4 stream scheduling: active playback outranks all speculative work.
 * No source switching, ABR changes, new fetching API or media URL logging.
 * A generation bump invalidates obsolete asynchronous cache lookups.
 */
export type CinemaStreamRequestPriority = 'playback' | 'startup' | 'prefetch';
export interface CinemaStreamTicket {
  readonly generation: number;
  readonly signal: AbortSignal;
  readonly priority: CinemaStreamRequestPriority;
  current(): boolean;
  release(): void;
}
export class CinemaStreamingScheduler {
  private generation = 0;
  private readonly controllers = new Set<AbortController>();
  private activePlayback = 0;
  private activePrefetch = 0;
  private readonly speculativeControllers = new Set<AbortController>();
  private readonly speculativeWaiters = new Set<() => void>();
  constructor(private readonly prefetchLimit = 1) {}
  get currentGeneration(): number { return this.generation; }
  get hasActivePlayback(): boolean { return this.activePlayback > 0; }
  /**
   * On seeking or source changes invalidate every previous request ticket.
   * This does not alter the selected HLS rendition or reset the player.
   */
  invalidate(): void {
    ++this.generation;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    this.speculativeControllers.clear();
    this.activePlayback = 0;
    this.activePrefetch = 0;
  }
  /**
   * Wait for a spare speculative slot without reserving bandwidth or blocking
   * any playback request. Bounded by both timeout and the current run's AbortSignal.
   * A quick foreground fragment must not permanently discard the next warm segment.
   */
  waitForPrefetchSlot(signal: AbortSignal, timeoutMs = 2500): Promise<boolean> {
    if (signal.aborted) return Promise.resolve(false);
    if (this.activePlayback === 0 && this.activePrefetch < this.prefetchLimit) return Promise.resolve(true);
    return new Promise(resolve => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = (available: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        this.speculativeWaiters.delete(check);
        resolve(available);
      };
      const abort = () => done(false);
      const check = () => {
        if (signal.aborted) { done(false); return; }
        if (this.activePlayback === 0 && this.activePrefetch < this.prefetchLimit) done(true);
      };
      this.speculativeWaiters.add(check);
      signal.addEventListener('abort', abort, { once: true });
      timer = setTimeout(() => done(false), Math.max(0, Math.min(timeoutMs, 5000)));
      check();
    });
  }
  private notifySpeculativeWaiters(): void {
    if (this.activePlayback === 0 && this.activePrefetch < this.prefetchLimit)
      for (const notify of [...this.speculativeWaiters]) notify();
  }
  acquire(priority: CinemaStreamRequestPriority): CinemaStreamTicket | null {
    const speculative = priority === 'prefetch';
    if (speculative && (this.activePlayback > 0 || this.activePrefetch >= this.prefetchLimit)) return null;
    // Actual video fragment requests preempt speculative downloads. They
    // never change the HLS level or selected provider.
    if (!speculative) {
      for (const background of this.speculativeControllers) {
        background.abort();
        // A preempted ticket no longer owns a slot. Its late release must not
        // decrement a new speculative task acquired in this generation.
        this.controllers.delete(background);
      }
      this.speculativeControllers.clear();
      this.activePrefetch = 0;
    }
    const controller = new AbortController();
    if (speculative) this.speculativeControllers.add(controller);
    const generation = this.generation;
    this.controllers.add(controller);
    if (speculative) ++this.activePrefetch;
    else ++this.activePlayback;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const wasActive = this.controllers.delete(controller);
      const ownedPrefetchSlot = this.speculativeControllers.delete(controller);
      if (generation !== this.generation || !wasActive) return;
      if (speculative) {
        if (ownedPrefetchSlot) this.activePrefetch = Math.max(0, this.activePrefetch - 1);
      } else {
        this.activePlayback = Math.max(0, this.activePlayback - 1);
      }
      this.notifySpeculativeWaiters();
    };
    const ticket: CinemaStreamTicket = {
      generation, signal: controller.signal, priority,
      current: () => !released && !controller.signal.aborted && generation === this.generation,
      release,
    };
    return ticket;
  }
  dispose(): void { this.invalidate(); }
}

/** Shared only by the active iPad watch transport; classical pages do not use it. */
let activeCinemaStreamScheduler: CinemaStreamingScheduler | undefined;
export function getCinemaStreamingScheduler(): CinemaStreamingScheduler {
  activeCinemaStreamScheduler ??= new CinemaStreamingScheduler(1);
  return activeCinemaStreamScheduler;
}
