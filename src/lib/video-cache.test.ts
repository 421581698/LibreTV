import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { DEFAULT_CACHE_SETTINGS, normalizeCacheSettings, putCachedSegmentResilient } from './video-cache';

vi.mock('./db', () => ({
  db: { segmentMeta: { put: vi.fn() } },
}));

describe('video segment cache consistency', () => {
  const key = 'https://example.test/segment1.ts';
  let entries: Map<string, ArrayBuffer>;
  let cache: { put: ReturnType<typeof vi.fn>; match: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
  const put = (bytes: number[]) => putCachedSegmentResilient(key, new Uint8Array(bytes).buffer, {
    episodeKey: 'source:movie:0', index: 1, costMs: 12, settings: DEFAULT_CACHE_SETTINGS,
  });

  beforeEach(() => {
    entries = new Map();
    cache = {
      put: vi.fn(async (id: string, response: Response) => { entries.set(id, await response.arrayBuffer()); }),
      match: vi.fn(async (id: string) => entries.has(id) ? new Response(entries.get(id)) : undefined),
      delete: vi.fn(async (id: string) => entries.delete(id)),
    };
    vi.stubGlobal('caches', { open: vi.fn(async () => cache) });
    vi.mocked(db.segmentMeta.put).mockReset();
  });

  it('removes newly cached bytes if writing the IndexedDB metadata fails', async () => {
    vi.mocked(db.segmentMeta.put).mockRejectedValueOnce(new Error('IndexedDB blocked'));
    expect(await put([1, 2, 3])).toBe('failed');
    expect(entries.has(key)).toBe(false);
    expect(cache.delete).toHaveBeenCalledWith(key);
  });

  it('restores previously valid bytes when a replacement metadata write fails', async () => {
    entries.set(key, new Uint8Array([5, 6]).buffer);
    vi.mocked(db.segmentMeta.put).mockRejectedValueOnce(new Error('IndexedDB blocked'));
    expect(await put([8, 9])).toBe('failed');
    expect([...new Uint8Array(entries.get(key)!)]).toEqual([5, 6]);
  });

  it('accepts complete cache + metadata writes', async () => {
    expect(await put([7, 8])).toBe('ok');
    expect([...new Uint8Array(entries.get(key)!)]).toEqual([7, 8]);
    expect(db.segmentMeta.put).toHaveBeenCalledOnce();
  });

  it('falls back to finite defaults for malformed persisted quota settings', () => {
    const malformed = normalizeCacheSettings({
      maxTotalBytes: 'not-a-number', maxBytesPerEpisode: Infinity, horizonSeconds: NaN,
    });
    expect(malformed.maxTotalBytes).toBe(DEFAULT_CACHE_SETTINGS.maxTotalBytes);
    expect(malformed.maxBytesPerEpisode).toBe(DEFAULT_CACHE_SETTINGS.maxBytesPerEpisode);
    expect(malformed.horizonSeconds).toBe(DEFAULT_CACHE_SETTINGS.horizonSeconds);
  });
});
