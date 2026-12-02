/**
 * Exact-episode, in-memory evidence for a native predecoded iPad route takeover.
 * The deadline is an OBSERVATION target, never a timer-driven success.
 * No media URLs, credentials, audio samples or decoded frames are retained.
 */
export interface CinemaHandoffTransport {
  readonly episodeKey: string;
  readonly position: number;
  readonly playbackRate: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly requiredHeight: number;
}
export interface CinemaHandoffReport {
  readonly observedMs: number;
  readonly withinOneSecond: boolean;
  readonly playheadContinuous: boolean;
  readonly qualityRetained: boolean;
  readonly audioControlsRetained: boolean;
  readonly decodedWidth: number;
  readonly decodedHeight: number;
}
interface PendingHandoff { transport: CinemaHandoffTransport; startedAt: number }
let pending: PendingHandoff | null = null;
let lastReport: CinemaHandoffReport | null = null;
export function beginCinemaHandoff(transport: CinemaHandoffTransport, now = performance.now()): boolean {
  if (!transport.episodeKey || !Number.isFinite(now) ||
      !Number.isFinite(transport.position) || transport.position < 0 ||
      !Number.isFinite(transport.playbackRate) || transport.playbackRate < 0.25 || transport.playbackRate > 4 ||
      !Number.isFinite(transport.volume) || transport.volume < 0 || transport.volume > 1) return false;
  pending = { transport, startedAt: now };
  lastReport = null;
  return true;
}
export function peekCinemaHandoff(episodeKey: string): CinemaHandoffTransport | null {
  if (pending && performance.now() - pending.startedAt > 15_000) pending = null;
  return pending?.transport.episodeKey === episodeKey ? pending.transport : null;
}
export function confirmCinemaHandoff(episodeKey: string, actual: {
  position: number; decodedWidth: number; decodedHeight: number;
  playbackRate: number; volume: number; muted: boolean;
}, now = performance.now()): CinemaHandoffReport | null {
  const task = pending;
  if (!task || task.transport.episodeKey !== episodeKey) return null;
  pending = null;
  const elapsed = Math.max(0, now - task.startedAt);
  const t = task.transport;
  const playheadContinuous = Number.isFinite(actual.position) &&
    Math.abs(actual.position - t.position) <= 5;
  const decoded = Number.isFinite(actual.decodedWidth) && actual.decodedWidth > 0 &&
    Number.isFinite(actual.decodedHeight) && actual.decodedHeight > 0;
  const qualityRetained = decoded && (t.requiredHeight === 0 ||
    (t.requiredHeight === 1000 ? actual.decodedHeight >= 1000 && actual.decodedHeight <= 1150 :
      actual.decodedHeight >= 2000 && actual.decodedHeight <= 2304));
  const audioControlsRetained = Math.abs(actual.playbackRate - t.playbackRate) < 0.01 &&
    Math.abs(actual.volume - t.volume) < 0.02 && actual.muted === t.muted;
  lastReport = Object.freeze({
    observedMs: elapsed,
    withinOneSecond: decoded && elapsed <= 1000 && playheadContinuous && qualityRetained && audioControlsRetained,
    playheadContinuous, qualityRetained, audioControlsRetained,
    decodedWidth: actual.decodedWidth, decodedHeight: actual.decodedHeight,
  });
  return lastReport;
}
export function getCinemaHandoffReport(): CinemaHandoffReport | null { return lastReport; }
export function cancelCinemaHandoff(): void { pending = null; }
