/** Catalogue and provider IDs are separate, even when their numeric values coincide. */
export type MediaKind = 'movie' | 'tv';
export interface LocalizedTitle { locale: string; title: string }
export interface MediaIdentity {
  id: string;
  kind: MediaKind;
  titles: readonly LocalizedTitle[];
  originalTitle?: string;
  externalIds: Readonly<Record<string, string>>;
}
export interface MediaResource {
  mediaId: string;
  providerKey: string;
  providerItemId: string;
}
export interface MediaRecord extends MediaIdentity {
  aliases: readonly string[];
  releaseYear?: string;
}
