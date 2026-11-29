import { getMovieSearchTerms } from '@/lib/movie-title-match';
import type { IpadMovieIdentity } from '@/core/identity/assess-media';

/**
 * One route contract for poster -> detail -> watch, background recovery,
 * player provider changes and older continue-watching history.
 */
export function appendIpadIdentityParams(params: URLSearchParams, expected: IpadMovieIdentity, searchYear?: string): void {
  const titles = getMovieSearchTerms(expected.titles[0] || '', expected.titles.slice(1));
  params.delete('identityOriginalTitle');
  params.delete('identityPrimaryTitle');
  if (titles[0]) params.set('identityPrimaryTitle', titles[0]);
  params.delete('identityAlias');
  if (titles[1]) params.set('identityOriginalTitle', titles[1]); // legacy iPad URL
  for (const title of titles.slice(2, 12)) params.append('identityAlias', title);
  if (expected.year) params.set('identityYear', expected.year);
  else params.delete('identityYear');
  if (expected.type) params.set('identityType', expected.type);
  else params.delete('identityType');
  if (searchYear) params.set('identitySearchYear', searchYear);
  else params.delete('identitySearchYear');
}

export function readIpadIdentityParams(params: URLSearchParams, title: string): IpadMovieIdentity {
  const rawType = params.get('identityType');
  const type = rawType === 'movie' || rawType === 'tv' ? rawType : undefined;
  return {
    titles: getMovieSearchTerms(params.get('identityPrimaryTitle') || title, [
      params.get('identityOriginalTitle') || '',
      ...params.getAll('identityAlias').slice(0, 10),
      title,
    ]),
    year: params.get('identityYear') || undefined,
    type,
  };
}
