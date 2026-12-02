import { describe, expect, it } from 'vitest';
import { canWarmCinemaStandby, cinemaBufferAhead } from './standby-budget';

const healthy = {
  playing: true, visible: true, saveData: false, effectiveType: '4g',
  decodedHeight: 1080, position: 30, bufferedAhead: 20, audioCompatible: true,
};

describe('foreground first standby budget', () => {
  it('only permits predecoded standby when real video has sufficient buffer', () => {
    expect(canWarmCinemaStandby(healthy)).toBe(true);
    for (const patch of [
      { playing: false }, { visible: false }, { saveData: true },
      { effectiveType: 'slow-2g' }, { position: 1 }, { decodedHeight: 0 },
      { bufferedAhead: 5 }, { audioCompatible: false },
    ]) expect(canWarmCinemaStandby({ ...healthy, ...patch })).toBe(false);
  });
  it('does not count disjoint buffered time ahead of the playback head', () => {
    const video = {
      currentTime: 10,
      buffered: {
        length: 2, start: (i: number) => i === 0 ? 0 : 100,
        end: (i: number) => i === 0 ? 30 : 250,
      },
    } as unknown as HTMLVideoElement;
    expect(cinemaBufferAhead(video)).toBe(20);
    video.currentTime = 40;
    expect(cinemaBufferAhead(video)).toBe(0);
  });
});
