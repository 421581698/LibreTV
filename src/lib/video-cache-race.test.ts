import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { clearVideoCache, DEFAULT_CACHE_SETTINGS, deleteEpisodeCache, enforceQuota, putCachedSegmentResilient } from './video-cache';

vi.mock('./db', () => ({
  db: { segmentMeta: {
    put: vi.fn(), toArray: vi.fn(), clear: vi.fn(), delete: vi.fn(), bulkDelete: vi.fn(),
    where: vi.fn(), get: vi.fn(), update: vi.fn(),
  } },
}));

type Meta = { key: string; episodeKey: string; bytes: number; lastAccess: number };

describe('CacheStorage + IndexedDB mutation ordering', () => {
  const key = 'https://media.example/segment.ts';
  const episodeKey = 's:v:1';
  const metaMock = db.segmentMeta as unknown as Record<
    'put' | 'toArray' | 'clear' | 'delete' | 'bulkDelete' | 'where', ReturnType<typeof vi.fn>
  >;
  let segments: Map<string, ArrayBuffer>;
  let metas: Map<string, Meta>;
  let cache: {
    put: ReturnType<typeof vi.fn>;
    match: ReturnType<typeof vi.fn>;
    delete: ReturnType<typeof vi.fn>;
  };
  let store: { open: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };

  const write = () => putCachedSegmentResilient(key, new Uint8Array([1, 2, 3]).buffer, {
    episodeKey, index: 1, costMs: 10, settings: DEFAULT_CACHE_SETTINGS,
  });

  beforeEach(() => {
    segments = new Map();
    metas = new Map();
    cache = {
      match: vi.fn(async (id: string) => segments.has(id) ? new Response(segments.get(id)) : undefined),
      put: vi.fn(async (id: string, response: Response) => { segments.set(id, await response.arrayBuffer()); }),
      delete: vi.fn(async (id: string) => segments.delete(id)),
    };
    store = {
      open: vi.fn(async () => cache),
      delete: vi.fn(async () => { segments.clear(); return true; }),
    };
    vi.stubGlobal('caches', store);
    metaMock.put.mockReset().mockImplementation(async (item) => { metas.set(item.key, item); });
    metaMock.toArray.mockReset().mockImplementation(async () => [...metas.values()] as never);
    metaMock.clear.mockReset().mockImplementation(async () => { metas.clear(); });
    metaMock.delete.mockReset().mockImplementation(async (id) => { metas.delete(id); });
    metaMock.bulkDelete.mockReset().mockImplementation(async (ids: string[]) => { ids.forEach((id: string) => metas.delete(id)); });
    metaMock.where.mockReset().mockImplementation(() => ({
      equals: (episode: string) => ({
        toArray: async () => [...metas.values()].filter(m => m.episodeKey === episode),
      }),
    }) as never);
  });

  function blockIndexWrite() {
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>(resolve => { started = resolve; });
    const unblock = new Promise<void>(resolve => { release = resolve; });
    metaMock.put.mockImplementationOnce(async item => {
      started();
      await unblock;
      metas.set(item.key, item);
    });
    return { entered, release: () => release() };
  }

  it('clear after an in-flight write leaves neither bytes nor metadata', async () => {
    const gate = blockIndexWrite();
    const writing = write();
    await gate.entered;
    const clearing = clearVideoCache();
    await Promise.resolve();
    expect(store.delete).not.toHaveBeenCalled();
    gate.release();
    expect(await writing).toBe('ok');
    await clearing;
    expect(segments.size).toBe(0);
    expect(metas.size).toBe(0);
  });

  it('deleteEpisode after an in-flight write removes the completed episode', async () => {
    const gate = blockIndexWrite();
    const writing = write();
    await gate.entered;
    const deleting = deleteEpisodeCache(episodeKey);
    await Promise.resolve();
    expect(cache.delete).not.toHaveBeenCalled();
    gate.release();
    expect(await writing).toBe('ok');
    await deleting;
    expect(segments.has(key)).toBe(false);
    expect(metas.has(key)).toBe(false);
  });

  it('eviction never observes a half-written segment', async () => {
    const gate = blockIndexWrite();
    const writing = write();
    await gate.entered;
    const evicting = enforceQuota({ ...DEFAULT_CACHE_SETTINGS, maxTotalBytes: 1, maxBytesPerEpisode: 1 });
    await Promise.resolve();
    expect(db.segmentMeta.toArray).not.toHaveBeenCalled();
    gate.release();
    expect(await writing).toBe('ok');
    expect(await evicting).toBe(1);
    expect(metas.size).toBe(0);
    expect(segments.size).toBe(0);
  });
});
