import type { MediaKind, MediaRecord, LocalizedTitle } from '../contracts/media';
import { getMovieSearchTerms } from '@/lib/movie-title-match';

interface Translation { iso_639_1?: string; iso_3166_1?: string; data?: { title?: string; name?: string } }
interface Alternate { title?: string; type?: string }
export interface TmdbCatalogue {
  title?: string; name?: string; original_title?: string; original_name?: string;
  release_date?: string; first_air_date?: string;
  translations?: { translations?: Translation[] };
  alternative_titles?: { titles?: Alternate[]; results?: Alternate[] };
}
const titleOf = (value?: string): string => value?.trim() || '';
/** One catalogue ID owns all trusted names. No film-specific aliases. */
export function fromTmdbMedia(metadata: TmdbCatalogue, type: MediaKind, id: string, fallback = ''): MediaRecord {
  const titles: LocalizedTitle[] = [];
  for (const entry of metadata.translations?.translations || []) {
    const locale = entry.iso_639_1 && entry.iso_3166_1
      ? entry.iso_639_1.toLowerCase() + '-' + entry.iso_3166_1.toUpperCase() : '';
    const title = titleOf(entry.data?.title || entry.data?.name);
    if (/^[a-z]{2}-[A-Z]{2}$/.test(locale) && title && !titles.some(item => item.locale === locale)) {
      titles.push({ locale, title });
    }
  }
  const originalTitle = titleOf(metadata.original_title || metadata.original_name);
  const suppliedTitle = titleOf(metadata.title || metadata.name);
  const alternatives = metadata.alternative_titles?.titles || metadata.alternative_titles?.results || [];
  const aliases = getMovieSearchTerms(suppliedTitle || originalTitle, [
    originalTitle, fallback, ...titles.map(item => item.title),
    ...alternatives.filter(item => !item.type || !/working|fake|screenplay/i.test(item.type))
      .map(item => titleOf(item.title)),
  ]);
  return { id:'tmdb:' + type + ':' + id, kind:type, titles, originalTitle,
    externalIds:{tmdb:id}, aliases, releaseYear:titleOf(metadata.release_date || metadata.first_air_date).slice(0,4) || undefined };
}
