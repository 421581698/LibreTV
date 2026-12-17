import { publicTmdbImageCacheHeaders, publicTmdbImageRequestKey } from './image-cache-policy';
import { posterDigest, regionalPosterStore, type RegionalPosterStore } from './image-regional-cache';

type Upstream = { res: Response; finalUrl: string };
type BlobRecord = { blob: Blob; refs: number };
type Entry = { digest: string; headers: Record<string,string>; expiresAt: number; sharedExpiresAt: number; fromRegional: boolean };
type Outcome = { response: Response } | { upstream: Upstream } | undefined;
export const IMAGE_BYTE_CACHE_LIMITS = { bytes: 16*1024*1024, imageBytes: 2*1024*1024, entries: 128, pending: 4, ttlMs: 15*60_000, timeoutMs: 12_000 } as const;
type Limits = { [K in keyof typeof IMAGE_BYTE_CACHE_LIMITS]: number };

/** Separate in-process image-byte store. No disk, external storage or new service.
 * Every cache lookup is called only after the existing route guard and DNS
 * validation. Cached data is public, original, explicitly origin-cacheable,
 * and immutable within its remaining freshness period.
 */
export class PosterByteCache {
  private entries = new Map<string, Entry>();
  private objects = new Map<string, BlobRecord>();
  private pending = new Map<string, Promise<Entry | undefined>>();
  private bytes = 0;
  constructor(private readonly limits: Limits = IMAGE_BYTE_CACHE_LIMITS, private readonly now = Date.now, private readonly regional?: RegionalPosterStore) {}

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    const object = this.objects.get(entry.digest);
    if (object && --object.refs === 0) {
      this.bytes -= object.blob.size;
      this.objects.delete(entry.digest);
    }
  }

  private prune(): void {
    for (const [key, entry] of this.entries) if (entry.expiresAt <= this.now()) this.remove(key);
  }

  snapshot() {
    this.prune();
    return { entries: this.entries.size, objects: this.objects.size, bytes: this.bytes, pending: this.pending.size };
  }

  private response(entry: Entry, state: 'memory-hit'|'coalesced'|'origin'|'regional-hit'): Response | undefined {
    const object = this.objects.get(entry.digest);
    const ttl = Math.floor((entry.sharedExpiresAt - this.now())/1000);
    if (!object || entry.expiresAt <= this.now() || ttl <= 0) return undefined;
    return new Response(object.blob, { headers: {
      ...entry.headers,
      'Cache-Control': 'public, max-age='+ttl+', no-transform',
      'Netlify-CDN-Cache-Control': 'public, durable, max-age='+ttl+', no-transform',
      'Access-Control-Allow-Origin': '*',
      'X-LibreTV-Image-Origin-Result': state,
    } });
  }

  async acquire(input: {
    publicBrowse: boolean; request: Request; targetUrl: string;
    load: (signal: AbortSignal) => Promise<Upstream>;
    onTiming?: (stage: string, duration: number) => void;
  }): Promise<Outcome> {
    const { publicBrowse, request, targetUrl, load, onTiming } = input;
    const timing = (stage: string, start: number) => onTiming?.(stage, performance.now()-start);
    const key = publicTmdbImageRequestKey(publicBrowse, request, targetUrl);
    if (!key || request.signal.aborted) return undefined;
    this.prune();
    const cached = this.entries.get(key);
    if (cached) {
      const hit = this.response(cached, 'memory-hit');
      if (hit) {
        this.entries.delete(key);
        this.entries.set(key,cached);
        return { response: hit };
      }
      this.remove(key);
    }
    const existing = this.pending.get(key);
    if (existing) {
      const started = performance.now();
      const result = await existing;
      timing('poster_coalesced_wait', started);
      const response = result && this.response(result, 'coalesced');
      return response ? { response } : undefined;
    }
    if (this.pending.size >= this.limits.pending) return undefined;
    let passthrough: Upstream | undefined;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.limits.timeoutMs);
    const task = (async (): Promise<Entry | undefined> => {
      const started = this.now();
      try {
        const regionalStarted = performance.now();
        const regionalHit = this.regional ? await this.regional.read(targetUrl) : undefined;
        if (this.regional) timing('poster_regional_read', regionalStarted);
        const upstream = regionalHit ? {res: regionalHit, finalUrl: targetUrl} : await load(controller.signal);
        const { res, finalUrl } = upstream;
        const headers = publicTmdbImageCacheHeaders({ publicBrowse, request, targetUrl, finalUrl, response: res });
        const length = Number(res.headers.get('content-length') ?? 0);
        // Stream large, unknown-length or non-cacheable objects exactly as before.
        // Only the owning request receives the original stream, never waiters.
        if (!headers || !Number.isSafeInteger(length) || length <= 0 ||
            length > this.limits.imageBytes || length > this.limits.bytes ||
            (res.headers.has('content-encoding') && res.headers.get('content-encoding') !== 'identity')) {
          passthrough = upstream;
          return undefined;
        }
        const bodyStarted = performance.now();
        const reader = res.body!.getReader();
        const buffer = new ArrayBuffer(length);
        const view = new Uint8Array(buffer);
        let offset = 0;
        try {
          for (;;) {
            const {done,value} = await reader.read();
            if (done) break;
            if (offset + value.byteLength > length) {
              await reader.cancel();
              return undefined;
            }
            view.set(value,offset);
            offset += value.byteLength;
          }
        } finally { reader.releaseLock(); }
        timing('poster_body', bodyStarted);
        if (offset !== length || controller.signal.aborted) return undefined;
        const digestStarted = performance.now();
        const digest = await posterDigest(buffer);
        timing('poster_digest', digestStarted);
        const maxAge = Number(/max-age=(\d+)/.exec(headers['Cache-Control'])?.[1] ?? 0);
        const sharedExpiresAt = started + maxAge*1000;
        const expiresAt = Math.min(sharedExpiresAt, started + this.limits.ttlMs);
        if (expiresAt - this.now() < 1000) return undefined;
        this.prune();
        this.remove(key);
        while (this.entries.size >= this.limits.entries ||
            this.bytes + (this.objects.has(digest) ? 0 : length) > this.limits.bytes) {
          const oldest = this.entries.keys().next().value;
          if (oldest === undefined) return undefined;
          this.remove(oldest);
        }
        let object = this.objects.get(digest);
        const contentType = res.headers.get('content-type')!;
        if (!object) {
          object = {blob:new Blob([buffer]),refs:0};
          this.objects.set(digest,object);
          this.bytes += object.blob.size;
        }
        object.refs++;
        const entry = {digest,expiresAt,sharedExpiresAt,fromRegional:Boolean(regionalHit),headers:{...headers,'Content-Type':contentType}};
        for (const name of ['etag','last-modified']) {
          const value = res.headers.get(name);
          if (value) entry.headers = {...entry.headers,[name]:value};
        }
        this.entries.set(key,entry);
        if (!regionalHit && this.regional) {
          // A remote write failure must not discard an already verified image.
          const writeStarted = performance.now();
          try { await this.regional.write(targetUrl,buffer,digest,res.headers,sharedExpiresAt); }
          catch { /* continue with the verified local image */ }
          finally { timing('poster_regional_write', writeStarted); }
        }
        return entry;
      } catch {
        // An incomplete body or rejected fetch is never stored. The existing
        // proxy can retry independently with its normal stream semantics.
        return undefined;
      }
    })().finally(() => {
      clearTimeout(timeout);
      this.pending.delete(key);
    });
    this.pending.set(key,task);
    const result = await task;
    if (passthrough) {
      // Only the passthrough owner controls this upstream after the shared
      // header phase. Do not let one waiter cancel other consumers.
      if (request.signal.aborted) controller.abort();
      else request.signal.addEventListener('abort',()=>controller.abort(),{once:true});
      return {upstream:passthrough};
    }
    const response = result && this.response(result,result.fromRegional ? 'regional-hit' : 'origin');
    return response ? {response} : undefined;
  }
}

export const posterByteCache = new PosterByteCache(IMAGE_BYTE_CACHE_LIMITS, Date.now, regionalPosterStore);
