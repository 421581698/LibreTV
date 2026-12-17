import { NextResponse } from 'next/server';
import { fetchUpstream } from '@/lib/fetch-utils';
import { bridgeTmdbGate } from '@/lib/tmdb-request-gate';
import { UpstreamCircuit } from '@/lib/upstream-circuit';

/**
 * Netlify Deploy Preview 没有配置 TMDB 访问密钥，而原版 PR #99 独立 Preview
 * Worker 仍保有原 TMDB 服务端配置。这里只作为服务端元数据桥接：浏览器始终访问
 * Netlify 同源 /api/*，不会访问 Workers 域名。
 *
 * 配置了原生 TMDB_API_READ_ACCESS_TOKEN / TMDB_API_KEY 时完全绕过桥接，
 * 直接走本站 TMDB 代理；桥接仅在公开浏览 Preview 且未配置原生密钥时启用。
 * 它是原版 TMDB 数据的迁移过渡通道，不改变影视 ID、分类、海报来源或详情逻辑。
 */
const DEFAULT_TMDB_BRIDGE_BASE = 'https://libretv-ipad-edition-preview.bggdbh.workers.dev';
const BRIDGE_MARKER = 'tmdb-product-restore-v1';

const MAX_IN_FLIGHT = 128;
/** Bridge host reachability, per instance. Same contract as the native circuit:
 * transport faults only, one probe per cooldown, hard ceiling on backoff. */
const bridgeCircuit = new UpstreamCircuit('tmdb-bridge', {
  threshold: 3,
  baseCooldownMs: 30_000,
  maxCooldownMs: 5 * 60_000,
});
type BridgePayload = { text: string; status: number; ok: boolean; retryAfter: string|null; localBackpressure: boolean; partial: boolean; stale: boolean };
const inFlight = new Map<string, Promise<BridgePayload>>();

async function readBridgePayload(url: string): Promise<BridgePayload> {
  const pathname=new URL(url).pathname;
  const interactive=['/api/tmdb/details','/api/tmdb/match','/api/tmdb/search','/api/ipad-edition/trending'].includes(pathname);
  const response = await bridgeTmdbGate.request(() => fetchUpstream(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: interactive ? 4000 : 15_000,
    retries: interactive ? 0 : 1,
    cache: 'no-store',
  }));
  const retryAfter=response.headers.get('retry-after');
  const localBackpressure=response.headers.get('x-libretv-metadata-backpressure')==='bridge';
  const partial=response.headers.get('x-libretv-metadata-partial')==='true';
  const stale=response.headers.get('x-libretv-metadata-stale')==='true';
  if(response.status===429){
    // Some upstream edge responses are HTML. Preserve rate-limit status and
    // wait instruction rather than treating this as a JSON/network failure.
    void response.body?.cancel().catch(()=>{});
    return {text:JSON.stringify({error:'TMDB 请求过于频繁，请稍后重试'}),status:429,ok:false,retryAfter,localBackpressure,partial:false,stale:false};
  }
  const text = await response.text();
  JSON.parse(text);
  return { text, status: response.status, ok: response.ok,retryAfter,localBackpressure,partial,stale };
}

/** Only share concurrent, identical public catalogue requests within one instance.
 * Never retain settled responses or change upstream validation/retry policy. */
function readPublicBridgePayload(url: string): Promise<BridgePayload> {
  const existing = inFlight.get(url);
  if (existing) return existing;
  if (inFlight.size >= MAX_IN_FLIGHT) return readBridgePayload(url);
  const pending = readBridgePayload(url).finally(() => {
    if (inFlight.get(url) === pending) inFlight.delete(url);
  });
  inFlight.set(url, pending);
  return pending;
}


function hasNativeTmdbCredentials(): boolean {
  return Boolean(
    process.env.TMDB_API_READ_ACCESS_TOKEN?.trim() ||
    process.env.TMDB_API_KEY?.trim() ||
    process.env.METADATA_API_KEY?.trim(),
  );
}

export function getTmdbBridgeBase(): string | null {
  const configured = process.env.TMDB_BRIDGE_BASE?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (process.env.PUBLIC_BROWSE_MODE === 'true') return DEFAULT_TMDB_BRIDGE_BASE;
  return null;
}

export interface BridgeOptions {
  /** 仅用于把同一查询转发给原版 Worker 的对应路由。 */
  path: string;
  /** 成功响应使用的 CDN 缓存头；失败响应始终 no-store。 */
  cacheHeaders: Record<string, string>;
}

/**
 * 当公开浏览 Preview 缺少原生 TMDB 密钥时，从原版 Preview Worker 的同一
 * /api/tmdb/* 路由取回原版 TMDB 结构数据。任何网络/格式异常返回 null，交由
 * 调用方继续原有的 TMDB 错误分类，不虚构内容。
 */
export async function bridgeTmdbResponse(req: Request, options: BridgeOptions): Promise<NextResponse | null> {
  if (hasNativeTmdbCredentials()) return null;
  const base = getTmdbBridgeBase();
  if (!base) return null;

  const incoming = new URL(req.url);
  const target = new URL(options.path, `${base}/`);
  incoming.searchParams.forEach((value, key) => {
    if (key !== '__bridge') target.searchParams.append(key, value);
  });
  // 固定标记使新的桥接请求避开旧版本 Worker 的 CDN 缓存键，稳定读取当前
  // 原版接口响应；Netlify 自己仍按下面的公开目录头做边缘缓存。
  target.searchParams.set('__bridge', BRIDGE_MARKER);

  // The bridge host is a Workers domain, which mainland networks cannot reach.
  // Once it has failed three times in a row, stop paying the transport timeout
  // on every first-screen request: report "bridge unavailable" immediately so
  // the caller uses its native credential path, stale snapshot or error page.
  if (!bridgeCircuit.allow()) return null;

  try {
    const response = await (process.env.PUBLIC_BROWSE_MODE === 'true'
      ? readPublicBridgePayload(target.toString())
      : readBridgePayload(target.toString()));
    bridgeCircuit.recordSuccess();
    return new NextResponse(response.text, {
      status: response.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...(response.ok && !response.partial && !response.stale ? options.cacheHeaders : { 'Cache-Control': 'no-store','Netlify-CDN-Cache-Control':'no-store' }),
        ...(response.retryAfter ? {'Retry-After':response.retryAfter}:{}),
        ...(response.partial ? {'X-LibreTV-Metadata-Partial':'true'}:{}),
        ...(response.stale ? {'X-LibreTV-Metadata-Stale':'true'}:{}),
        ...(response.localBackpressure ? {'X-LibreTV-Metadata-Backpressure':'bridge'}:{}),
        'X-LibreTV-Metadata-Transport':'bridge',
      },
    });
  } catch (error) {
    // Transport fault only; a valid 429/5xx body still reaches the caller as a
    // real provider answer and must not be mistaken for an unreachable host.
    bridgeCircuit.recordFailure();
    return null;
  }
}

