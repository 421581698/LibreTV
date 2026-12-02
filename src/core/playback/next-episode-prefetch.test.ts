import { describe, expect, it } from 'vitest';
import { selectIpadNextEpisodePrefetch } from './next-episode-prefetch';

const episodes = [
  'https://media.example/episode-1.m3u8',
  'https://media.example/episode-2.m3u8',
  'https://media.example/episode-3.m3u8',
];
const ready = {
  episodes, currentIndex: 0, currentUrl: episodes[0],
  position: 1150, duration: 1200, playing: true,
  autoplayNext: true, visible: true, saveData: false,
  effectiveType: '4g',
};

describe('iPad near-end next-episode preparation policy', () => {
  it('selects exactly the next unique safe HLS episode only near the end', () => {
    expect(selectIpadNextEpisodePrefetch(ready)).toEqual({ url: episodes[1], index: 1 });
    expect(selectIpadNextEpisodePrefetch({ ...ready, position: 600 })).toBeNull();
    expect(selectIpadNextEpisodePrefetch({ ...ready, currentIndex: 2, currentUrl: episodes[2] })).toBeNull();
    expect(selectIpadNextEpisodePrefetch({ ...ready, position: 1200 })).toBeNull();
  });
  it('never competes while startup is unconfirmed, paused, hidden or data saver is on', () => {
    for (const patch of [
      { position: 0 }, { duration: NaN }, { duration: 30 },
      { playing: false }, { visible: false }, { saveData: true },
      { autoplayNext: false }, { effectiveType: '2g' },
    ]) expect(selectIpadNextEpisodePrefetch({ ...ready, ...patch })).toBeNull();
  });
  it('rejects duplicate, invalid, private-network and non-HLS routes', () => {
    for (const url of [
      episodes[0], 'http://localhost/next.m3u8',
      'http://192.168.1.2/next.m3u8', 'https://media.example/next.mp4',
    ]) expect(selectIpadNextEpisodePrefetch({
      ...ready, episodes: [episodes[0], url],
    })).toBeNull();
  });
});
