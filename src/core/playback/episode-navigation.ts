/**
 * iPad Cinema must not silently play another episode when a provider returns a
 * stale direct URL or an out-of-range episode index. A URL is not an episode
 * identity; a duplicate URL cannot prove that a next episode exists.
 */
export function resolveIpadEpisodeUrl(
  episodes: readonly string[],
  index: number,
  directUrl = '',
): string {
  if (!Number.isSafeInteger(index) || index < 0) return '';
  if (episodes.length > 0) {
    if (index >= episodes.length) return '';
    const url = episodes[index] || '';
    // Identical provider URLs for two episode identities cannot prove that a
    // different episode is being played. Reject them on direct links as well.
    if (url && episodes.indexOf(url) !== index) return '';
    return url;
  }
  return index === 0 ? directUrl : '';
}

export function isDistinctIpadEpisode(
  episodes: readonly string[],
  nextIndex: number,
  currentIndex: number,
  currentUrl: string,
  directUrl = '',
): boolean {
  const nextUrl = resolveIpadEpisodeUrl(episodes, nextIndex, directUrl);
  if (!nextUrl) return false;
  // Re-selecting the current episode is permitted; switching to an unrelated
  // episode ID backed by identical bytes would silently replay the wrong item.
  return nextIndex === currentIndex || nextUrl !== currentUrl;
}
