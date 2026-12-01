/** A route suggestion is never sufficient evidence for automatic failover. */
export type CinemaRouteSwitchCause = 'user' | 'stall' | 'error' | 'probe' | 'startup' | 'automatic';
export interface CinemaRouteSwitchRequest {
  readonly cause: CinemaRouteSwitchCause;
  readonly from: string;
  readonly to: string;
  readonly sourceVerified: boolean;
  readonly episodeVerified: boolean;
  readonly qualityCompatible: boolean;
  /**
   * A user-enabled recovery policy is required before failure-driven switching.
   * Normal startup/probing must never silently change the selected media.
   */
  readonly automaticRecoveryEnabled?: boolean;
  /** The exact standby identity and real decoded playback must be ready. */
  readonly standbyReady?: boolean;
  /** Both source and destination have a verified match for the same title. */
  readonly titleVerified?: boolean;
  /** Verified consent/entitlement for the destination source, not a CMS claim. */
  readonly destinationAuthorized?: boolean;
  /** Explicit failure-only fallback when no decoded standby exists; never a 1s handoff claim. */
  readonly coldRecoveryApproved?: boolean;
  /** A real bounded media-segment probe succeeded for the target episode. */
  readonly segmentVerified?: boolean;
}
/**
 * Pure authorization gate: never initiates network I/O or player replacement.
 * Playback orchestration still needs to adopt a ready standby and verify
 * first decoded frame before claiming a <=1s failover.
 */
export function maySwitchCinemaRoute(request: CinemaRouteSwitchRequest): boolean {
  if (!request.to || request.from === request.to ||
      !request.sourceVerified || !request.episodeVerified || !request.qualityCompatible) return false;
  if (request.cause === 'user') return true;
  if (request.cause !== 'stall' && request.cause !== 'error') return false;
  return request.automaticRecoveryEnabled === true &&
    request.titleVerified === true &&
    request.destinationAuthorized === true &&
    (request.standbyReady === true ||
      (request.coldRecoveryApproved === true && request.segmentVerified === true));
}
