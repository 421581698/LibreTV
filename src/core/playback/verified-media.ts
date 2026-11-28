import type { MediaRecord } from '../contracts/media';
import { resolveMedia } from '../media/resolve-media';
import { findVerifiedIpadResource, type IpadResourceSearch } from '@/lib/ipad-edition/playback-coordinator';
import { appendIpadIdentityParams } from '@/lib/ipad-edition/playback-identity-route';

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
