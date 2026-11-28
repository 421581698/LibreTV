import type { MediaRecord } from '../contracts/media';
import { displayTitle } from '../language/display-title';
import { getMovieSearchTerms } from '@/lib/movie-title-match';

/** All pages and playback entrypoints derive names from the same work. */
export function resolveMedia(media: MediaRecord, incomingTitle = '', locale = 'zh-CN') {
  const title = displayTitle(media,locale) || incomingTitle.trim() || media.aliases[0] || '';
  return { id:media.id, title, titles:getMovieSearchTerms(title,[...media.aliases,incomingTitle]),
    year:media.releaseYear, type:media.kind };
}
