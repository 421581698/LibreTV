import type { MediaRecord } from '../contracts/media';
import { resolveMedia } from '../media/resolve-media';
import { findVerifiedIpadResource, type IpadResourceSearch } from '@/core/resource/coordinator';
import { appendIpadIdentityParams } from '@/core/playback/route-identity';

/** Unified identity-bound entrypoint; never confuse a catalogue ID with a CMS ID. */
export function findMediaResource(media: MediaRecord, options: Omit<IpadResourceSearch,'expected'>) {
  const resolved = resolveMedia(media);
  return findVerifiedIpadResource({ ...options,
    expected:{ titles:resolved.titles,year:resolved.year,type:resolved.type } });
}
export function appendMediaIdentityParams(params:URLSearchParams, media:MediaRecord, searchYear?:string) {
  const resolved=resolveMedia(media);
  appendIpadIdentityParams(params,{titles:resolved.titles,year:resolved.year,type:resolved.type},searchYear);
  params.set('mediaId',media.id);
}


import { findRankedIpadResources, type IpadRouteDiscoveryOptions } from '@/core/resource/coordinator';

/** Detail-page route decision: exhaustive bounded scan, then ONE main/standby result.
 * Does not warm media or initialize a player; preload must run afterwards.
 */
export function findMediaRouteDecision(media: MediaRecord,
  options: Omit<IpadRouteDiscoveryOptions, 'expected'>) {
  const resolved = resolveMedia(media);
  return findRankedIpadResources({ ...options, expected: {
    titles: resolved.titles, year: resolved.year, type: resolved.type,
  } });
}
