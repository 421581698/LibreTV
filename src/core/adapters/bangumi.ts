import type { MediaKind, MediaRecord } from '../contracts/media';
import { getMovieSearchTerms } from '@/lib/movie-title-match';

export interface BangumiCatalogue {
  name?: string; name_cn?: string; date?: string;
}
export function fromBangumiMedia(metadata: BangumiCatalogue, id: string, type: MediaKind): MediaRecord {
  const originalTitle = metadata.name?.trim() || '';
  const localTitle = metadata.name_cn?.trim() || '';
  return { id:'bangumi:' + id, kind:type, originalTitle,
    titles: localTitle ? [{locale:'zh-CN',title:localTitle}] : [],
    externalIds:{bangumi:id},
    aliases:getMovieSearchTerms(localTitle || originalTitle,[originalTitle]),
    releaseYear:metadata.date?.slice(0,4) || undefined };
}
