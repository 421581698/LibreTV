import type { PlaybackHealthEntry, PlaybackHealthMap } from '@/lib/playback-telemetry';
import type { QualityEntry } from '@/lib/types';
import { isQualityEntryFresh } from '@/lib/quality';

export interface CinemaRouteCandidate {
  readonly sourceKey:string;
  readonly vodId:string;
  readonly apiVerified?:boolean;
  readonly mediaPlayable?:boolean;
}
export interface CinemaRouteEvidence {
  readonly sourceHealth:PlaybackHealthMap;
  readonly resourceHealth:PlaybackHealthMap;
  readonly qualityMap:Record<string,QualityEntry|undefined>;
}
export interface CinemaRouteRequirement {
  /** Minimum user-requested height. Unknown remains unknown, never fabricated. */
  readonly minimumHeight:number;
  readonly requireDolby?:boolean;
}
export type CinemaRouteCompatibility='supported'|'unknown'|'insufficient';
export interface CinemaRouteRank<T> {
  readonly candidate:T;
  readonly score:number|null;
  readonly compatibility:CinemaRouteCompatibility;
  readonly observedPlayback:boolean;
}
const TTL=7*24*60*60*1000;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const recent=(e:PlaybackHealthEntry|undefined,now:number):e is PlaybackHealthEntry=>
  Boolean(e&&e.sampleCount>=2&&e.playedSeconds>=60&&Number.isFinite(e.lastSampleAt)&&
    e.lastSampleAt<=now&&now-e.lastSampleAt<=TTL);
function evidenceFor(sourceKey:string,resourceId:string,data:CinemaRouteEvidence,now:number) {
  const prefix=sourceKey+':'+resourceId+':';
  const local=Object.entries(data.resourceHealth)
    .filter(([key,entry])=>key.startsWith(prefix)&&recent(entry,now))
    .sort((a,b)=>b[1].lastSampleAt-a[1].lastSampleAt)[0]?.[1];
  return local??(recent(data.sourceHealth[sourceKey],now)?data.sourceHealth[sourceKey]:undefined);
}
function score(e:PlaybackHealthEntry):number {
  // Bottleneck quality: a healthy bitrate cannot compensate for repeated
  // stalls, and zero stalls cannot compensate for insufficient bandwidth.
  const stalls=clamp(1-(e.stallsPerHour??6)/12);
  const errors=clamp(1-(e.fatalErrorsPerHour??2)/4);
  const headroom=e.throughputKbpsAvg&&e.mediaBitrateKbpsAvg &&
    Number.isFinite(e.throughputKbpsAvg)&&Number.isFinite(e.mediaBitrateKbpsAvg)
    ?clamp(e.throughputKbpsAvg/(e.mediaBitrateKbpsAvg*1.5)):undefined;
  return Math.round(Math.min(stalls,errors,headroom??1)*100);
}
/** Real video observations win over API timing; no automatic switching side effects. */
export function rankCinemaRoutes<T extends CinemaRouteCandidate>(
  candidates:readonly T[],data:CinemaRouteEvidence,
  requirement:CinemaRouteRequirement={minimumHeight:0},now=Date.now(),
):CinemaRouteRank<T>[] {
  return candidates.map((candidate,index)=>{
    const h=evidenceFor(candidate.sourceKey,candidate.vodId,data,now);
    const raw=data.qualityMap[candidate.sourceKey+':'+candidate.vodId];
    const quality=raw&&isQualityEntryFresh(raw,now)&&!raw.error?raw:undefined;
    // Generic CMS health may describe a *different film*. Only this exact
    // resource's quality evidence may prove manual-rendition compatibility.
    const height=quality?.height;
    const compatibility:CinemaRouteCompatibility=
      requirement.requireDolby?'unknown':
      requirement.minimumHeight<=0?'supported':
      height===undefined?'unknown':
      height>=requirement.minimumHeight?'supported':'insufficient';
    const throughput=h?.throughputKbpsAvg;
    const bitrate=h?.mediaBitrateKbpsAvg;
    const sustainable=h&&throughput&&bitrate&&Number.isFinite(throughput)&&Number.isFinite(bitrate)
      ?throughput>=bitrate*1.5:null;
    return {candidate,index,score:h?score(h):null,compatibility,
      sustainable,
      decodedHeight:quality?.from==='play'?height:undefined,
      declaredHeight:quality?.from==='probe'?height:undefined,
      observedPlayback:Boolean(quality?.from==='play'||candidate.mediaPlayable===true)};
  }).sort((a,b)=>{
    const bucket=(v:typeof a)=>v.candidate.apiVerified===false?0:
      v.compatibility==='insufficient'?1:v.compatibility==='unknown'?2:
      v.observedPlayback?4:3;
    const sustainRank=(v:typeof a)=>v.sustainable===true?2:v.sustainable===null?1:0;
    return bucket(b)-bucket(a)||
      sustainRank(b)-sustainRank(a)||
      Number(Boolean(b.decodedHeight))-Number(Boolean(a.decodedHeight))||
      (b.decodedHeight??0)-(a.decodedHeight??0)||
      (b.declaredHeight??0)-(a.declaredHeight??0)||
      (b.score??-1)-(a.score??-1)||a.index-b.index;
  }).map(({index:_index,sustainable:_sustainable,
    decodedHeight:_decodedHeight,declaredHeight:_declaredHeight,...entry})=>entry);
}


