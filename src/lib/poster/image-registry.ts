import { popularImagePlan } from './popular-image-plan.mjs';

/** Stable identity for the exact official TMDB rendition, not the film title.
 * No credentials, query strings, arbitrary hosts or transformed URLs are indexed.
 * The same artwork at different resolutions remains a different resource.
 */
export interface TmdbImageIdentity {
  key: string;
  originalUrl: string;
  rendition: string;
  version: string;
  format: string;
}

export function tmdbImageIdentity(value: string | undefined): TmdbImageIdentity | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.origin !== 'https://image.tmdb.org' || url.username || url.password || url.search || url.hash) return undefined;
    const match = /^\/t\/p\/(original|w[1-9]\d{1,3}|h[1-9]\d{1,3})\/([A-Za-z0-9_-]{1,180})\.(jpg|jpeg|png|webp|avif)$/i.exec(url.pathname);
    if (!match) return undefined;
    return { key: 'tmdb:v1:' + url.pathname, originalUrl: url.href, rendition: match[1], version: match[2], format: match[3].toLowerCase() };
  } catch { return undefined; }
}

type ImagePath = 'direct' | 'same-origin';
interface ImageObservation {
  path: ImagePath;
  ok: boolean;
  width?: number;
  height?: number;
  durationMs?: number;
  /** Only a non-redacted ResourceTiming entry with transferred bytes qualifies. */
  networkDurationMs?: number;
  observedAt: number;
  providerItemId?: string;
}
const TTL = 5 * 60_000;
const MAX_RECORDS = 128;
const observations = new Map<string, Partial<Record<ImagePath, ImageObservation>>>();
let plannedKeys = new Set<string>();
let planExpiresAt = 0;

/** Called before the existing public catalogue query resolves. No additional
 * fetch, image probe, timer, persistent preference or cache-hit claim.
 */
export function registerPopularPosterPlan(data: unknown): void {
  plannedKeys = new Set(popularImagePlan(data).flatMap(item => {
    const id=tmdbImageIdentity(item.url);
    return id ? [id.key] : [];
  }));
  planExpiresAt = Date.now()+15*60_000;
}
function recent(sample: ImageObservation | undefined): sample is ImageObservation {
  return Boolean(sample && Date.now()-sample.observedAt<TTL);
}
function directClearlyFaster(direct: ImageObservation | undefined, proxy: ImageObservation | undefined): boolean {
  if(!recent(direct)||!recent(proxy)||!direct.ok||!proxy.ok) return false;
  const a=direct.networkDurationMs,b=proxy.networkDurationMs;
  return typeof a==='number'&&typeof b==='number'&&Number.isFinite(a)&&Number.isFinite(b)&&a>=0&&b>a*1.25&&b-a>100;
}

/** Automatic public Preview trial. The shared warm-up plan identifies the
 * exact eligible rendition, not a verified current edge hit. Prior deployed
 * measurements justified testing this bounded cohort. Real passive failures
 * and comparable timings can veto it; never probe or race two downloads.
 */
export function preferAutomaticPosterPath(candidates: readonly string[]): string[] {
  const first=identifyCandidate(candidates[0]??'');
  if(!first||candidates.length<2)return [...candidates];
  const directIndex=candidates.findIndex(c=>{const x=identifyCandidate(c);return x?.identity.key===first.identity.key&&x.path==='direct';});
  const proxyIndex=candidates.findIndex(c=>{const x=identifyCandidate(c);return x?.identity.key===first.identity.key&&x.path==='same-origin';});
  if(directIndex<0||proxyIndex<0)return [...candidates];
  const record=observations.get(first.identity.key);
  const direct=record?.direct,proxy=record?.['same-origin'];
  const prioritize=(i:number)=>[candidates[i],...candidates.filter((_,index)=>index!==i)];
  if(recent(proxy)&&!proxy.ok)return prioritize(directIndex);
  if(recent(direct)&&!direct.ok&&recent(proxy)&&proxy.ok)return prioritize(proxyIndex);
  if(directClearlyFaster(direct,proxy))return prioritize(directIndex);
  if(Date.now()>=planExpiresAt||!plannedKeys.has(first.identity.key))return [...candidates];
  // Session-local, same-rendition matched observations; do not compare
  // unrelated sizes or opaque cross-origin timing with a measured transfer.
  const prefix='tmdb:v1:/t/p/'+first.identity.rendition+'/';
  let fasterDirect=0,proxyErrors=0,proxySuccesses=0;
  for(const [key,value] of observations){
    if(!key.startsWith(prefix))continue;
    if(directClearlyFaster(value.direct,value['same-origin']))fasterDirect++;
    const sample=value['same-origin'];
    if(recent(sample)){if(sample.ok)proxySuccesses++;else proxyErrors++;}
  }
  if(fasterDirect>=2||(proxyErrors>=2&&proxyErrors>=proxySuccesses))return prioritize(directIndex);
  return prioritize(proxyIndex);
}

function identifyCandidate(candidate: string): { identity: TmdbImageIdentity; path: ImagePath } | undefined {
  const direct = tmdbImageIdentity(candidate);
  if (direct) return { identity: direct, path: 'direct' };
  try {
    // Only recognize our exact existing image proxy URL. No custom proxy is reordered.
    if (!candidate.startsWith('/api/media-proxy?')) return undefined;
    const url = new URL(candidate, 'https://libretv.invalid');
    const target = tmdbImageIdentity(url.searchParams.get('url') ?? undefined);
    if (!target || url.searchParams.size !== 1) return undefined;
    return { identity: target, path: 'same-origin' };
  } catch { return undefined; }
}

/** Session-local bounded registry. No film titles, cookies, third-party URLs or uploads. */
export function observePosterCandidate(candidate: string, sample: Omit<ImageObservation, 'path' | 'observedAt'>): void {
  const resource = identifyCandidate(candidate);
  if (!resource) return;
  const now = Date.now();
  const entry = observations.get(resource.identity.key) ?? {};
  entry[resource.path] = { ...sample, path: resource.path, observedAt: now };
  observations.delete(resource.identity.key);
  observations.set(resource.identity.key, entry);
  for (const [key, record] of observations) {
    if (Object.values(record).every(v => now - v.observedAt >= TTL)) observations.delete(key);
  }
  while (observations.size > MAX_RECORDS) {
    const first = observations.keys().next().value;
    if (first === undefined) break;
    observations.delete(first);
  }
}

/** Only prefer a route after this exact rendition actually succeeded locally.
 * Preserve custom/direct choices, HDR tiers, dimensions, and fallback order.
 * Failure-only observations cannot invent a working alternate route.
 */
export function preferObservedPosterPath(candidates: readonly string[], mode: 'direct' | 'proxy' | 'custom'): string[] {
  if (mode !== 'proxy' || candidates.length < 2) return [...candidates];
  const first = identifyCandidate(candidates[0]);
  if (!first || first.path !== 'direct') return [...candidates];
  const alternate = candidates.findIndex(candidate => {
    const value = identifyCandidate(candidate);
    return value?.path === 'same-origin' && value.identity.key === first.identity.key;
  });
  if (alternate < 1) return [...candidates];
  const record = observations.get(first.identity.key);
  const original = record?.direct;
  const proxy = record?.['same-origin'];
  if (!original || !proxy?.ok || Date.now() - original.observedAt >= TTL || Date.now() - proxy.observedAt >= TTL) return [...candidates];
  // Only a recorded direct failure plus successful identical rendition warrants
  // switching here; timing data may mix browser-cache and network conditions.
  if (original.ok) return [...candidates];
  return [candidates[alternate], ...candidates.filter((_, i) => i !== alternate)];
}
