import { describe, expect, it } from 'vitest';
import { isDistinctIpadEpisode, resolveIpadEpisodeUrl } from './episode-navigation';

describe('iPad Cinema episode playback identity', () => {
  const episodes = ['https://media.example/ep1.m3u8', 'https://media.example/ep2.m3u8'];
  it('selects the exact indexed episode without a stale direct fallback', () => {
    expect(resolveIpadEpisodeUrl(episodes, 1, 'https://old.example/ep1.m3u8')).toBe(episodes[1]);
    expect(resolveIpadEpisodeUrl(episodes, 2, 'https://old.example/ep1.m3u8')).toBe('');
    expect(resolveIpadEpisodeUrl(episodes, -1, 'https://old.example/ep1.m3u8')).toBe('');
    expect(resolveIpadEpisodeUrl(episodes, Number.NaN)).toBe('');
    expect(resolveIpadEpisodeUrl(episodes, 0.5)).toBe('');
  });
  it('allows a direct URL only when it is the single known episode', () => {
    expect(resolveIpadEpisodeUrl([], 0, episodes[0])).toBe(episodes[0]);
    expect(resolveIpadEpisodeUrl([], 1, episodes[0])).toBe('');
  });
  it('rejects a different episode index mapped to the same media URL', () => {
    const duplicated = [episodes[0], episodes[0]];
    expect(resolveIpadEpisodeUrl(duplicated, 1)).toBe('');
    expect(isDistinctIpadEpisode(duplicated, 1, 0, episodes[0])).toBe(false);
    expect(isDistinctIpadEpisode(episodes, 1, 0, episodes[0])).toBe(true);
    expect(isDistinctIpadEpisode(episodes, 0, 0, episodes[0])).toBe(true);
    expect(isDistinctIpadEpisode(episodes, 99, 0, episodes[0])).toBe(false);
  });
});
