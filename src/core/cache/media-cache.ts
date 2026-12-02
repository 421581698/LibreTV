/** Identity-scoped metadata cache. It never stores URLs, API keys, or stream bytes. */
export interface CacheKey { mediaId: string; locale: string; revision?: string }
const MAX_ITEMS = 128;
const TTL_CAP_MS = 6 * 60 * 60_000;
type Entry<T> = { value: T; expiry: number };
export class MediaCache<T> {
  private entries = new Map<string, Entry<T>>();
  constructor(private readonly now: () => number = Date.now) {}
  static key(key: CacheKey): string {
    if (!/^(tmdb:(movie|tv):\d{1,12}|bangumi:\d{1,12})$/.test(key.mediaId)) {
      throw new Error('Unsupported catalogue identity');
    }
    const locale = key.locale.toLowerCase();
    if (!/^[a-z]{2}(?:-[a-z]{2})?$/.test(locale)) throw new Error('Invalid locale');
    if (key.revision && !/^[a-zA-Z0-9._-]{1,48}$/.test(key.revision)) throw new Error('Invalid cache revision');
    return JSON.stringify([key.mediaId,locale,key.revision || '']);
  }
  get(key: CacheKey): T | undefined {
    const id = MediaCache.key(key);
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (entry.expiry <= this.now()) { this.entries.delete(id); return undefined; }
    this.entries.delete(id); this.entries.set(id,entry);
    return entry.value;
  }
  set(key: CacheKey, value: T, ttlMs = 15 * 60_000): void {
    const id = MediaCache.key(key);
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) return;
    this.entries.delete(id);
    this.entries.set(id,{value,expiry:this.now()+Math.min(ttlMs,TTL_CAP_MS)});
    while (this.entries.size > MAX_ITEMS) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
  delete(key: CacheKey): void { this.entries.delete(MediaCache.key(key)); }
  clear(): void { this.entries.clear(); }
  get size(): number { return this.entries.size; }
}