import type { LiveProbeResult } from '@/lib/client-api';
import type { CinemaMultiPointResult } from './media-probe-series';

export interface CinemaDiscoveryCandidate extends CinemaRouteCandidate {
  readonly segmentVerified?: boolean;
  readonly liveProbe?: LiveProbeResult;
  readonly multiPoint?: CinemaMultiPointResult;
}

export interface CinemaDiscoveryRank<T> {
  candidate: T;
  /** Decoded height only when observed by the player on this exact resource. */
  decodedHeight?: number;
  /** HLS declaration is not proof of decoded output. */
  declaredHeight?: number;
  /** True / false only when independent samples and rendition bitrate permit assessment. */
  sustainable: boolean | null;
  /** Number of successfully sampled independent segments or ranges. */
  sampleCount: number;
}

/**
 * Route discovery ranks by observed sustainability, decoded quality, and
 * independent samples before declared quality or stale provider averages.
 * There are no side effects, no invented Dolby/HDR support and no fixed
 * score percentages. Unknown never means proven safe.
 */
export function rankCinemaDiscoveryRoutes<T extends CinemaDiscoveryCandidate>(
  candidates: readonly T[], evidence: CinemaRouteEvidence, now = Date.now(),
): CinemaDiscoveryRank<T>[] {
  return candidates.map((candidate, index) => {
    const historical = evidenceFor(candidate.sourceKey, candidate.vodId, evidence, now);
    const raw = evidence.qualityMap[candidate.sourceKey + ':' + candidate.vodId];
    const quality = raw && isQualityEntryFresh(raw, now) && !raw.error ? raw : undefined;
    const decodedHeight = quality?.from === 'play' && quality.height &&
      Number.isFinite(quality.height) && quality.height > 0 ? quality.height : undefined;
    const declaredHeight = candidate.multiPoint?.declaredHeight ??
      (quality?.from === 'probe' ? quality.height : undefined);
    const bitRate = candidate.multiPoint?.declaredBitrateKbps;
    const sampleRate = candidate.multiPoint?.sampledKbpsMin;
    const independent = (candidate.multiPoint?.sampleCount ?? 0) >= 2;
    const sustainable = independent && sampleRate && bitRate &&
      Number.isFinite(sampleRate) && Number.isFinite(bitRate) && bitRate > 0
      ? sampleRate >= bitRate * 1.5 : null;
    const rate = independent ? sampleRate : undefined;
    const historicalStability = historical && Number.isFinite(historical.stallsPerHour ?? 0) &&
      Number.isFinite(historical.fatalErrorsPerHour ?? 0)
      ? Math.max(0, 100 - Math.min(100, (historical.stallsPerHour ?? 0) * 5 +
        (historical.fatalErrorsPerHour ?? 0) * 20)) : 0;
    return { candidate, decodedHeight, declaredHeight, sustainable,
      sampleCount: candidate.multiPoint?.sampleCount ?? 0,
      index, rate: rate ?? 0, stability: historicalStability,
      hasSegment: candidate.segmentVerified ? 1 : 0 };
  }).sort((a, b) => {
    const sustainableRank = (v: typeof a) => v.sustainable === true ? 2 :
      v.sustainable === null ? 1 : 0;
    return sustainableRank(b) - sustainableRank(a) ||
      Number(Boolean(b.decodedHeight)) - Number(Boolean(a.decodedHeight)) ||
      (b.decodedHeight ?? 0) - (a.decodedHeight ?? 0) ||
      b.hasSegment - a.hasSegment ||
      b.sampleCount - a.sampleCount ||
      (b.declaredHeight ?? 0) - (a.declaredHeight ?? 0) ||
      b.rate - a.rate || b.stability - a.stability || a.index - b.index;
  }).map(({ index: _index, rate: _rate, stability: _stability,
    hasSegment: _hasSegment, ...entry }) => entry);
}
