import { verifiedCatalogueId } from '@/core/state/catalogue-id';

/** Keep catalogue/episode identity through an explicit user-selected provider change.
 * These are navigation hints, never authorization to fetch or decode a stream.
 * Do not copy stale automated failover state into a manual source switch.
 */
export function appendIpadSourceSwitchMetadata(
  target: URLSearchParams,
  previous: URLSearchParams,
  candidateYear?: string,
): void {
  for (const [key, value] of previous.entries()) {
    if (key.startsWith('identity') && value) target.append(key, value);
  }
  if (candidateYear) target.set('identitySearchYear', candidateYear);
  else target.delete('identitySearchYear');
  const mediaId = verifiedCatalogueId(previous.get('mediaId'));
  if (mediaId) target.set('mediaId', mediaId);
}
