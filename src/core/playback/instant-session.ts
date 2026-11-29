'use client';

import { getMediaPlaybackKind } from '@/lib/media-playback';
import { validateSourceUrl } from '@/lib/utils';

/**
 * At most one native, unplayed media element is retained across detail -> watch.
 * Only an exact URL match can adopt it: a different provider/episode must never
 * receive the preloaded bytes or the identity of the previous selection.
 *
 * A normal ArtPlayer mount remains the fallback when preload is unavailable.
 */
interface WarmMediaSession {
  url: string;
  video: HTMLVideoElement;
  expires: ReturnType<typeof setTimeout>;
  handoff: boolean;
}
let session: WarmMediaSession | null = null;

function dispose() {
  const current = session;
  session = null;
  if (!current) return;
  clearTimeout(current.expires);
  current.video.pause();
  current.video.removeAttribute('src');
  current.video.load();
  current.video.remove();
}

/** Preload only media natively supported on this device, without autoplay. */
export function warmIpadMedia(url: string): boolean {
  if (typeof document === 'undefined' || typeof navigator === 'undefined' ||
      !validateSourceUrl(url) || document.visibilityState !== 'visible') return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return false;
  if (session?.url === url && !session.video.error) return true;
  dispose();

  const video = document.createElement('video');
  const kind = getMediaPlaybackKind(url);
  if (kind === 'unsupported' || (kind === 'hls' &&
      !video.canPlayType('application/vnd.apple.mpegurl') &&
      !video.canPlayType('application/x-mpegURL'))) return false;

  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('webkit-playsinline', '');
  video.setAttribute('disablepictureinpicture', '');
  video.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1';
  video.src = url;
  // Safari may defer preloading until user interaction; this is best-effort
  // and never bypasses its media/autoplay rules.
  document.body.appendChild(video);
  const entry: WarmMediaSession = {
    url, video, handoff: false,
    expires: setTimeout(() => { if (session === entry) dispose(); }, 45_000),
  };
  session = entry;
  video.addEventListener('error', () => { if (session === entry) dispose(); }, { once: true });
  video.load();
  return true;
}

/** Start a ready, muted native buffer synchronously from the Play gesture. */
export function beginIpadWarmPlayback(url: string): boolean {
  const active = session;
  if (!active || active.url !== url || active.video.error || active.video.readyState < 2) return false;
  // Never play sound underneath the detail page while the route transitions.
  active.video.muted = true;
  void active.video.play().catch(() => {
    // Safari can still require an on-screen gesture. The mounted player owns
    // the existing manual Play fallback; no hidden autoplay retry occurs.
  });
  return true;
}

/**
 * ArtPlayer's documented proxy option can use this exact pre-created element.
 * Moving it keeps the browser's native buffer rather than opening a new stream.
 */
export function takeIpadWarmMedia(url: string): HTMLVideoElement | null {
  if (!session || session.url !== url || session.video.error) return null;
  const current = session;
  session = null;
  clearTimeout(current.expires);
  current.video.remove();
  current.video.removeAttribute('style');
  current.video.removeAttribute('disablepictureinpicture');
  current.video.muted = false;
  current.video.dataset.libretvWarmUrl = url;
  return current.video;
}

/** Keep the selected channel alive only for an explicit Play -> watch transition. */
export function armIpadWarmHandoff(url: string): void {
  if (session?.url === url) session.handoff = true;
}

/** Leaving detail for Home/Search must not keep streaming unseen video. */
export function releaseIpadWarmMediaOnDetailLeave(): void {
  if (session && !session.handoff) dispose();
}

export function cancelIpadWarmMedia() { dispose(); }
