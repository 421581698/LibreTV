/**
 * Cinema Engine 3.0 / Phase 02: pure state transitions.
 * These states describe actual media events; they do not authorize changes
 * to rendition, source/provider, DRM, Dolby output, or casting transport.
 */
export type CinemaPlaybackStatus =
  | 'initializing' | 'resolving' | 'buffering' | 'playing'
  | 'paused' | 'seeking' | 'recovering' | 'switching'
  | 'casting' | 'ended' | 'error' | 'destroyed';

export type CinemaPlaybackEvent =
  | 'resolve' | 'load' | 'play-request' | 'playing' | 'pause'
  | 'waiting' | 'seek-start' | 'seek-end' | 'recover'
  | 'switch' | 'cast' | 'end' | 'fail' | 'destroy';

/** Destroy is terminal; native events arriving after teardown are ignored. */
export function transitionCinemaPlayback(
  previous: CinemaPlaybackStatus,
  event: CinemaPlaybackEvent,
  pausedAfterSeek = false,
): CinemaPlaybackStatus {
  if (previous === 'destroyed') return 'destroyed';
  switch (event) {
    case 'destroy': return 'destroyed';
    case 'resolve': return 'resolving';
    case 'load': return 'buffering';
    case 'play-request': return 'buffering';
    case 'playing': return 'playing';
    case 'pause': return previous === 'ended' ? 'ended' : 'paused';
    case 'waiting': return previous === 'paused' || previous === 'ended' ? previous : 'buffering';
    case 'seek-start': return 'seeking';
    case 'seek-end': return pausedAfterSeek ? 'paused' : 'buffering';
    case 'recover': return 'recovering';
    case 'switch': return 'switching';
    case 'cast': return 'casting';
    case 'end': return 'ended';
    case 'fail': return 'error';
  }
}
