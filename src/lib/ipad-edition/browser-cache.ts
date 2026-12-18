/**
 * iPad Edition 浏览器三级缓存（P08）：
 *   1) 内存 LRU（最快，页面生命周期内）
 *   2) sessionStorage（同标签页会话内）
 *   3) IndexedDB（跨会话持久化，带版本、TTL、容量与命名空间隔离）
 *
 * 约束：
 * - 仅存放公开元数据（如 TMDB 配置、热榜、海报地址列表），绝不存放账户、令牌、播放地址或视频流。
 * - 每次读写都带 `namespace`，不同用户/功能互不可见（数据隔离）。
 * - 版本号升级时自动清理旧版本记录；过期条目读取时丢弃并异步删除。
 * - 任何一层不可用（隐私模式、配额满、IndexedDB 被禁用）都静默降级，不抛错、不影响页面。
 */

export interface CacheRecord<T = unknown> {
  value: T;
  expiresAt: number;
  size: number;
  version: number;
}

const DB_NAME = 'libretv-ipad-cache';
const DB_STORE = 'entries';
const DB_VERSION = 1;
/** 结构版本：调整序列化格式时递增，旧条目自动失效。 */
export const CACHE_SCHEMA_VERSION = 1;

const MEMORY_MAX_ENTRIES = 60;
const SESSION_MAX_ENTRIES = 40;
const IDB_MAX_ENTRIES = 300;
const IDB_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const SESSION_PREFIX = 'libretv:ipadcache:v1:';

function nowMs(): number {
  return Date.now();
}

function approxSize(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return typeof json === 'string' ? json.length : 0;
  } catch {
    return 0;
  }
}

function fullKey(namespace: string, key: string): string {
  return `${namespace}::${key}`;
}

function isExpired(record: CacheRecord | undefined | null, now = nowMs()): boolean {
  if (!record) return true;
  if (record.version !== CACHE_SCHEMA_VERSION) return true;
  return typeof record.expiresAt !== 'number' || record.expiresAt <= now;
}

/** 内存 LRU 层。 */
class MemoryLayer {
  private readonly map = new Map<string, CacheRecord>();

  get(full: string): CacheRecord | undefined {
    const record = this.map.get(full);
    if (!record) return undefined;
    if (isExpired(record)) {
      this.map.delete(full);
      return undefined;
    }
    // 命中即刷新 LRU 顺序。
    this.map.delete(full);
    this.map.set(full, record);
    return record;
  }

