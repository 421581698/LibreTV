import { describe, expect, it } from 'vitest';
import { historyIdFor, progressIdFor, progressPrefixFor, progressEpisodeIndexFor } from './history-id';

describe('history and playback progress identity', () => {
  it('does not collide when source and video IDs include underscores', () => {
    expect(historyIdFor('a_b', 'c')).not.toBe(historyIdFor('a', 'b_c'));
    expect(progressIdFor('a_b', 'c', 1)).not.toBe(progressIdFor('a', 'b_c', 1));
  });
  it('reads canonical episode keys for exactly one resource, even with embedded underscores', () => {
    const prefix = progressPrefixFor('a_b', 'c');
    const exact = progressIdFor('a_b', 'c', 12);
    expect(exact.startsWith(prefix)).toBe(true);
    expect(progressIdFor('a', 'b_c', 12).startsWith(prefix)).toBe(false);
    expect(progressEpisodeIndexFor(exact, 'a_b', 'c')).toBe(12);
    expect(progressEpisodeIndexFor(exact, 'a', 'b_c')).toBeNull();
    expect(progressEpisodeIndexFor('a_b_c_12', 'a_b', 'c')).toBeNull();
    expect(progressEpisodeIndexFor('["a_b","c",-1]', 'a_b', 'c')).toBeNull();
  });
  it('reads canonical Unicode resource keys without collisions', () => {
    const key = progressIdFor('资源站_一', '电影:2026', 3);
    expect(key.startsWith(progressPrefixFor('资源站_一', '电影:2026'))).toBe(true);
    expect(progressEpisodeIndexFor(key, '资源站_一', '电影:2026')).toBe(3);
  });
  it('preserves punctuation and Unicode without collisions', () => {
    expect(historyIdFor('资源站/一', '电影:2026')).not.toBe(historyIdFor('资源站', '一/电影:2026'));
  });
});
