import type { CinemaPlaybackController } from './cinema-controller';

/** Structural subset of the existing PlayerSkipApi, without importing UI code. */
export interface CinemaPlayerTransport {
  getCurrentTime(): number;
  getDuration(): number;
  seek(seconds: number): void;
  pause(): void;
  isPaused(): boolean;
  getPlaybackRate(): number;
  setPlaybackRate(rate: number): void;
}

/**
 * Keep legacy ArtPlayer/NativeFallback responsible for read-only media
 * measurements while all iPad user write commands share one controller.
 * The existing legacy API remains the fallback until a real media node binds.
 */
export function adaptCinemaPlayerTransport<T extends CinemaPlayerTransport>(
  transport: T,
  currentController: () => CinemaPlaybackController | null,
): T {
  return {
    ...transport,
    seek: (seconds: number) => {
      const controller = currentController();
      if (controller?.hasMedia) controller.seek(seconds);
      else transport.seek(seconds);
    },
    pause: () => {
      const controller = currentController();
      if (controller?.hasMedia) controller.pause();
      else transport.pause();
    },
    setPlaybackRate: (rate: number) => {
      const controller = currentController();
      if (controller?.hasMedia) controller.setRate(rate);
      else transport.setPlaybackRate(rate);
    },
  };
}
