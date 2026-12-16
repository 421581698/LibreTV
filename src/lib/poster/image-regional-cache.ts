import { tmdbImageIdentity } from './image-registry';

// Reuse only Netlify's existing request-scoped Cache API. No blob bucket,
// account configuration, external storage or new dependency. Fixed slots
// bound the number of live records even when callers change image versions.
export const REGIONAL_POSTER_SLOTS = 32;
export const REGIONAL_POSTER_MAX_BYTES = 2 * 1024 * 1024;
const CACHE_NAME = 'libretv-poster-regional-v1';
const MAX_TTL_MS = 60 * 60_000;
export const REGIONAL_CACHE_DEADLINE_MS = 250;

/** The remote cache is an optimization, never a dependency of image delivery.
 * The platform API has no AbortSignal option; late completion is ignored.
 */
async function withinDeadline<T>(operation: () => Promise<T>, ms: number): Promise<T | undefined> {
  // Capture the actual timer in its lexical scope: DOM and Node overloads
  // infer different handle types in the shared Next/Worker TypeScript build.
  let cancelTimer: (() => void) | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<undefined>(resolve => {
        const handle = setTimeout(resolve, ms);
        cancelTimer = () => clearTimeout(handle);
      }),
    ]);
  } catch { return undefined; }
  finally { cancelTimer?.(); }
}
type CachePort = Pick<Cache, 'match' | 'put'>;
export interface RegionalPosterStore {
  read(target: string): Promise<Response | undefined>;
  write(target: string, bytes: ArrayBuffer, digest: string, headers: Headers, expiresAt: number): Promise<void>;
}
export async function posterDigest(bytes: ArrayBuffer): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}
function slot(key: string): string {
  let h = 2166136261;
  for (let i=0; i<key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  // A cache key only; never fetched as a URL. A collision can cause a miss,
  // not another image being returned, because identity is checked on read.
  return 'https://image.tmdb.org/libretv-regional-cache/v1/' + ((h >>> 0) % REGIONAL_POSTER_SLOTS);
}
const raster = (value: string) => ['image/jpeg','image/png','image/webp','image/avif'].includes(value.split(';')[0].trim().toLowerCase());

export class NetlifyRegionalPosterStore implements RegionalPosterStore {
  constructor(private readonly open: () => Promise<CachePort | undefined>, private readonly now = Date.now, private readonly deadlineMs = REGIONAL_CACHE_DEADLINE_MS) {}
  async read(target: string): Promise<Response | undefined> {
    return withinDeadline(() => this.readVerified(target), this.deadlineMs);
  }
  private async readVerified(target: string): Promise<Response | undefined> {
    try {
      const id = tmdbImageIdentity(target);
      if (!id) return undefined;
      const cache = await this.open();
      const hit = await cache?.match(slot(id.key));
      if (!hit) return undefined;
      const h = hit.headers;
      const expires = Number(h.get('x-libretv-cache-expires'));
      const remaining = Math.floor((expires-this.now())/1000);
      const length = Number(h.get('x-libretv-cache-length'));
      const digest = h.get('x-libretv-cache-digest') ?? '';
      const type = h.get('content-type') ?? '';
      if (hit.status !== 200 || h.get('x-libretv-cache-key') !== id.key ||
          !Number.isFinite(expires) || remaining <= 0 || expires-this.now()>MAX_TTL_MS ||
          !Number.isSafeInteger(length) || length<=0 || length>REGIONAL_POSTER_MAX_BYTES ||
          !/^[a-f0-9]{64}$/.test(digest) || !raster(type) || !hit.body) {
        void hit.body?.cancel().catch(() => undefined);
        return undefined;
      }
      const buffer = new ArrayBuffer(length);
      const view = new Uint8Array(buffer);
      const reader = hit.body.getReader();
      let offset=0;
      try {
        for (;;) {
          const {done,value}=await reader.read();
          if(done)break;
          if(offset+value.byteLength>length){void reader.cancel().catch(() => undefined);return undefined;}
          view.set(value,offset);offset+=value.byteLength;
        }
      } finally {reader.releaseLock();}
      if(offset!==length || await posterDigest(buffer)!==digest) return undefined;
      const ttl=Math.floor((expires-this.now())/1000);
      if(ttl<=0)return undefined;
      const headers=new Headers({'content-type':type,'content-length':String(length),'cache-control':'public, max-age='+ttl+', no-transform'});
      for(const name of ['etag','last-modified']){const v=h.get(name);if(v)headers.set(name,v);}
      return new Response(buffer,{headers});
    } catch { return undefined; }
  }
  async write(target: string, bytes: ArrayBuffer, digest: string, originHeaders: Headers, expiresAt: number): Promise<void> {
    await withinDeadline(() => this.writeVerified(target, bytes, digest, originHeaders, expiresAt), this.deadlineMs);
  }
  private async writeVerified(target: string, bytes: ArrayBuffer, digest: string, originHeaders: Headers, expiresAt: number): Promise<void> {
    try {
      const id=tmdbImageIdentity(target);
      const ttl=Math.floor((Math.min(expiresAt,this.now()+MAX_TTL_MS)-this.now())/1000);
      const type=originHeaders.get('content-type')??'';
      if(!id||ttl<=0||bytes.byteLength<=0||bytes.byteLength>REGIONAL_POSTER_MAX_BYTES||!raster(type)||
          !/^[a-f0-9]{64}$/.test(digest))return;
      const cache=await this.open();
      if(!cache)return;
      const headers=new Headers({
        'content-type':type,'cache-control':'public, max-age='+ttl+', no-transform',
        'x-libretv-cache-key':id.key,'x-libretv-cache-digest':digest,
        'x-libretv-cache-length':String(bytes.byteLength),
        'x-libretv-cache-expires':String(Math.min(expiresAt,this.now()+ttl*1000)),
      });
      for(const name of ['etag','last-modified']){const v=originHeaders.get(name);if(v)headers.set(name,v);}
      await cache.put(slot(id.key),new Response(bytes,{headers}));
    } catch { /* Cache API unavailable or refused: ordinary validated origin remains usable. */ }
  }
}

export const regionalPosterStore = process.env.LIBRETV_POSTER_REGIONAL_CACHE === 'true'
  ? new NetlifyRegionalPosterStore(async () => typeof globalThis.caches === 'undefined' ? undefined : globalThis.caches.open(CACHE_NAME))
  : undefined;
