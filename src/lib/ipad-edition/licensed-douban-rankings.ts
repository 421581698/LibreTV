import type { DoubanItem } from '@/lib/types';
import { fetchUpstream } from '@/lib/fetch-utils';

/**
 * Optional, operator-licensed ranking feed, never a Douban scraper.
 * The owner must confirm rights to the rankings, their reuse and refresh.
 * TMDB identities must be explicitly mapped by the licensed feed; titles
 * are never guessed into identities.
 */
export interface LicensedRank {
  tmdbId: string;
  rank: number;
  rating?: number;
  votes?: number;
}
export interface LicensedRankings {
  updatedAt: string;
  movies: LicensedRank[];
  series: LicensedRank[];
}

function parseRanks(value: unknown): LicensedRank[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const result: LicensedRank[] = [];
  const seen = new Set<string>();
  for (const candidate of value) {
    if (!candidate || typeof candidate !== 'object') return null;
    const record = candidate as Record<string, unknown>;
    const tmdbId = String(record.tmdbId ?? '');
    if (!/^[1-9][0-9]{0,10}$/.test(tmdbId) ||
      !Number.isInteger(record.rank) || Number(record.rank) < 1 || Number(record.rank) > 500 ||
      (record.rating !== undefined &&
        (typeof record.rating !== 'number' || !Number.isFinite(record.rating) ||
        record.rating < 0 || record.rating > 10)) ||
      (record.votes !== undefined &&
        (typeof record.votes !== 'number' || !Number.isSafeInteger(record.votes) ||
        record.votes < 0))) return null;
    if (seen.has(tmdbId)) return null;
    seen.add(tmdbId);
    result.push({
      tmdbId,
      rank: Number(record.rank),
      ...(typeof record.rating === 'number' ? { rating: record.rating } : {}),
      ...(typeof record.votes === 'number' ? { votes: record.votes } : {}),
    });
  }
  return result;
}

export function parseLicensedRankings(value: unknown, now = Date.now()): LicensedRankings | null {
  if (!value || typeof value !== 'object') return null;
  const feed = value as Record<string, unknown>;
  if (typeof feed.updatedAt !== 'string') return null;
  const timestamp = Date.parse(feed.updatedAt);
  // A historical chart is never silently treated as a real-time one.
  if (!Number.isFinite(timestamp) || timestamp > now + 5 * 60_000 ||
    now - timestamp > 24 * 60 * 60_000) return null;
  const movies = parseRanks(feed.movies);
  const series = parseRanks(feed.series);
  if (!movies || !series || (!movies.length && !series.length)) return null;
  return { updatedAt: feed.updatedAt, movies, series };
}

export function rankWithLicensedSignals(items: DoubanItem[], signals: LicensedRank[]): DoubanItem[] {
  const byId = new Map(signals.map((signal) => [signal.tmdbId, signal]));
  return items.map((item, index) => {
    const match = byId.get(item.id);
    const signalStrength = match
      ? (500 - match.rank) * 0.3 +
        (match.rating ?? 0) * 2 +
        Math.log10((match.votes ?? 0) + 1) * 2
      : 0;
    return { item, score: (items.length - index) * 2 + signalStrength, index };
  }).sort((a, b) => b.score - a.score || a.index - b.index)
    .map(({ item }) => item);
}

export async function fetchLicensedRankings(): Promise<LicensedRankings | null> {
  const source = process.env.LIBRETV_AUTHORIZED_DOUBAN_FEED_URL?.trim();
  if (!source) return null;
  let url: URL;
  try { url = new URL(source); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return null;

  const token = process.env.LIBRETV_AUTHORIZED_DOUBAN_FEED_TOKEN?.trim();
  const response = await fetchUpstream(url.toString(), {
    timeoutMs: 5000,
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
  });
  if (!response.ok) return null;
  const body = await response.text();
  if (body.length > 128 * 1024) return null;
  try {
    return parseLicensedRankings(JSON.parse(body) as unknown);
  } catch {
    return null;
  }
}
