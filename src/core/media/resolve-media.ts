import type { MediaRecord } from '../contracts/media';
import { displayTitle } from '../language/display-title';
import { getMovieSearchTerms } from '@/lib/movie-title-match';

/** All pages and playback entrypoints derive names from the same work. */
export function resolveMedia(media: MediaRecord, incomingTitle = '', locale = 'zh-CN') {
  // The poster title belongs to this same catalogue ID; preserve it when
  // a preferred regional translation is missing from the detail response.
  const confirmed = media.titles.find(entry => entry.locale.toLowerCase() === locale.toLowerCase())?.title.trim();
  const carry = incomingTitle.trim();
  const usableCarry = carry && !/^未知(?:影片|新番|视频)$/.test(carry) ? carry : '';
  const title = confirmed || usableCarry || displayTitle(media,locale) || media.aliases[0] || '';
  return { id:media.id, title, titles:getMovieSearchTerms(title,[...media.aliases,incomingTitle]),
    year:media.releaseYear, type:media.kind };
}
