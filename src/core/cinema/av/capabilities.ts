/**
 * Cinema Stage 08 — browser capability evidence, not a software codec.
 *
 * A canPlayType() declaration is never proof that a stream decoded, that the
 * selected rendition is HDR, or that the speaker/display emitted Dolby.
 * Keep this layer pure so native Safari, hls.js and verified WebCodecs paths
 * can share the same conservative contract without touching classic /watch.
 */
export type CodecProbe = 'probably' | 'maybe' | 'unsupported' | 'unknown';
export type CinemaHdrFormat = 'hdr10' | 'hdr10Plus' | 'hlg';
export type CinemaOutputEvidence = 'unverified';

export interface CinemaAvCapabilities {
  h264: CodecProbe;
  hevc: CodecProbe;
  av1: CodecProbe;
  vp9: CodecProbe;
  aac: CodecProbe;
  ac3: CodecProbe;
  eac3: CodecProbe;
  flac: CodecProbe;
  opus: CodecProbe;
  /** Legacy display matchMedia hint; not a stream or output verdict. */
  hdrDisplayHint: boolean | null;
  /** Browser format/stream hints alone do not certify HDR output. */
  hdr10Output: CinemaOutputEvidence;
  hdr10PlusOutput: CinemaOutputEvidence;
  hlgOutput: CinemaOutputEvidence;
  decodedVideoWidth: number;
  decodedVideoHeight: number;
  dolbyVisionOutput: CinemaOutputEvidence;
  dolbyAtmosOutput: CinemaOutputEvidence;
  dolbyAudioOutput: CinemaOutputEvidence;
}

/** Probe several legal containers without treating one unsupported container as a codec failure. */
export function probeCinemaCodec(
  canPlayType: (type: string) => string,
  mimeCandidates: readonly string[],
): CodecProbe {
  let maybe = false;
  let unsupported = 0;
  for (const mime of mimeCandidates) {
    try {
      const value = canPlayType(mime);
      if (value === 'probably') return 'probably';
      if (value === 'maybe') maybe = true;
      else if (value === '') unsupported++;
    } catch {
      // A throwing browser API proves nothing about the underlying codec.
    }
  }
  if (maybe) return 'maybe';
  return unsupported === mimeCandidates.length ? 'unsupported' : 'unknown';
}

const CODEC_MIME = {
  h264: ['video/mp4; codecs="avc1.42E01E"'],
  hevc: ['video/mp4; codecs="hvc1.1.6.L93.B0"'],
  av1: ['video/mp4; codecs="av01.0.08M.08"', 'video/webm; codecs="av01.0.08M.08"'],
  vp9: ['video/webm; codecs="vp09.00.10.08"', 'video/mp4; codecs="vp09.00.10.08"'],
  aac: ['audio/mp4; codecs="mp4a.40.2"', 'audio/aac'],
  ac3: ['audio/mp4; codecs="ac-3"'],
  eac3: ['audio/mp4; codecs="ec-3"'],
  flac: ['audio/flac', 'audio/ogg; codecs="flac"'],
  opus: ['audio/webm; codecs="opus"', 'audio/ogg; codecs="opus"'],
} as const;

function safeDecodedDimension(value: number | undefined): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 16384
    ? value : 0;
}

/** Probe without network requests, playback, DRM bypass or undocumented Safari APIs. */
export function inspectCinemaAvCapabilities(
  canPlayType: (type: string) => string,
  dimensions?: { width: number; height: number },
  hdrDisplayHint: boolean | null = null,
): CinemaAvCapabilities {
  return {
    h264: probeCinemaCodec(canPlayType, CODEC_MIME.h264),
    hevc: probeCinemaCodec(canPlayType, CODEC_MIME.hevc),
    av1: probeCinemaCodec(canPlayType, CODEC_MIME.av1),
    vp9: probeCinemaCodec(canPlayType, CODEC_MIME.vp9),
    aac: probeCinemaCodec(canPlayType, CODEC_MIME.aac),
    ac3: probeCinemaCodec(canPlayType, CODEC_MIME.ac3),
    eac3: probeCinemaCodec(canPlayType, CODEC_MIME.eac3),
    flac: probeCinemaCodec(canPlayType, CODEC_MIME.flac),
    opus: probeCinemaCodec(canPlayType, CODEC_MIME.opus),
    hdrDisplayHint: typeof hdrDisplayHint === 'boolean' ? hdrDisplayHint : null,
    hdr10Output: 'unverified',
    hdr10PlusOutput: 'unverified',
    hlgOutput: 'unverified',
    decodedVideoWidth: safeDecodedDimension(dimensions?.width),
    decodedVideoHeight: safeDecodedDimension(dimensions?.height),
    dolbyVisionOutput: 'unverified',
    dolbyAtmosOutput: 'unverified',
    dolbyAudioOutput: 'unverified',
  };
}

/** Read only standard browser capability signals, safely on iPad Safari or SSR. */
export function inspectCinemaBrowserCapabilities(
  video: Pick<HTMLVideoElement, 'canPlayType' | 'videoWidth' | 'videoHeight'> | null,
  matchMedia?: (query: string) => { matches: boolean },
): CinemaAvCapabilities {
  let hdrDisplayHint: boolean | null = null;
  try {
    if (matchMedia) hdrDisplayHint = Boolean(matchMedia('(dynamic-range: high)').matches);
  } catch { /* unavailable matchMedia must not claim HDR support */ }
  return inspectCinemaAvCapabilities(
    type => video?.canPlayType(type) ?? 'unknown',
    { width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0 },
    hdrDisplayHint,
  );
}
