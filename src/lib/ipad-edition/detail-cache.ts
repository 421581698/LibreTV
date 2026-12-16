import { getCache, setCache } from '@/lib/fetch-utils';

type Payload = Record<string, unknown>;
type Entry = { data: Payload; freshUntil: number; partial: boolean };
type DetailResult = { data: Payload; stale: boolean; partial: boolean };
const pending = new Map<string, Promise<Entry>>();
const MAX_PENDING = 64;
const RETAIN_MS = 24 * 60 * 60_000;

export class MetadataHttpError extends Error {
  constructor(public readonly status: number, code: string) { super(code); }
}

export function assertMetadataIdentity(data: unknown, id: string, names: readonly string[]): asserts data is Payload {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new MetadataHttpError(502, 'METADATA_INVALID_PAYLOAD');
  const item = data as Payload;
  if (item.id !== Number(id) || !names.some(key => typeof item[key] === 'string' && (item[key] as string).trim())) {
    throw new MetadataHttpError(502, 'METADATA_IDENTITY_MISMATCH');
  }
}

export function isTransientMetadataError(error: unknown): boolean {
  const code = error instanceof Error ? error.message : '';
  if (/IDENTITY_MISMATCH|INVALID_PAYLOAD/.test(code) || code === 'TMDB_NOT_CONFIGURED') return false;
  if (error instanceof MetadataHttpError) return error.status === 429 || error.status >= 500;
  const http = /^TMDB_HTTP_(\d{3})$/.exec(code);
  return http ? Number(http[1]) === 429 || Number(http[1]) >= 500 : true;
}

/** Existing bounded TTL store, scoped by provider/type/ID/language.
 * Only validated public-provider data enters this cache. Auth is still checked
 * at the route before a lookup; no per-user data, errors or guessed identities.
 */
export async function loadDetail(key: string, ttlMs: number, load: () => Promise<{data: Payload; partial?: boolean}>): Promise<DetailResult> {
  const cached = getCache<Entry>(key);
  if (cached && cached.freshUntil > Date.now()) return { data: cached.data, stale: false, partial: cached.partial };
  let work = pending.get(key);
  if (!work) {
    work = (async () => {
      const result = await load();
      const entry = {data:result.data, freshUntil:Date.now()+(result.partial?60_000:ttlMs), partial:Boolean(result.partial)};
      // A partial fetch must not evict already verified complete metadata.
      if (!entry.partial || !cached || cached.partial) setCache(key, entry, RETAIN_MS);
      return entry;
    })();
    if (pending.size < MAX_PENDING) {
      pending.set(key,work);
      const current=work;
      void current.finally(()=>{if(pending.get(key)===current)pending.delete(key);}).catch(()=>{});
    }
  }
  try {
    const entry=await work;
    if (entry.partial && cached && !cached.partial) return {data:cached.data, stale:true, partial:false};
    return {data:entry.data, stale:false, partial:entry.partial};
  } catch(error) {
    if(cached && isTransientMetadataError(error)) return {data:cached.data, stale:true, partial:cached.partial};
    throw error;
  }
}
