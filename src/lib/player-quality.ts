export type QualityPreference = 'auto' | '720' | '1080' | '4k';

export interface QualityLevelOption {
  index: number;
  height: number;
  bitrate?: number;
}

export type Advertised4kStatus = 'advertised' | 'not-advertised' | 'unknown';

/** Only playlist-declared rendition metadata can establish advertised 4K. */
export function getAdvertised4kStatus(
  heights: number[],
  levelCount: number,
  metadataComplete: boolean,
): Advertised4kStatus {
  if (heights.some((height) => height >= 2000 && height < 3000)) return 'advertised';
  if (levelCount > 0 && metadataComplete) return 'not-advertised';
  return 'unknown';
}

export interface QualitySelection {
  heights: number[];
  selectedIndex?: number;
  selectedHeight?: number;
  shouldPause: boolean;
  notice?: string;
}

/**
 * Resolve a manual rendition without silently selecting a lower tier.
 * Manual 720P, 1080P and 4K select only a verified rendition in the requested tier.
 * Missing tiers pause rather than silently downgrade.
 */
export function resolveQualitySelection(
  input: QualityLevelOption[],
  preference: QualityPreference,
): QualitySelection {
  const levels=input.filter(level=>Number.isInteger(level.index)&&
    Number.isFinite(level.height)&&level.height>0).sort((a,b)=>a.index-b.index);
  const heights=[...new Set(levels.map(level=>level.height))].sort((a,b)=>b-a);
  if(preference==='auto')return {heights,shouldPause:false};

  // Manual = fixed tier, NOT an upper bound or a best-effort preference.
  // A source with only 720P must never be used as a silent 1080P fallback,
  // and 4K selection must never silently become 1080P or adaptive.
  const min=preference==='720'?680:preference==='1080'?1000:2000;
  const max=preference==='720'?760:preference==='1080'?1150:2304;
  const eligible=levels.filter(level=>level.height>=min&&level.height<=max);
  if(eligible.length===0){
    const label=preference==='720'?'720P':preference==='1080'?'1080P':'4K';
    return {heights,shouldPause:true,
      notice:levels.length===0
        ? '源站没有可验证的清晰度档位，无法保持所选 '+label+'；已暂停播放。'
        : '源站没有 '+label+' 的可验证固定档位，无法保持所选画质；已暂停播放，未降低画质。'};
  }
  const selected=eligible.reduce((best,level)=>
    level.height>best.height || (level.height===best.height&&
      (level.bitrate??0)>(best.bitrate??0))?level:best);
  return {heights,selectedIndex:selected.index,selectedHeight:selected.height,shouldPause:false};
}

/** Four frozen quality slots stay visible. A fixed choice is actionable only
 * when this playback path can actually prove the requested resolution.
 * A source declaration never implies native Safari can pin its HLS rendition.
 */
export function canSelectCinemaQuality(
  preference: QualityPreference,
  mode: 'hls' | 'native' | 'single',
  availableHeights: readonly number[],
  decodedHeight: number,
): boolean {
  if (preference === 'auto') return true;
  if (mode === 'native') return false;
  const heights = mode === 'single' ? [decodedHeight] : availableHeights;
  const min = preference === '720' ? 680 : preference === '1080' ? 1000 : 2000;
  const max = preference === '720' ? 760 : preference === '1080' ? 1150 : 2304;
  return heights.some(height => Number.isFinite(height) && height >= min && height <= max);
}
