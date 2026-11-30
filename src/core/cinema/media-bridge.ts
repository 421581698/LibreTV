import type { CinemaPlaybackController } from './cinema-controller';

/**
 * Watch route's iPad-only observer. ArtPlayer can replace <video> on recovery,
 * native HLS handoff, or the NativeCinemaFallback boundary.
 * This bridge observes, but never creates a second player or downloads media.
 */
export function bindCinemaMediaBridge(
  frame: ParentNode,
  controller: CinemaPlaybackController,
): () => void {
  const sync = () => controller.attach(frame.querySelector('video'));
  const observer = new MutationObserver(sync);
  observer.observe(frame as Node, { childList: true, subtree: true });
  sync();
  return () => {
    observer.disconnect();
    controller.attach(null);
  };
}
