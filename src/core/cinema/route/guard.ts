/** A recommendation is not consent: no silent provider, rendition or episode switch. */
export type CinemaRouteSwitchCause = 'user' | 'stall' | 'error' | 'probe' | 'startup' | 'automatic';
export interface CinemaRouteSwitchRequest {
  readonly cause: CinemaRouteSwitchCause;
  readonly from: string;
  readonly to: string;
  readonly sourceVerified: boolean;
  readonly episodeVerified: boolean;
  readonly qualityCompatible: boolean;
}
export function maySwitchCinemaRoute(request: CinemaRouteSwitchRequest): boolean {
  return request.cause === 'user' && Boolean(request.to) && request.from !== request.to &&
    request.sourceVerified && request.episodeVerified && request.qualityCompatible;
}
