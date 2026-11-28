import type { SearchResultItem } from './types';

/** Conservative normalization: never erase digits that may belong to an actual title. */
export function normalizeMovieTitle(value: string): string {
  let title = value.normalize('NFKC').toLocaleLowerCase().trim();
  // Remove only recognizable *trailing* release/encoding labels, not an
  // internal number such as the 2049 in "Blade Runner 2049".
  title = title.replace(/(?:[\s_-]+(?:2160p|1080p|720p|4k|uhd|web-?dl|blu-?ray|bluray|正片|中字|国语|粤语|英语|hd))+$/giu, '');
  title = title.replace(/(?:\s+|[（(\[【])(?:19|20)\d{2}[）)\]】]?\s*$/u, '');
  return title.replace(/[\s\p{P}\p{S}\p{Z}]+/gu, '');
}

/**
 * Aliases are title strings supplied by the *same identified work* in trusted
 * catalogue metadata (TMDB translations / original title, Bangumi names).
 * No title-specific exception dictionary, fuzzy substring or guessed sequel.
 */
export function getMovieSearchTerms(title: string, aliases: readonly string[] = []): string[] {
  const seen = new Set<string>();
  return [title, ...aliases].filter((term) => {
    const normalized = normalizeMovieTitle(term);
    if (!normalized || term.length > 160 || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  }).slice(0, 12);
}

export function matchesMovieTitle(expected: string, actual: string, aliases: readonly string[] = []): boolean {
  const normalized = normalizeMovieTitle(actual);
  return Boolean(normalized) && getMovieSearchTerms(expected, aliases)
    .some((title) => normalizeMovieTitle(title) === normalized);
}

export function findMovieMatch(
  title: string,
  items: SearchResultItem[],
  aliases: readonly string[] = [],
): SearchResultItem | undefined {
  return items.find((item) => matchesMovieTitle(title, item.name, aliases));
}
