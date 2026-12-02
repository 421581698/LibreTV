import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('dexie', () => {
  function makeTable(idKey: string) {
    const rows = new Map<string, Record<string, unknown>>();
    return {
      put: async (entry: Record<string, unknown>) => {
        rows.set(String(entry[idKey]), { ...entry });
      },
      bulkPut: async (entries: Record<string, unknown>[]) => {
        for (const entry of entries) rows.set(String(entry[idKey]), { ...entry });
      },
      toArray: async () => Array.from(rows.values()),
      clear: async () => { rows.clear(); },
      delete: async (key: string) => { rows.delete(key); },
      get: async (key: string) => rows.get(key),
      update: async (key: string, changes: Record<string, unknown>) => {
        const previous = rows.get(String(key));
        if (!previous) return 0;
        rows.set(String(key), { ...previous, ...changes });
        return 1;
      },
      count: async () => rows.size,
      bulkDelete: async (keys: string[]) => { for (const key of keys) rows.delete(String(key)); },
      orderBy: (field: string) => ({
        limit: (count: number) => ({
          toArray: async () => [...rows.values()]
            .sort((a, b) => Number(a[field]) - Number(b[field])).slice(0, count),
        }),
      }),
      snapshot: () => new Map([...rows].map(([key, value]) => [key, { ...value }])),
      restore: (snapshot: Map<string, Record<string, unknown>>) => {
        rows.clear();
        for (const [key, value] of snapshot) rows.set(key, { ...value });
      },
    };
  }
  class MockDexie {
    history = makeTable('id');
    favorites = makeTable('id');
    progress = makeTable('key');
    searchHistory = makeTable('text');
    liveProbe = makeTable('url');
    segmentMeta = makeTable('key');
    downloads = makeTable('id');
    fridayTaskEvents = makeTable('eventId');
    version() {
      return { stores: () => ({ upgrade: () => undefined }) };
    }
    async transaction(...args: unknown[]) {
      const action = args[args.length - 1] as () => Promise<unknown>;
      const tables = args.slice(1, -1) as Array<{
        snapshot: () => Map<string, Record<string, unknown>>;
        restore: (snapshot: Map<string, Record<string, unknown>>) => void;
      }>;
      const snapshots = tables.map((table) => table.snapshot());
      try { return await action(); }
      catch (error) {
        tables.forEach((table, i) => table.restore(snapshots[i]));
        throw error;
      }
    }
  }
  return { default: MockDexie };
});

vi.mock('./persist-storage', () => ({
  PERSIST_KEY: 'libretv-settings',
  flushPendingPersist: vi.fn(),
}));

import { db, exportConfig, importConfig } from './db';
import { syncCatalogueFavoriteTitle } from '@/core/state/refresh-favorite-title';

const settings = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => settings.get(key) ?? null,
  setItem: (key: string, value: string) => { settings.set(key, value); },
  removeItem: (key: string) => { settings.delete(key); },
});

afterEach(async () => {
  settings.clear();
  await Promise.all([db.history.clear(), db.favorites.clear(), db.progress.clear(), db.searchHistory.clear()]);
});

