/** Catalogue hints are never playback/asset authorization. */
export function verifiedCatalogueId(value: unknown): string | undefined {
  return typeof value === 'string' &&
    /^(?:tmdb:(?:movie|tv):[1-9]\d{0,11}|bangumi:[1-9]\d{0,11})$/.test(value)
    ? value : undefined;
}
export function catalogueIdFromFavorite(sourceKey: string, vodId: string): string | undefined {
  if (!/^[1-9]\d{0,11}$/.test(vodId)) return undefined;
  if (sourceKey === 'tmdb:movie' || sourceKey === 'tmdb:tv') return verifiedCatalogueId(sourceKey + ':' + vodId);
  if (sourceKey === 'bangumi') return verifiedCatalogueId('bangumi:' + vodId);
  return undefined;
}
