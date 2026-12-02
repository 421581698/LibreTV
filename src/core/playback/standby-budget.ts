/**
 * A standby decoder is speculative and can compete with the foreground video.
 * Start it only after the foreground has actually decoded and buffered enough
 * media to survive a short additional network read. No user-visible UI.
 */
export interface CinemaStandbySnapshot {
  playing: boolean;
  visible: boolean;
  saveData?: boolean;
  effectiveType?: string;
  decodedHeight: number;
  position: number;
  bufferedAhead: number;
  audioCompatible: boolean;
}
export function canWarmCinemaStandby(snapshot: CinemaStandbySnapshot): boolean {
  return snapshot.playing && snapshot.visible && snapshot.audioCompatible &&
    !snapshot.saveData && !/^(slow-)?2g$/.test(snapshot.effectiveType ?? '') &&
    Number.isFinite(snapshot.decodedHeight) && snapshot.decodedHeight > 0 &&
    Number.isFinite(snapshot.position) && snapshot.position >= 8 &&
    Number.isFinite(snapshot.bufferedAhead) && snapshot.bufferedAhead >= 12;
}

/** Browser buffer time ranges are media-specific; a noncontiguous future range
 * must not be counted as playable buffer at the current time. */
export function cinemaBufferAhead(video: Pick<HTMLVideoElement, 'buffered' | 'currentTime'>): number {
  try {
    for (let i = 0; i < video.buffered.length; i++) {
      const from = video.buffered.start(i);
      const to = video.buffered.end(i);
      if (from <= video.currentTime && video.currentTime <= to)
        return Math.max(0, to - video.currentTime);
    }
  } catch { /* media element may be transitioning to a new source */ }
  return 0;
}