describe('config backup/import round trip', () => {
  it('restores modern history fields and exact timestamps, favorites, progress and search history', async () => {
    const history = {
      id: '["s","v"]', sourceKey: 's', vodId: 'v', sourceUrl: 'https://example.com',
      title: 'Movie', mediaId: 'tmdb:movie:1726', identityTitles: ['Movie', '电影'],
      pic: 'poster', typeName: 'Drama', year: '2026', area: 'CN',
      episodeIndex: 3, totalEpisodes: 12, playbackPosition: 123, duration: 500,
      timestamp: 1700000000000,
    };
    await db.history.put(history);
    await db.favorites.put({
      id: '["s","v"]', sourceKey: 's', sourceName: 'Source', vodId: 'v',
      title: 'Movie', addedAt: 1700000000001,
    });
    await db.progress.put({ key: 's_v_3', position: 123, duration: 500, updatedAt: 1700000000002 });
    await db.searchHistory.put({ text: 'Movie', timestamp: 1700000000003 });
    settings.set('libretv-settings', '{"state":{"theme":"dark"}}');

    const backup = await exportConfig();
    await Promise.all([db.history.clear(), db.favorites.clear(), db.progress.clear(), db.searchHistory.clear()]);
    settings.clear();
    await importConfig(backup);

    expect(await db.history.toArray()).toEqual([history]);
    expect((await db.favorites.toArray())[0]).toMatchObject({
      sourceKey: 's', vodId: 'v', title: 'Movie', addedAt: 1700000000001,
    });
    expect(await db.progress.toArray()).toEqual([
      { key: 's_v_3', position: 123, duration: 500, updatedAt: 1700000000002 },
    ]);
    expect(await db.searchHistory.toArray()).toEqual([
      { text: 'Movie', timestamp: 1700000000003 },
    ]);
    expect(settings.get('libretv-settings')).toBe('{"state":{"theme":"dark"}}');
  });

  it('restores validated history title aliases without importing arbitrary values', async () => {
    await importConfig(JSON.stringify({
      name: 'LibreTV-Settings',
      data: { viewingHistory: JSON.stringify([{
        sourceKey: 's', vodId: 'v', title: 'Movie',
        identityTitles: ['Movie', 42, '', '  ', '电影'],
      }]) },
    }));
    expect((await db.history.toArray())[0].identityTitles).toEqual(['Movie', '电影']);
  });

  it('migrates legacy history without losing its original playback timestamp', async () => {
    await importConfig(JSON.stringify({
      name: 'LibreTV-Settings',
      data: {
        viewingHistory: JSON.stringify([{
          sourceCode: 'old-source', vod_id: 'old-id', title: 'Classic',
          episodes: ['e1', 'e2'], timestamp: 1700000000000,
        }]),
      },
    }));
    expect((await db.history.toArray())[0]).toMatchObject({
      sourceKey: 'old-source', vodId: 'old-id', totalEpisodes: 2,
      timestamp: 1700000000000,
    });
  });

  it('does not mutate settings when a later backup section is malformed', async () => {
    settings.set('libretv-settings', '{"state":"previous"}');
    await expect(importConfig(JSON.stringify({
      name: 'LibreTV-Settings',
      data: { 'libretv-settings': '{"state":"incoming"}', viewingHistory: '{' },
    }))).rejects.toThrow();
    expect(settings.get('libretv-settings')).toBe('{"state":"previous"}');
  });
});

describe('catalogue favorite title reconciliation', () => {
  it('updates only the label for an exact TMDB favorite, preserving original record identity and timestamp', async () => {
    const record = {
      id: JSON.stringify(['tmdb:movie','1726']), sourceKey:'tmdb:movie',
      sourceName:'TMDB', vodId:'1726', title:'钢铁人', addedAt:1700000000000,
      pic:'poster.jpg',
    };
    await db.favorites.put(record);
    expect(await syncCatalogueFavoriteTitle('tmdb:movie','1726','钢铁侠')).toBe(true);
    expect(await db.favorites.get(record.id)).toEqual({...record,title:'钢铁侠'});
    expect(await syncCatalogueFavoriteTitle('tmdb:movie','1726','钢铁侠')).toBe(false);
    expect(await syncCatalogueFavoriteTitle('cms','1726','another movie')).toBe(false);
    expect(await db.favorites.get(record.id)).toEqual({...record,title:'钢铁侠'});
  });
});

