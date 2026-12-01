'use client';

import { getMediaPlaybackKind } from '@/lib/media-playback';
import { isSafeStartupFetchUrl } from './startup-channel-manager';

/**
 * One short-lived, muted NATIVE media decoder for an already verified alternative.
 * A manifest/fragment probe never establishes readiness: only the browser's
 * requestVideoFrameCallback with actual dimensions can mark a decoded standby.
 * This cannot transfer an hls.js MSE SourceBuffer or bypass iOS autoplay policy.
 */
interface DecodedStandby {
  readonly url: string;
  readonly video: HTMLVideoElement;
  readonly expiry: ReturnType<typeof setTimeout>;
  generation: number;
  targetPosition: number;
  framePosition: number;
  frameAt: number;
  preparing: boolean;
  deadline: ReturnType<typeof setTimeout> | null;
}
let standby: DecodedStandby | null = null;
let routeHandoff = false;
const LIFETIME_MS = 45_000;
const PRIME_DEADLINE_MS = 4_000;
const POSITION_TOLERANCE_SECONDS = 5;
const FRAME_FRESHNESS_MS = 12_000;

function dispose(): void {
  const old = standby;
  standby = null;
  routeHandoff = false;
  if (!old) return;
  clearTimeout(old.expiry);
  if (old.deadline) clearTimeout(old.deadline);
  old.generation++;
  try { old.video.pause(); } catch { /* already disposed */ }
  old.video.removeAttribute('src');
  try { old.video.load(); } catch { /* detached */ }
  old.video.remove();
}
export function cancelIpadDecodedStandby(): void { dispose(); }
export function armIpadDecodedStandbyHandoff(url: string): boolean {
  if (!standby || standby.url !== url || !ipadDecodedStandbyReady(url, standby.targetPosition)) return false;
  routeHandoff = true;
  return true;
}
/** A committed same-episode warm handoff survives only the outgoing route teardown. */
export function releaseIpadDecodedStandbyOnRouteLeave(): void {
  // CMS detail and asset checks can cause multiple route-effect teardowns.
  // Retain the committed decoder until exact destination use or 45s expiry.
  if (routeHandoff) return;
  dispose();
}
export function ipadDecodedStandbyReady(url: string, position: number): boolean {
  const current = standby;
  return Boolean(current && current.url === url && !current.video.error &&
    current.frameAt > 0 && Date.now() - current.frameAt < FRAME_FRESHNESS_MS &&
    current.video.readyState >= 2 && current.video.videoWidth > 0 &&
    current.video.videoHeight > 0 && Number.isFinite(position) &&
    Math.abs(current.framePosition - position) <= POSITION_TOLERANCE_SECONDS);
}

function prime(entry: DecodedStandby, position: number): void {
  if (entry.preparing || standby !== entry) return;
  const video = entry.video;
  if (!Number.isFinite(position) || position < 0 || video.error) return;
  entry.generation++;
  const generation = entry.generation;
  entry.preparing = true;
  entry.targetPosition = position;
  entry.frameAt = 0;
  const finish = () => {
    if (standby !== entry || entry.generation !== generation) return;
    entry.preparing = false;
    if (entry.deadline) clearTimeout(entry.deadline);
    entry.deadline = null;
    try { video.pause(); } catch { /* discarded */ }
  };
  entry.deadline = setTimeout(finish, PRIME_DEADLINE_MS);
  const begin = () => {
    if (standby !== entry || generation !== entry.generation) return;
    try {
      if (Number.isFinite(video.duration) && video.duration > position + 1 && position > 0)
        video.currentTime = position;
      video.requestVideoFrameCallback((_now, metadata) => {
        if (standby !== entry || generation !== entry.generation) return;
        if (video.videoWidth > 0 && video.videoHeight > 0 &&
            Number.isFinite(metadata.mediaTime) &&
            Math.abs(metadata.mediaTime - entry.targetPosition) <= POSITION_TOLERANCE_SECONDS) {
          entry.framePosition = metadata.mediaTime;
          entry.frameAt = Date.now();
        }
        finish();
      });
      void video.play().catch(finish);
    } catch { finish(); }
  };
  if (video.readyState >= 1) begin();
  else video.addEventListener('loadedmetadata', begin, { once: true });
}

/** Best effort: no second decoder unless native playback + actual frame callbacks exist. */
export function primeIpadDecodedStandby(url: string, position: number): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined' ||
      document.visibilityState !== 'visible' || !isSafeStartupFetchUrl(url) ||
      !Number.isFinite(position) || position < 0) return false;
  const conn = (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string}}).connection;
  if (conn?.saveData || /^(slow-)?2g$/.test(conn?.effectiveType ?? '')) return false;
  const kind = getMediaPlaybackKind(url);
  if (kind !== 'hls' && kind !== 'mp4') return false;
  if (standby && standby.url === url && !standby.video.error) {
    if (!standby.preparing && !ipadDecodedStandbyReady(url, position)) prime(standby, position);
    return true;
  }
  dispose();
  const video = document.createElement('video');
  if (typeof video.requestVideoFrameCallback !== 'function' ||
      (kind === 'hls' && !video.canPlayType('application/vnd.apple.mpegurl') &&
        !video.canPlayType('application/x-mpegURL')) ||
      (kind === 'mp4' && !video.canPlayType('video/mp4'))) return false;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1';
  document.body.appendChild(video);
  const entry: DecodedStandby = {
    url, video, generation: 0, targetPosition: position,
    framePosition: 0, frameAt: 0, preparing: false, deadline: null,
    expiry: setTimeout(() => { if (standby === entry) dispose(); }, LIFETIME_MS),
  };
  standby = entry;
  video.addEventListener('error', () => { if (standby === entry) dispose(); }, { once: true });
  video.src = url;
  prime(entry, position);
  video.load();
  return true;
}

/** The player gets the SAME decoded native element; never recreate its buffer. */
export function takeIpadDecodedStandby(url: string): HTMLVideoElement | null {
  const current = standby;
  if (!current || !ipadDecodedStandbyReady(url, current.targetPosition)) return null;
  standby = null;
  routeHandoff = false;
  clearTimeout(current.expiry);
  if (current.deadline) clearTimeout(current.deadline);
  current.generation++;
  const video = current.video;
  video.remove();
  video.removeAttribute('style');
  video.removeAttribute('disablepictureinpicture');
  video.muted = false;
  video.dataset.libretvWarmUrl = url;
  return video;
}
