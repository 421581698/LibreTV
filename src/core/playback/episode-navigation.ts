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

/**
 * CMS episode lists may be reordered across providers. Use only explicit,
 * unambiguous numbered labels to remap a known episode, never title similarity
 * or a duplicate URL. If no numeric provenance exists, keep legacy index.
 */
function numberedEpisode(label: string | undefined): { season?: number; episode: number } | undefined {
  if (!label) return undefined;
  const normalized = label.normalize('NFKC').trim().replace(/\s+/g, '').toLowerCase();
  const season = /^s0*(\d{1,2})e0*(\d{1,3})(?:[^\d].*)?$/.exec(normalized);
  if (season) return { season: Number(season[1]), episode: Number(season[2]) };
  const ordinary = /^(?:第)?0*(\d{1,3})(?:集|话|期|ep|episode)?(?:[：:-].*)?$/.exec(normalized)
    ?? /^(?:ep(?:isode)?|e)0*(\d{1,3})(?:[^\d].*)?$/.exec(normalized);
  return ordinary ? { episode: Number(ordinary[1]) } : undefined;
}

export function resolveIpadCrossSourceEpisodeIndex(
  episodes: readonly string[],
  items: readonly { title: string; url: string; episodeName?: string }[] | undefined,
  requestedIndex: number,
  expectedLabel?: string,
): number {
  const expected = numberedEpisode(expectedLabel);
  if (!expected || !items?.length) return requestedIndex;
  const candidates: number[] = [];
  let anyNumbered = false;
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (episodes[index] !== item.url) continue;
    const actual = numberedEpisode(item.title) ?? numberedEpisode(item.episodeName);
    if (!actual) continue;
    anyNumbered = true;
    if (actual.episode === expected.episode &&
      (expected.season === undefined || actual.season === expected.season)) {
      candidates.push(index);
    }
  }
  // Two plausible matching episodes (often multiple seasons) are ambiguous.
  return anyNumbered ? (candidates.length === 1 ? candidates[0] : -1) : requestedIndex;
}