describe('bounded runtime and imported playback progress', () => {
  it('clamps per-episode and title-level runtime positions to the real duration', async () => {
    const { saveProgress, updateHistoryProgress, upsertHistory, progressKeyOf } = await import('./db');
    await saveProgress('s', 'v', 2, 999, 100);
    expect((await db.progress.get(progressKeyOf('s', 'v', 2)))?.position).toBe(100);
    await upsertHistory({
      sourceKey: 's', vodId: 'v', title: 'Movie', episodeIndex: 2, totalEpisodes: 3,
      playbackPosition: 999, duration: 100, timestamp: 1,
    });
    expect((await db.history.toArray())[0].playbackPosition).toBe(100);
    await updateHistoryProgress('s', 'v', 999, 80, 2);
    expect((await db.history.toArray())[0]).toMatchObject({ playbackPosition: 80, duration: 80 });
    await updateHistoryProgress('s', 'v', 999, 0, 2);
    expect((await db.history.toArray())[0]).toMatchObject({ playbackPosition: 80, duration: 80 });
  });

  it('clamps malformed imported positions and rejects unusable progress durations', async () => {
    const { progressKeyOf } = await import('./db');
    await importConfig(JSON.stringify({ name: 'LibreTV-Settings', data: {
      viewingHistory: JSON.stringify([{ sourceKey: 's', vodId: 'v', title: 'Movie',
        episodeIndex: 1, playbackPosition: 900, duration: 120 }]),
      viewingProgress: JSON.stringify([
        { key: progressKeyOf('s', 'v', 1), position: 900, duration: 120 },
        { key: progressKeyOf('s', 'v', 2), position: 50, duration: 0 },
      ]),
    } }));
    expect((await db.history.toArray())[0].playbackPosition).toBe(120);
    expect(await db.progress.toArray()).toMatchObject([
      { key: progressKeyOf('s', 'v', 1), position: 120, duration: 120 },
    ]);
  });

  it('commits insertion and history trimming in a single search-history transaction', async () => {
    const { addSearchHistory } = await import('./db');
    const transaction = vi.spyOn(db, 'transaction');
    try {
      await addSearchHistory('Movie');
      expect(transaction).toHaveBeenCalledWith('rw', db.searchHistory, expect.any(Function));
      expect(await db.searchHistory.toArray()).toMatchObject([{ text: 'Movie' }]);
    } finally {
      transaction.mockRestore();
    }
  });

  it('replaces probe rows inside one IndexedDB transaction', async () => {
    const { replaceLiveProbeResults } = await import('./db');
    const transaction = vi.spyOn(db, 'transaction');
    try {
      await db.liveProbe.put({ url: 'old', timestamp: 1 } as never);
      await replaceLiveProbeResults({ new: { url: 'new', timestamp: 2 } as never });
      expect(transaction).toHaveBeenCalledWith('rw', db.liveProbe, expect.any(Function));
      expect(await db.liveProbe.toArray()).toMatchObject([{ url: 'new', timestamp: 2 }]);
    } finally {
      transaction.mockRestore();
      await db.liveProbe.clear();
    }
  });
});


describe('transactional failure injection', () => {
  it('rolls back a search-history insertion when oldest-row eviction fails', async () => {
    const { addSearchHistory, MAX_SEARCH_HISTORY } = await import('./db');
    for (let i = 0; i < MAX_SEARCH_HISTORY; i++) await addSearchHistory(`film-${i}`);
    const before = await db.searchHistory.toArray();
    const deletion = vi.spyOn(db.searchHistory, 'bulkDelete').mockRejectedValueOnce(new Error('disk full'));
    try {
      await expect(addSearchHistory('new-film')).rejects.toThrow('disk full');
      expect(await db.searchHistory.toArray()).toEqual(before);
    } finally { deletion.mockRestore(); }
  });

  it('rolls back a probe-cache replacement when its bulk write fails', async () => {
    const { replaceLiveProbeResults } = await import('./db');
    await db.liveProbe.put({ url: 'previous', timestamp: 100 } as never);
    const write = vi.spyOn(db.liveProbe, 'bulkPut').mockRejectedValueOnce(new Error('disk full'));
    try {
      await expect(replaceLiveProbeResults({ next: { url: 'next', timestamp: 200 } as never }))
        .rejects.toThrow('disk full');
      expect(await db.liveProbe.toArray()).toMatchObject([{ url: 'previous', timestamp: 100 }]);
    } finally {
      write.mockRestore();
      await db.liveProbe.clear();
    }
  });
});
