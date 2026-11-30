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
