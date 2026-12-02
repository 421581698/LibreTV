import { describe, expect, it } from 'vitest';
import { inspectCinemaSubtitleFormat, inspectNativeCinemaSubtitleTracks } from './subtitle-compatibility';

describe('Cinema Stage 08 subtitle compatibility', () => {
  it('routes four formats to existing trusted playback mechanisms', () => {
    expect(inspectCinemaSubtitleFormat('movie.vtt')?.route).toBe('native-vtt');
    expect(inspectCinemaSubtitleFormat('movie.SRT?dl=1')?.route).toBe('convert-srt-to-vtt');
    expect(inspectCinemaSubtitleFormat('movie.ass')?.requiresExternalRenderer).toBe(true);
    expect(inspectCinemaSubtitleFormat('movie.SSA')?.route).toBe('existing-ass-renderer');
  });
  it('rejects ambiguous or non-subtitle extensions', () => {
    expect(inspectCinemaSubtitleFormat('movie.mp4')).toBeNull();
    expect(inspectCinemaSubtitleFormat('movie.srt.exe')).toBeNull();
    expect(inspectCinemaSubtitleFormat('movie')).toBeNull();
  });
  it('exposes only native tracks actually presented by media and bounded labels', () => {
    const tracks = [
      { label: '中文', language: 'zh', mode: 'showing' },
      { label: '', language: 'en', mode: 'hidden' },
      { label: '', language: '', mode: 'disabled' },
    ] as const;
    expect(inspectNativeCinemaSubtitleTracks(tracks)).toEqual([
      { index: 0, label: '中文', mode: 'showing' },
      { index: 1, label: 'en', mode: 'hidden' },
      { index: 2, label: '字幕 3', mode: 'disabled' },
    ]);
    expect(inspectNativeCinemaSubtitleTracks(null)).toEqual([]);
  });
});