  set(full: string, record: CacheRecord): void {
    if (this.map.has(full)) this.map.delete(full);
    this.map.set(full, record);
    while (this.map.size > MEMORY_MAX_ENTRIES) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  delete(full: string): void {
    this.map.delete(full);
  }

  clearNamespace(namespace: string): void {
    const prefix = `${namespace}::`;
    for (const key of [...this.map.keys()]) {
      if (key.startsWith(prefix)) this.map.delete(key);
    }
  }

  get size(): number {
    return this.map.size;
  }
}

function getSessionStorage(): Storage | null {
  try {
    const storage = (globalThis as { sessionStorage?: Storage }).sessionStorage;
    if (!storage) return null;
    const probe = `${SESSION_PREFIX}__probe__`;
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

/** sessionStorage 层（同标签页会话内有效）。 */
class SessionLayer {
  get(full: string): CacheRecord | undefined {
    const storage = getSessionStorage();
    if (!storage) return undefined;
    try {
      const raw = storage.getItem(SESSION_PREFIX + full);
      if (!raw) return undefined;
      const record = JSON.parse(raw) as CacheRecord;
      if (isExpired(record)) {
        storage.removeItem(SESSION_PREFIX + full);
        return undefined;
      }
      return record;
    } catch {
      return undefined;
    }
  }

  set(full: string, record: CacheRecord): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
      const ourKeys = this.keys(storage);
      // 超过上限时淘汰最早写入的条目。
      while (ourKeys.length >= SESSION_MAX_ENTRIES) {
        const oldest = ourKeys.shift();
        if (oldest === undefined) break;
        storage.removeItem(oldest);
      }
      storage.setItem(SESSION_PREFIX + full, JSON.stringify(record));
    } catch {
      // 配额满或被禁用：降级为无会话缓存。
    }
  }

  delete(full: string): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
      storage.removeItem(SESSION_PREFIX + full);
    } catch {
      /* ignore */
    }
  }

  clearNamespace(namespace: string): void {
    const storage = getSessionStorage();
    if (!storage) return;
    try {
      const prefix = SESSION_PREFIX + `${namespace}::`;
      for (const key of this.keys(storage)) {
        if (key.startsWith(prefix)) storage.removeItem(key);
      }
    } catch {
      /* ignore */
    }
  }

  cleanupExpired(): number {
    const storage = getSessionStorage();
    if (!storage) return 0;
    let removed = 0;
    try {
      for (const key of this.keys(storage)) {
        try {
          const record = JSON.parse(storage.getItem(key) || 'null') as CacheRecord | null;
          if (isExpired(record)) {
            storage.removeItem(key);
            removed++;
          }
        } catch {
          storage.removeItem(key);
          removed++;
        }
      }
    } catch {
      /* ignore */
    }
    return removed;
  }

  private keys(storage: Storage): string[] {
    const result: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(SESSION_PREFIX)) result.push(key);
    }
    return result;
  }
}

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      if (!factory) {
        resolve(null);
        return;
      }
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DB_STORE)) {
          db.createObjectStore(DB_STORE, { keyPath: 'k' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

interface IdbEntry {
  k: string;
  namespace: string;
  value: unknown;
  expiresAt: number;
  size: number;
  version: number;
  updatedAt: number;
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T | null> {
  return new Promise((resolve) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

/** IndexedDB 持久层（跨会话）。 */
class IdbLayer {
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private available = true;

  private db(): Promise<IDBDatabase | null> {
    if (!this.available) return Promise.resolve(null);
    if (!this.dbPromise) {
      this.dbPromise = openIdb().then((db) => {
        if (!db) this.available = false;
        return db;
      });
    }
    return this.dbPromise;
  }

  async get(full: string): Promise<CacheRecord | undefined> {
    const db = await this.db();
    if (!db) return undefined;
    try {
      const tx = db.transaction(DB_STORE, 'readonly');
      const entry = await idbRequest<IdbEntry | undefined>(tx.objectStore(DB_STORE).get(full));
      if (!entry) return undefined;
      const record: CacheRecord = { value: entry.value, expiresAt: entry.expiresAt, size: entry.size, version: entry.version };
      if (isExpired(record)) {
        void this.delete(full);
        return undefined;
      }
      return record;
    } catch {
      return undefined;
    }
  }

  async set(full: string, namespace: string, record: CacheRecord): Promise<void> {
    const db = await this.db();
    if (!db) return;
    try {
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      const entry: IdbEntry = {
        k: full, namespace, value: record.value, expiresAt: record.expiresAt,
        size: record.size, version: record.version, updatedAt: nowMs(),
      };
      store.put(entry);
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
      await this.enforceCapacity(db);
    } catch {
      /* 配额满等异常：静默忽略 */
    }
  }

  async delete(full: string): Promise<void> {
    const db = await this.db();
    if (!db) return;
    try {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).delete(full);
    } catch {
      /* ignore */
    }
  }

  async clearNamespace(namespace: string): Promise<void> {
    const db = await this.db();
    if (!db) return;
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const store = tx.objectStore(DB_STORE);
        const request = store.openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const entry = cursor.value as IdbEntry;
          if (entry.namespace === namespace) cursor.delete();
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      /* ignore */
    }
  }

  /** 清理过期 / 旧版本条目；返回删除条数。 */
  async cleanup(now = nowMs()): Promise<number> {
    const db = await this.db();
    if (!db) return 0;
    let removed = 0;
    try {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(DB_STORE, 'readwrite');
        const request = tx.objectStore(DB_STORE).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const entry = cursor.value as IdbEntry;
          if (entry.version !== CACHE_SCHEMA_VERSION || entry.expiresAt <= now) {
            cursor.delete();
            removed++;
          }
          cursor.continue();
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch {
      /* ignore */
    }
    return removed;
  }

  /** 容量控制：条目数或总字节超限时按更新时间淘汰最旧条目。 */
  private async enforceCapacity(db: IDBDatabase): Promise<void> {
    try {
      const entries = await new Promise<IdbEntry[]>((resolve) => {
        const tx = db.transaction(DB_STORE, 'readonly');
        const request = tx.objectStore(DB_STORE).getAll();
        request.onsuccess = () => resolve((request.result || []) as IdbEntry[]);
        request.onerror = () => resolve([]);
      });
      let total = entries.reduce((sum, item) => sum + (item.size || 0), 0);
      let count = entries.length;
      if (count <= IDB_MAX_ENTRIES && total <= IDB_MAX_TOTAL_BYTES) return;
      entries.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
      const tx = db.transaction(DB_STORE, 'readwrite');
      const store = tx.objectStore(DB_STORE);
      for (const item of entries) {
        if (count <= IDB_MAX_ENTRIES && total <= IDB_MAX_TOTAL_BYTES) break;
        store.delete(item.k);
        total -= item.size || 0;
        count--;
      }
    } catch {
      /* ignore */
    }
  }
}

export interface BrowserCacheSetOptions {
  /** 生存时间（毫秒），默认 10 分钟。 */
  ttlMs?: number;
}

/**
 * 三级缓存门面。所有方法都不会抛错：
 * get 命中内存 → sessionStorage → IndexedDB（命中后回填上层）；
 * set 同时写三层；delete / clearNamespace 同步清理三层。
 */
export class BrowserCache {
  private readonly memory = new MemoryLayer();
  private readonly session = new SessionLayer();
  private readonly idb = new IdbLayer();

  async get<T>(namespace: string, key: string): Promise<T | undefined> {
    const full = fullKey(namespace, key);
    const fromMemory = this.memory.get(full);
    if (fromMemory) return fromMemory.value as T;

    const fromSession = this.session.get(full);
    if (fromSession) {
      this.memory.set(full, fromSession);
      return fromSession.value as T;
    }

    const fromIdb = await this.idb.get(full);
    if (fromIdb) {
      this.memory.set(full, fromIdb);
      this.session.set(full, fromIdb);
      return fromIdb.value as T;
    }
    return undefined;
  }

  /** 只读内存层的同步接口（用于首帧渲染，不等待 IndexedDB）。 */
  getMemory<T>(namespace: string, key: string): T | undefined {
    return this.memory.get(fullKey(namespace, key))?.value as T | undefined;
  }

  async set<T>(namespace: string, key: string, value: T, options: BrowserCacheSetOptions = {}): Promise<void> {
    const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return;
    const size = approxSize(value);
    const record: CacheRecord<T> = { value, expiresAt: nowMs() + ttlMs, size, version: CACHE_SCHEMA_VERSION };
    const full = fullKey(namespace, key);
    this.memory.set(full, record);
    this.session.set(full, record);
    await this.idb.set(full, namespace, record);
  }

  async delete(namespace: string, key: string): Promise<void> {
    const full = fullKey(namespace, key);
    this.memory.delete(full);
    this.session.delete(full);
    await this.idb.delete(full);
  }

  async clearNamespace(namespace: string): Promise<void> {
    this.memory.clearNamespace(namespace);
    this.session.clearNamespace(namespace);
    await this.idb.clearNamespace(namespace);
  }

  /** 清理过期 / 旧版本记录；在页面空闲或挂载时调用。 */
  async cleanupExpired(): Promise<number> {
    let removed = this.session.cleanupExpired();
    removed += await this.idb.cleanup();
    return removed;
  }

  get memorySize(): number {
    return this.memory.size;
  }
}

export const browserCache = new BrowserCache();

/** 仅公开元数据使用的命名空间，避免与账户/个人数据混用。 */
export const PUBLIC_META_NAMESPACE = 'public-meta';
