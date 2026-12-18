import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { BrowserCache, CACHE_SCHEMA_VERSION } from './browser-cache';

class MemoryStorageStub implements Storage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  clear() { this.map.clear(); }
  getItem(key: string) { return this.map.has(key) ? this.map.get(key)! : null; }
  key(index: number) { return [...this.map.keys()][index] ?? null; }
  removeItem(key: string) { this.map.delete(key); }
  setItem(key: string, value: string) { this.map.set(key, String(value)); }
}

describe('BrowserCache 三级缓存（无 IndexedDB 环境下验证内存 + sessionStorage 与降级）', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', new MemoryStorageStub());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('写入后从内存命中，清空内存后从 sessionStorage 回填', async () => {
    const cache = new BrowserCache();
    await cache.set('public-meta', 'config', { images: { base: 'x' } }, { ttlMs: 60_000 });
    expect(cache.getMemory('public-meta', 'config')).toEqual({ images: { base: 'x' } });
    expect(await cache.get('public-meta', 'config')).toEqual({ images: { base: 'x' } });

    const revived = new BrowserCache();
    expect(await revived.get('public-meta', 'config')).toEqual({ images: { base: 'x' } });
    expect(revived.getMemory('public-meta', 'config')).toEqual({ images: { base: 'x' } });
  });

  it('命名空间隔离：不同 namespace 互不可见，clearNamespace 只清自己的条目', async () => {
    const cache = new BrowserCache();
    await cache.set('public-meta', 'k', 'public', { ttlMs: 60_000 });
    await cache.set('account:1', 'k', 'private', { ttlMs: 60_000 });
    expect(await cache.get('public-meta', 'k')).toBe('public');
    expect(await cache.get('account:1', 'k')).toBe('private');

    await cache.clearNamespace('account:1');
    expect(await cache.get('account:1', 'k')).toBeUndefined();
    expect(await cache.get('public-meta', 'k')).toBe('public');
  });

  it('TTL 过期与损坏条目的读取丢弃与清理', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'));
    const cache = new BrowserCache();
    await cache.set('public-meta', 'trending', [1, 2, 3], { ttlMs: 1000 });
    expect(await cache.get('public-meta', 'trending')).toEqual([1, 2, 3]);
    vi.advanceTimersByTime(1500);
    expect(await cache.get('public-meta', 'trending')).toBeUndefined();
    await cache.set('public-meta', 'fresh', 'ok', { ttlMs: 60_000 });
    sessionStorage.setItem('libretv:ipadcache:v1:public-meta::broken', '{not-json');
    const removed = await cache.cleanupExpired();
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(sessionStorage.getItem('libretv:ipadcache:v1:public-meta::broken')).toBeNull();
    expect(await cache.get('public-meta', 'fresh')).toBe('ok');
  });

  it('旧版本记录视为过期；非法 TTL 不写入；超容量时淘汰最旧（内存 60 条上限）', async () => {
    const cache = new BrowserCache();
    await cache.set('public-meta', 'x', 'y', { ttlMs: 0 });
    expect(cache.memorySize).toBe(0);

    sessionStorage.setItem('libretv:ipadcache:v1:public-meta::legacy', JSON.stringify({
      value: 'v0', expiresAt: Date.now() + 60_000, size: 1, version: CACHE_SCHEMA_VERSION - 1,
    }));
    expect(await cache.get('public-meta', 'legacy')).toBeUndefined();

    for (let i = 0; i < 80; i++) await cache.set('public-meta', `k${i}`, i, { ttlMs: 60_000 });
    expect(cache.memorySize).toBeLessThanOrEqual(60);
    expect(cache.getMemory('public-meta', 'k79')).toBe(79);
    expect(cache.getMemory('public-meta', 'k0')).toBeUndefined();
  });

  it('sessionStorage 不可用（隐私模式抛错）时静默降级，不抛错', async () => {
    vi.stubGlobal('sessionStorage', {
      get length() { throw new Error('denied'); },
      clear() { throw new Error('denied'); },
      getItem() { throw new Error('denied'); },
      key() { throw new Error('denied'); },
      removeItem() { throw new Error('denied'); },
      setItem() { throw new Error('denied'); },
    });
    const cache = new BrowserCache();
    await expect(cache.set('public-meta', 'k', 'v', { ttlMs: 60_000 })).resolves.toBeUndefined();
    expect(await cache.get('public-meta', 'k')).toBe('v');
    await expect(cache.cleanupExpired()).resolves.toBe(0);
  });
});
