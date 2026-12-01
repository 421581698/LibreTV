/** Keep persisted playheads within the media duration, including imported backups. */
export function boundedPlaybackPosition(position: number, duration: number): number {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || duration <= 0 || position <= 0) return 0;
  return Math.min(position, duration);
}
