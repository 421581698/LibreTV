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
    this.activePlayback = 0;
    this.activePrefetch = 0;
  }
  acquire(priority: CinemaStreamRequestPriority): CinemaStreamTicket | null {
    const speculative = priority === 'prefetch';
    if (speculative && (this.activePlayback > 0 || this.activePrefetch >= this.prefetchLimit)) return null;
    const controller = new AbortController();
    const generation = this.generation;
    this.controllers.add(controller);
    if (speculative) ++this.activePrefetch;
    else ++this.activePlayback;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.controllers.delete(controller);
      if (generation !== this.generation) return;
      if (speculative) this.activePrefetch = Math.max(0, this.activePrefetch - 1);
      else this.activePlayback = Math.max(0, this.activePlayback - 1);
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
