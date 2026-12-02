/**
 * Media commands never queue behind an unresolved play() promise.
 * Instead a monotonically increasing token invalidates stale completions.
 * pause(), episode changes, attach/detach and dispose must invalidate it.
 */
export class CinemaCommandScheduler {
  private version = 0;
  issue(): number { return ++this.version; }
  invalidate(): void { this.version++; }
  isCurrent(token: number): boolean { return token === this.version; }
}
