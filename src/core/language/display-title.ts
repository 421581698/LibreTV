import type { MediaIdentity } from '../contracts/media';

/** Resolve display names centrally; provider resource titles are not display overrides. */
export function displayTitle(media: MediaIdentity, locale = 'zh-CN'): string {
  const titles = media.titles.filter(entry => entry.title.trim());
  return titles.find(entry => entry.locale.toLowerCase() === locale.toLowerCase())?.title.trim()
    || media.originalTitle?.trim()
    || titles[0]?.title.trim()
    || '';
}
