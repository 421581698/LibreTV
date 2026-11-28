import { getMovieSearchTerms } from '../movie-title-match';

interface CatalogueTranslation { data?: { title?: string; name?: string } }
interface CatalogueAlternateTitle { title?: string; type?: string }
export interface CatalogueTitleMetadata {
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  translations?: { translations?: CatalogueTranslation[] };
  alternative_titles?: { titles?: CatalogueAlternateTitle[]; results?: CatalogueAlternateTitle[] };
}
/** Same catalogue ID, multiple languages. Never infer translations from a film title. */
export function catalogueTitleAliases(metadata: CatalogueTitleMetadata | null | undefined, fallback = ''): string[] {
  if (!metadata) return getMovieSearchTerms(fallback);
  const translations = metadata.translations?.translations || [];
  const alternatives = metadata.alternative_titles?.titles || metadata.alternative_titles?.results || [];
  const preferred = metadata.title || metadata.name || fallback;
  return getMovieSearchTerms(preferred, [
    metadata.original_title || '', metadata.original_name || '', fallback,
    ...translations.map((entry) => entry.data?.title || entry.data?.name || ''),
    ...alternatives.filter((entry) => !entry.type || !/working|fake|screenplay/i.test(entry.type))
      .map((entry) => entry.title || ''),
  ]).filter((title) => title.length <= 160);
}
