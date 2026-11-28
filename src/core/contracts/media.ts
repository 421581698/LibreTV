/** Catalogue identity is independent of provider playback identity. */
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
