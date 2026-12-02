import type { QualityPreference } from '@/lib/player-quality';
import type { QualityEntry } from '@/lib/types';
import { isQualityEntryFresh } from '@/lib/quality';

/** Shared persisted key owned by PlayerShell; reading it does not change quality. */
export function readCinemaRouteQualityPreference():QualityPreference {
  if(typeof window==='undefined')return 'auto';
  try {
    if(window.localStorage.getItem('libretv-ipad-cinema-quality-720')==='720')return '720';
    const stored=window.localStorage.getItem('libretv-quality-preference');
    if(stored==='1080')return '1080';
    if(stored==='4k'||stored==='2160')return '4k';
  }catch{/* storage disabled */}
  return 'auto';
}
export function cinemaRequiredHeight(preference:QualityPreference):number {
  return preference==='720'?680:preference==='1080'?1000:preference==='4k'?2000:0;
}
/** Fail closed on unknown/under-tier source when a manual quality is locked. */
export function canPreserveCinemaRouteQuality(
  preference:QualityPreference,evidence:QualityEntry|undefined,now=Date.now(),
):boolean {
  if(preference==='auto')return true;
  if(!evidence||evidence.error||!isQualityEntryFresh(evidence,now))return false;
  const height=evidence.height;
  if(height===undefined||!Number.isFinite(height))return false;
  return preference==='720' ? height>=680&&height<=760 :
    preference==='1080' ? height>=1000&&height<=1150 :
    height>=2000&&height<=2304;
}
