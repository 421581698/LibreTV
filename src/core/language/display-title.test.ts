import { describe, expect, it } from 'vitest';
import { displayTitle } from './display-title';
import type { MediaIdentity } from '../contracts/media';

describe('Core display title', () => {
  const media: MediaIdentity = { id: 'tmdb:movie:1726', kind: 'movie', externalIds: { tmdb: '1726' },
    titles: [{ locale: 'zh-TW', title: '鋼鐵人' }, { locale: 'zh-CN', title: '钢铁侠' }], originalTitle: 'Iron Man' };
  it('selects the requested region regardless of input order', () => {
    expect(displayTitle(media)).toBe('钢铁侠');
    expect(displayTitle(media, 'zh-TW')).toBe('鋼鐵人');
  });
  it('uses original title when requested translation is unavailable', () => {
    expect(displayTitle(media, 'ja-JP')).toBe('Iron Man');
  });
});
