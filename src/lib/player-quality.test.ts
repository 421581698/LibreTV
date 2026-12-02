import { describe, expect, it } from 'vitest';
import { canSelectCinemaQuality, getAdvertised4kStatus, resolveQualitySelection } from './player-quality';

describe('resolveQualitySelection', () => {
  it('reports advertised 4K only from complete HLS rendition metadata', () => {
    expect(getAdvertised4kStatus([1080], 1, true)).toBe('not-advertised');
    expect(getAdvertised4kStatus([1080, 2160], 2, true)).toBe('advertised');
    expect(getAdvertised4kStatus([], 1, false)).toBe('unknown');
    expect(getAdvertised4kStatus([1080], 2, false)).toBe('unknown');
  });
  const levels = [
    { index: 0, height: 480 },
    { index: 1, height: 720 },
    { index: 2, height: 1080 },
    { index: 3, height: 2160 },
  ];

  it('pins an actual 720P tier without silently selecting 480P', () => {
    expect(resolveQualitySelection(levels, '720')).toMatchObject({
      selectedIndex: 1,
      selectedHeight: 720,
      shouldPause: false,
    });
    const unsupported = resolveQualitySelection([{ index: 0, height: 480 }, { index: 1, height: 1080 }], '720');
    expect(unsupported.shouldPause).toBe(true);
    expect(unsupported.selectedIndex).toBeUndefined();
    expect(unsupported.notice).toContain('720P');
  });

  it('keeps adaptive playback in auto mode', () => {
    expect(resolveQualitySelection(levels, 'auto')).toEqual({
      heights: [2160, 1080, 720, 480],
      shouldPause: false,
    });
  });

  it('locks to the highest available rendition at or below 1080p', () => {
    expect(resolveQualitySelection(levels, '1080')).toMatchObject({
      selectedIndex: 2,
      selectedHeight: 1080,
      shouldPause: false,
    });
  });

  it('never exceeds 1080p when the source only advertises 4K', () => {
    const result = resolveQualitySelection([{ index: 0, height: 2160 }], '1080');
    expect(result.shouldPause).toBe(true);
    expect(result.selectedIndex).toBeUndefined();
    expect(result.notice).toContain('没有 1080P');
  });

  it('locks to 4K when the source provides a 2160p rendition', () => {
    expect(resolveQualitySelection(levels, '4k')).toMatchObject({
      selectedIndex: 3,
      selectedHeight: 2160,
      shouldPause: false,
    });
  });

  it('chooses the highest bitrate when multiple variants share the selected resolution', () => {
    const result = resolveQualitySelection([
      { index: 1, height: 1080, bitrate: 4_000_000 },
      { index: 2, height: 1080, bitrate: 8_000_000 },
      { index: 3, height: 2160, bitrate: 18_000_000 },
    ], '1080');
    expect(result.selectedIndex).toBe(2);
  });

  it('pauses instead of silently downgrading 4K to 1080P', () => {
    const result = resolveQualitySelection(levels.slice(0,3), '4k');
    expect(result.selectedIndex).toBeUndefined();
    expect(result.shouldPause).toBe(true);
    expect(result.notice).toContain('未降低画质');
  });

  it('pauses instead of silently downgrading 1080P to 720P', () => {
    const result = resolveQualitySelection(levels.slice(0,2),'1080');
    expect(result.shouldPause).toBe(true);
    expect(result.selectedIndex).toBeUndefined();
  });

  it('does not guess when rendition heights are missing for a strict 1080p ceiling', () => {
    const result = resolveQualitySelection([{ index: 0, height: 0 }], '1080');
    expect(result.shouldPause).toBe(true);
    expect(result.heights).toEqual([]);
  });

  it('does not claim 4K is unavailable when some playlist levels have unknown heights', () => {
    const result = resolveQualitySelection([
      { index: 0, height: 1080 },
      { index: 1, height: 0 },
    ], '4k');
    expect(result.shouldPause).toBe(true);
    expect(result.selectedIndex).toBeUndefined();
    expect(result.notice).toContain('无法保持所选');
  });

  it('keeps 4K priority adaptive when the playlist omits rendition metadata', () => {
    const result = resolveQualitySelection([{ index: 0, height: 0 }], '4k');
    expect(result.shouldPause).toBe(true);
    expect(result.selectedIndex).toBeUndefined();
    expect(result.notice).toContain('无法保持所选');
  });
});

describe('locked iPad audiovisual quality availability', () => {
  it('keeps Auto playable but limits fixed HLS tiers to independently declared heights', () => {
    expect(canSelectCinemaQuality('auto','native',[],0)).toBe(true);
    expect(canSelectCinemaQuality('4k','hls',[1080,720],1080)).toBe(false);
    expect(canSelectCinemaQuality('1080','hls',[2160,720],720)).toBe(false);
    expect(canSelectCinemaQuality('720','hls',[720,1080],1080)).toBe(true);
    expect(canSelectCinemaQuality('4k','hls',[2160],0)).toBe(true);
  });
  it('does not claim that Safari native HLS can pin a manual rendition', () => {
    expect(canSelectCinemaQuality('1080','native',[1080],1080)).toBe(false);
    expect(canSelectCinemaQuality('4k','native',[2160],2160)).toBe(false);
  });
  it('accepts single file only when actual decoded height proves the target', () => {
    expect(canSelectCinemaQuality('1080','single',[],1080)).toBe(true);
    expect(canSelectCinemaQuality('1080','single',[],720)).toBe(false);
    expect(canSelectCinemaQuality('4k','single',[],0)).toBe(false);
  });
});
