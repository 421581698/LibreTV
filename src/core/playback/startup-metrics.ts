'use client';

/** Duration begins at the actual user Play activation, not at route navigation. */
let clickedAt: number | null = null;

export function markIpadPlayClick(): void {
  if (typeof performance !== 'undefined') clickedAt = performance.now();
}

/** Native decoded-frame callback. V3.0.4 stable-network target: <3s, not a guarantee. */
export function observeIpadFirstFrame(video: HTMLVideoElement, onObserved?: (elapsedMs: number) => void): () => void {
  const start = clickedAt;
  if (start === null || typeof performance === 'undefined') return () => {};
  let disposed = false;
  let frameId: number | undefined;
  const complete = () => {
    if (disposed || clickedAt !== start) return;
    clickedAt = null;
    const elapsedMs = Math.round(Math.max(0, performance.now() - start));
    onObserved?.(elapsedMs);
    try {
      sessionStorage.setItem('libretv:ipad:last-first-frame-ms', String(elapsedMs));
      window.dispatchEvent(new CustomEvent('libretv:ipad-first-frame', {
        detail: { elapsedMs, withinTarget: elapsedMs < 3000, measured: 'decoded-video-frame' },
      }));
    } catch { /* Private browsing/storage errors must not affect playback. */ }
    console.info('[libretv:ipad] first decoded frame', elapsedMs, 'ms');
  };
  if (typeof video.requestVideoFrameCallback === 'function') {
    frameId = video.requestVideoFrameCallback(() => complete());
  }
  // No fabricated timing: browsers lacking decoded-frame callbacks remain
  // unmeasured rather than counting 'playing' as a rendered frame.
  return () => {
    disposed = true;
    if (frameId !== undefined && typeof video.cancelVideoFrameCallback === 'function')
      video.cancelVideoFrameCallback(frameId);
  };
}
