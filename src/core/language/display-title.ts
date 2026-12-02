import type { MediaIdentity } from '../contracts/media';

/** A provider's title must never overwrite the catalogue display title. */
export function displayTitle(media: MediaIdentity, locale = 'zh-CN'): string {
  const entries = media.titles.filter(entry => entry.title.trim());
  const exact = entries.find(entry => entry.locale.toLowerCase() === locale.toLowerCase());
  const language = locale.split('-')[0].toLowerCase();
  const languageOnly = entries.find(entry => entry.locale.toLowerCase() === language);
  return exact?.title.trim() || languageOnly?.title.trim()
    || media.originalTitle?.trim() || entries[0]?.title.trim() || '';
}
