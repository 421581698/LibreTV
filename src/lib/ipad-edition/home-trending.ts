import type { DoubanItem } from '@/lib/types';

export interface TrendingCandidate extends DoubanItem {
  voteCount?: number;
}

/**
 * Merge independently ranked, current regional and worldwide lists.
 * Rank provides the main heat signal; a well-supported rating only breaks
 * near-ties. This intentionally does not assert that TMDB votes are Douban votes.
 */
export function rankTrendingCandidates(items: TrendingCandidate[]): TrendingCandidate[] {
  return items
    .map((item, index) => ({
      item,
      score: (items.length - index) * 10 +
        Math.min(10, Math.max(0, Number(item.rating) || 0)) * 2 +
        Math.log10(Math.max(0, item.voteCount ?? 0) + 1) * 3,
    }))
    .sort((a, b) => b.score - a.score)
    .map(({ item }) => item);
}

export function combineRegionalTrending(
  globalItems: TrendingCandidate[],
  regionalItems: TrendingCandidate[],
  limit = 30,
): DoubanItem[] {
  const valid = (item: TrendingCandidate) =>
    Boolean(item.id?.trim() && item.title?.trim() && item.cover?.trim());
  const worldwide = rankTrendingCandidates(globalItems.filter(valid));
  const regional = rankTrendingCandidates(regionalItems.filter(valid));
  const results: DoubanItem[] = [];
  const seen = new Set<string>();
  let worldIndex = 0;
  let regionIndex = 0;

  const take = (list: TrendingCandidate[], index: number): number => {
    while (index < list.length) {
      const item = list[index++];
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      // The existing poster rendering contract uses the TMDB artwork unchanged.
      results.push({ provider: 'tmdb', id: item.id, title: item.title, cover: item.cover,
        ...(item.backdrop ? { backdrop: item.backdrop } : {}),
        ...(item.coverHdr ? { coverHdr: item.coverHdr } : {}),
        ...(item.rating ? { rating: item.rating } : {}),
        ...(item.isTv ? { isTv: true } : {}),
        ...(item.releaseDate ? { releaseDate: item.releaseDate } : {}),
        ...(item.releaseRegion ? { releaseRegion: item.releaseRegion } : {}) });
      break;
    }
    return index;
  };

  while (results.length < limit && (regionIndex < regional.length || worldIndex < worldwide.length)) {
    const before = results.length;
    // Chinese-language regional discoveries are surfaced alongside live
    // worldwide trends, not hard-coded or substituted for global candidates.
    for (let i = 0; i < 2 && results.length < limit; i++) {
      regionIndex = take(regional, regionIndex);
    }
    if (results.length < limit) worldIndex = take(worldwide, worldIndex);
    if (results.length === before) break;
  }
  return results;
}
