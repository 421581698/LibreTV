import { getMediaPlaybackKind } from '@/lib/media-playback';
import { isSafeStartupFetchUrl } from './startup-channel-manager';
import { isDistinctIpadEpisode, resolveIpadEpisodeUrl } from './episode-navigation';

/**
 * Pure, conservative gate for optional next-episode preparation.
 * Never speculate during startup, on a hidden tab, in data-saver mode,
 * or when the CMS repeats the current episode URL under a new index.
 */
export function selectIpadNextEpisodePrefetch(input: {
  episodes: readonly string[];
  currentIndex: number;
  currentUrl: string;
  position: number;
  duration: number;
  playing: boolean;
  autoplayNext: boolean;
  visible: boolean;
  saveData?: boolean;
  effectiveType?: string;
}): { url: string; index: number } | null {
  const { episodes, currentIndex, currentUrl, position, duration } = input;
  if (!input.playing || !input.autoplayNext || !input.visible || input.saveData ||
      /^(slow-)?2g$/.test(input.effectiveType ?? '') ||
      !Number.isSafeInteger(currentIndex) || currentIndex < 0 ||
      currentIndex >= episodes.length - 1 ||
      !Number.isFinite(position) || !Number.isFinite(duration) ||
      duration < 120 || position < 60 || position >= duration ||
      duration - position > Math.min(90, duration * 0.25)) return null;
  const index = currentIndex + 1;
  const url = resolveIpadEpisodeUrl(episodes, index);
  if (!url || !isDistinctIpadEpisode(episodes, index, currentIndex, currentUrl) ||
      getMediaPlaybackKind(url) !== 'hls' || !isSafeStartupFetchUrl(url)) return null;
  return { url, index };
}
