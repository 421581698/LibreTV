import { fetchUpstream, getCache, setCache } from '@/lib/fetch-utils';
import { nativeTmdbGate, TmdbResponseError } from '@/lib/tmdb-request-gate';
import { nativeTmdbCircuit } from '@/lib/upstream-circuit';

const API_BASE = 'https://api.themoviedb.org/3';

export interface TmdbCountry {
  iso_3166_1: string;
  english_name: string;
  native_name: string;
}

export interface TmdbImageConfiguration {
  secure_base_url: string;
  poster_sizes: string[];
  backdrop_sizes: string[];
}

export interface TmdbConfiguration {
  images?: TmdbImageConfiguration;
}

function credentials(): { bearer?: string; apiKey?: string } {
  const bearer = process.env.TMDB_API_READ_ACCESS_TOKEN?.trim();
  const apiKey = process.env.TMDB_API_KEY?.trim() || process.env.METADATA_API_KEY?.trim();
  return {
    ...(bearer ? { bearer } : {}),
    ...(!bearer && apiKey ? { apiKey } : {}),
  };
}

/** TMDB is called only from the server. Prefer the Read Access Token; retain v3-key compatibility. */
type TmdbFetchOptions = { timeoutMs?: number; retries?: number };
export async function fetchTmdb(path: string, params: Record<string, string> = {}, options: TmdbFetchOptions = {}): Promise<Response> {
  const auth = credentials();
  if (!auth.bearer && !auth.apiKey) throw new Error('TMDB_NOT_CONFIGURED');

  const url = new URL(path.replace(/^\/+/, ''), `${API_BASE}/`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (auth.apiKey) url.searchParams.set('api_key', auth.apiKey);

  // Fail fast while the circuit is open: api.themoviedb.org is unreachable from
  // mainland China, so repeating the full timeout budget on first screen only
  // delays the caller's existing bridge/stale path.
  if (!nativeTmdbCircuit.allow()) {
    throw new TmdbResponseError(503, String(nativeTmdbCircuit.retryAfterSeconds()), 'native', true);
  }

  let response: Response;
  try {
    response = await nativeTmdbGate.request(() => fetchUpstream(url.toString(), {
      timeoutMs: options.timeoutMs ?? 8000,
      retries: options.retries ?? 1,
      headers: {
        Accept: 'application/json',
        ...(auth.bearer ? { Authorization: `Bearer ${auth.bearer}` } : {}),
      },
    }));
  } catch (error) {
    // Transport-level fault (DNS, TCP, TLS, timeout): the cross-border path is
    // broken now, which is exactly what the circuit is allowed to remember.
    nativeTmdbCircuit.recordFailure();
    throw error;
  }

  // The gate's own cooldown/busy rejections are local decisions, not new
  // upstream faults; counting them would open the circuit without evidence.
  if (response.headers.get('x-libretv-metadata-backpressure') !== 'native') {
    if (response.status === 429 || response.status >= 500) nativeTmdbCircuit.recordFailure();
    else nativeTmdbCircuit.recordSuccess();
  }
  return response;
}

/** Identical concurrent catalogue reads share one cross-border request.
 * Only the in-flight promise is shared; settled JSON is never retained here, so
 * this does not become a second cache layer next to the Data/route caches. */
const inflightJson = new Map<string, Promise<string>>();
const MAX_INFLIGHT_JSON = 64;

function coalesceKey(path: string, params: Record<string, string>): string {
  const search = new URLSearchParams(Object.entries(params).sort(([a], [b]) => a.localeCompare(b)));
  return `${path.replace(/^\/+/, '')}?${search.toString()}`;
}

export async function fetchTmdbJson<T>(path: string, params: Record<string, string> = {}, options?: TmdbFetchOptions): Promise<T> {
  const key = coalesceKey(path, params);
  const existing = inflightJson.get(key);
  if (existing) return JSON.parse(await existing) as T;

  const task = (async () => {
    const response = await fetchTmdb(path, params, options);
    if (!response.ok) throw new TmdbResponseError(response.status,response.headers.get('retry-after'),'native',response.headers.get('x-libretv-metadata-backpressure')==='native');
    return response.text();
  })();

  if (inflightJson.size < MAX_INFLIGHT_JSON) {
    inflightJson.set(key, task);
    void task.finally(() => { if (inflightJson.get(key) === task) inflightJson.delete(key); }).catch(() => {});
  }
  // Each caller parses its own copy so no route can mutate another's payload.
  return JSON.parse(await task) as T;
}

export function isTmdbCountry(value: unknown): value is TmdbCountry {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return typeof item.iso_3166_1 === 'string' &&
    /^[A-Z]{2}$/.test(item.iso_3166_1) &&
    typeof item.english_name === 'string' &&
    typeof item.native_name === 'string';
}


const IMAGE_CONFIG_CACHE_KEY = 'tmdb:image-configuration';
const IMAGE_CONFIG_TTL = 30 * 24 * 60 * 60 * 1000;
let pendingImageConfig: Promise<string> | null = null;

/** Build image URLs from TMDB's official configuration, with a safe documented CDN fallback. */
export async function getTmdbPosterBase(): Promise<string> {
  const cached = getCache<string>(IMAGE_CONFIG_CACHE_KEY);
  if (cached) return cached;
  if (pendingImageConfig) return pendingImageConfig;
  const pending = fetchPosterBase().finally(() => {
    if (pendingImageConfig === pending) pendingImageConfig = null;
  });
  pendingImageConfig = pending;
  return pending;
}

async function fetchPosterBase(): Promise<string> {
  try {
    const configuration = await fetchTmdbJson<TmdbConfiguration>('/configuration');
    const images = configuration.images;
    const base = images?.secure_base_url;
    if (!base || !base.startsWith('https://image.tmdb.org/t/p/') || !Array.isArray(images?.poster_sizes)) {
      throw new Error('TMDB_INVALID_IMAGE_CONFIGURATION');
    }
    const size = images.poster_sizes.includes('w500')
      ? 'w500'
      : images.poster_sizes.find((candidate) => /^w[0-9]+$/.test(candidate)) || 'original';
    const imageBase = base + size;
    setCache(IMAGE_CONFIG_CACHE_KEY, imageBase, IMAGE_CONFIG_TTL);
    return imageBase;
  } catch {
    return 'https://image.tmdb.org/t/p/w500';
  }
}

