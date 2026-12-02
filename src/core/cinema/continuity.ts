import type { CinemaPlaybackController } from './cinema-controller';

/** State snapshot only; never auto-applies seek or crosses provider identities. */
export interface CinemaContinuitySnapshot {
  readonly sessionKey: string;
  readonly position: number;
  readonly playbackRate: number;
  readonly wasPlaying: boolean;
}

export function captureCinemaContinuity(
  controller: CinemaPlaybackController,
): CinemaContinuitySnapshot | null {
  const snapshot = controller.getSnapshot();
  if (snapshot.status === 'destroyed' || snapshot.status === 'error' || !snapshot.sessionKey) return null;
  return Object.freeze({
    sessionKey: snapshot.sessionKey,
    position: snapshot.currentTime,
    playbackRate: snapshot.playbackRate,
    wasPlaying: snapshot.isPlaying,
  });
}

export function isCinemaContinuityCompatible(
  snapshot: CinemaContinuitySnapshot,
  destinationSessionKey: string,
): boolean {
  return Boolean(destinationSessionKey && snapshot.sessionKey === destinationSessionKey &&
    Number.isFinite(snapshot.position) && snapshot.position >= 0 &&
    Number.isFinite(snapshot.playbackRate) && snapshot.playbackRate >= 0.25 &&
    snapshot.playbackRate <= 4);
}
