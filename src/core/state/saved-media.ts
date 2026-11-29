import type { HistoryEntry } from '@/lib/db';
import { appendIpadIdentityParams } from '@/core/playback/route-identity';
import { historyIdFor } from '@/lib/history-id';
import { favoriteIdFor } from '@/lib/favorite-id';
import type { FavoriteEntry } from '@/lib/db';
import { verifiedCatalogueId, catalogueIdFromFavorite } from './catalogue-id';

export interface CoreSavedMedia {
  mediaId?: string;
  sourceKey: string;
  vodId: string;
  title: string;
  year?: string;
  typeName?: string;
}
/** State Core keeps existing Dexie keys stable; never manufacture a catalogue ID from a CMS title. */
export function savedMediaIdentity(item: CoreSavedMedia) {
  return { mediaId: verifiedCatalogueId(item.mediaId),
    resourceId: historyIdFor(item.sourceKey, item.vodId),
    favoriteId: favoriteIdFor(item.sourceKey, item.vodId) };
}
export function buildCoreContinueWatchingUrl(item: Pick<HistoryEntry,
  'sourceKey' | 'sourceUrl' | 'vodId' | 'title' | 'episodeIndex' | 'playbackPosition' | 'year' | 'typeName' | 'identityTitles'
> & { mediaId?: string }): string {
  const params = new URLSearchParams({
    source: item.sourceKey, id: item.vodId,
    title: item.title, index: String(Math.max(0, item.episodeIndex)),
  });
  if (item.sourceUrl) params.set('sourceUrl', item.sourceUrl);
  const year = item.year?.match(/(?:19|20)\d{2}/)?.[0];
  let type: 'movie' | 'tv' | undefined;
  if (item.typeName && /电视剧|電視劇|连续剧|連續劇|影集|剧集|劇集|短剧|短劇|tv|series/i.test(item.typeName)) type = 'tv';
  else if (item.typeName && /电影|電影|movie|film/i.test(item.typeName)) type = 'movie';
  appendIpadIdentityParams(params, { titles: [item.title, ...(item.identityTitles || []).filter((alias) => typeof alias === 'string' && alias.length <= 160)], year, type });
  const catalogued = verifiedCatalogueId(item.mediaId);
  if (catalogued) params.set('mediaId', catalogued);
  if (Number.isFinite(item.playbackPosition) && item.playbackPosition > 5) {
    params.set('position', String(Math.floor(item.playbackPosition)));
  }
  return '/ipad-edition/watch?' + params.toString();
}

/** A saved catalogue favorite returns to its own provider detail, not the CMS lookup. */
export function buildCoreFavoriteDetailUrl(item: Pick<FavoriteEntry,
  'sourceKey' | 'vodId' | 'title' | 'sourceName' | 'sourceUrl' | 'pic'
>): string {
  const params = new URLSearchParams({ title: item.title, sourceName: item.sourceName });
  const mediaId = catalogueIdFromFavorite(item.sourceKey,item.vodId);
  if (mediaId?.startsWith('tmdb:')) {
    params.set('tmdbId',item.vodId);
    params.set('tmdbType',item.sourceKey === 'tmdb:tv' ? 'tv' : 'movie');
  } else if (mediaId?.startsWith('bangumi:')) {
    params.set('bangumiId',item.vodId);
  } else {
    params.set('source',item.sourceKey);
    params.set('id',item.vodId);
    if (item.sourceUrl) params.set('sourceUrl',item.sourceUrl);
  }
  if (item.pic) params.set('pic',item.pic);
  return '/ipad-edition/detail?' + params.toString();
}
