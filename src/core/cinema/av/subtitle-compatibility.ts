/**
 * Stage 08: subtitle container policy. Parsing/ASS rendering stays with
 * the existing player, which owns media lifecycle and downloaded user files.
 * No subtitle URL is fetched or uploaded by this module.
 */
export type CinemaSubtitleFormat = 'srt' | 'vtt' | 'ass' | 'ssa';
export type CinemaSubtitleRoute = 'native-vtt' | 'convert-srt-to-vtt' | 'existing-ass-renderer';

export interface CinemaSubtitleCapability {
  readonly format: CinemaSubtitleFormat;
  readonly route: CinemaSubtitleRoute;
  readonly requiresExternalRenderer: boolean;
}

const FORMATS: Readonly<Record<CinemaSubtitleFormat, CinemaSubtitleCapability>> = {
  vtt: { format: 'vtt', route: 'native-vtt', requiresExternalRenderer: false },
  srt: { format: 'srt', route: 'convert-srt-to-vtt', requiresExternalRenderer: false },
  ass: { format: 'ass', route: 'existing-ass-renderer', requiresExternalRenderer: true },
  ssa: { format: 'ssa', route: 'existing-ass-renderer', requiresExternalRenderer: true },
};

/** File-name format detection is only routing evidence, never proof of a valid subtitle. */
export function inspectCinemaSubtitleFormat(filename: string): CinemaSubtitleCapability | null {
  if (typeof filename !== 'string' || filename.length > 2048) return null;
  const clean = filename.split(/[?#]/, 1)[0];
  const match = /\.([a-z]{3})$/i.exec(clean);
  if (!match) return null;
  const key = match[1].toLowerCase();
  return key in FORMATS ? FORMATS[key as CinemaSubtitleFormat] : null;
}

export interface CinemaSubtitleTrack {
  readonly index: number;
  readonly label: string;
  readonly mode: 'disabled' | 'hidden' | 'showing';
}

/** Native textTracks are an independent capability from downloaded ASS/SSA tracks. */
export function inspectNativeCinemaSubtitleTracks(
  tracks: ArrayLike<Pick<TextTrack, 'label' | 'language' | 'mode'>> | null | undefined,
): CinemaSubtitleTrack[] {
  if (!tracks) return [];
  const result: CinemaSubtitleTrack[] = [];
  for (let index = 0; index < Math.min(tracks.length, 128); index++) {
    const track = tracks[index];
    if (!track) continue;
    const mode = track.mode;
    result.push({
      index,
      label: (track.label || track.language || `字幕 ${index + 1}`).slice(0, 120),
      mode: mode === 'showing' || mode === 'hidden' ? mode : 'disabled',
    });
  }
  return result;
}


/** Convert bounded local SRT into native WebVTT. Text is escaped, not HTML. */
export function convertCinemaSrtToVtt(input: string): string {
  if (input.length > 2_000_000) throw new Error('字幕文件过大');
  const blocks = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n/);
  if (blocks.length > 20000) throw new Error('字幕条目过多');
  const cues: string[] = [];
  const stamp = (value: string) => {
    const m = /^(\d{2,4}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
    if (!m) throw new Error('字幕时间格式无效');
    return { text: m.slice(1,4).join(':') + '.' + m[4], ms: ((Number(m[1])*60+Number(m[2]))*60+Number(m[3]))*1000+Number(m[4]) };
  };
  for (const block of blocks) {
    const lines = block.split('\n');
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const timing = /^(\S+)\s+-->\s+(\S+)$/.exec(lines.shift()?.trim() ?? '');
    if (!timing || !lines.length) throw new Error('字幕条目无效');
    const start = stamp(timing[1]), end = stamp(timing[2]);
    if (end.ms <= start.ms) throw new Error('字幕结束时间无效');
    cues.push(start.text + ' --> ' + end.text + '\n' + lines.join('\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'));
  }
  return 'WEBVTT\n\n' + cues.join('\n\n') + '\n';
}
