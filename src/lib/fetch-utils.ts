/** 服务端上游请求工具：超时、重试、安全跳转、JSON 解析 */

import { checkLiveUrlAllowed, checkUpstreamAllowed } from './ssrf';

export interface FetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 5;

/** The Workers entrypoints enable global_fetch_strictly_public in Wrangler.
 * Other runtimes must use the Node socket-level DNS guard or fail closed.
 */
async function fetchValidatedConnection(url:string,init:RequestInit):Promise<Response> {
  if(typeof (globalThis as {WebSocketPair?:unknown}).WebSocketPair==='function'){
    return fetch(url,init);
  }
  const {fetchWithValidatedNodeSocket}=await import('./node-guarded-fetch');
  return fetchWithValidatedNodeSocket(url,init);
}

export interface FetchResult {
  res: Response;
  /** 跟随重定向后的最终 URL（manual 模式下 res.url 不可靠，须自行跟踪）。
   *  解析 manifest 内的相对地址必须用它，否则分片路径会指向错误目录。 */
  finalUrl: string;
}

export interface SafeRedirectOptions {
  /**
   * 仅对「响应头等待」限时（直播流专用）：对整个 body 限时会切断
   * HTTP-FLV 单一无限长连接，故拿到响应头后立即清除计时器，body 不再受限。
   * 超时触发即整链失败（内部 controller 已 abort，对齐直播路由原行为）。
   */
  headerTimeoutMs?: number;
}

/**
 * 手动逐跳跟随重定向，每一跳重新执行 SSRF 校验。
 * 不能用 redirect:'follow'——预检之后 fetch 自动跟随的 3xx 可把请求
 * 带进内网/元数据地址，绕过对首跳的校验。
 */
async function fetchWithPolicy(
  url: string,
  init: Omit<RequestInit, 'redirect'> = {},
  options: SafeRedirectOptions = {},
  allowPrivate = false
): Promise<FetchResult> {
  const { headerTimeoutMs } = options;
  let current = url;
  let headers = new Headers(init.headers);
  let method = (init.method ?? 'GET').toUpperCase();
  let body = init.body;
  const controller = new AbortController();
  // Native composition preserves cancellation during response body reads,
  // including after this function returns the response headers.
  const signal = init.signal
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;

  {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
      if (signal.aborted) {
        throw signal.reason ?? new DOMException('请求已取消', 'AbortError');
      }

      const verdict = allowPrivate
        ? await checkLiveUrlAllowed(current)
        : await checkUpstreamAllowed(current);
      if (signal.aborted) {
        throw signal.reason ?? new DOMException('请求已取消', 'AbortError');
      }
      if (!verdict.ok) {
        throw new Error(`跳转目标被拒绝: ${verdict.reason}`);
      }

      const timer = headerTimeoutMs
        ? setTimeout(() => controller.abort(new DOMException('上游响应头超时', 'TimeoutError')), headerTimeoutMs)
        : null;
      let res: Response;
      try {
        res = await fetchValidatedConnection(current, {
          ...init,
          headers,
          method,
          body,
          signal,
          redirect: 'manual',
        });
      } finally {
        if (timer) clearTimeout(timer);
      }

      if (!REDIRECT_STATUSES.has(res.status)) {
        return { res, finalUrl: current };
      }

      const location = res.headers.get('location');
      if (!location) return { res, finalUrl: current };

      try {
        await res.body?.cancel();
      } catch {
        // 重定向 body 取消失败不改变目标地址校验结果。
      }

      const nextUrl = new URL(location, current);
      if (new URL(current).origin !== nextUrl.origin) {
        // Never forward caller-supplied credentials or arbitrary secret headers
        // to a different origin, even when both hosts pass SSRF checks.
        const safeHeaders = new Headers();
        for (const name of ['accept', 'accept-language', 'content-type', 'range', 'user-agent']) {
          const value = headers.get(name);
          if (value !== null) safeHeaders.set(name, value);
        }
        headers = safeHeaders;
      }
      // Per Fetch redirect semantics: 303 turns non-HEAD requests into GET,
      // and 301/302 turn POST into GET; 307/308 retain method and body.
      if ((res.status === 303 && method !== 'HEAD') ||
          ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
      }
      current = nextUrl.href;
    }
    throw new Error('重定向次数过多');
  }
}

/** One-hop public-only fetch with DNS preflight and connect-time IP validation. */
export async function fetchVerifiedPublicSingleHop(url:string,init:Omit<RequestInit,'redirect'>={}):Promise<Response> {
  if(init.signal?.aborted)throw init.signal.reason ?? new DOMException('请求已取消','AbortError');
  const verdict=await checkUpstreamAllowed(url);
  if(!verdict.ok)throw new Error('上游目标被拒绝: '+verdict.reason);
  if(init.signal?.aborted)throw init.signal.reason ?? new DOMException('请求已取消','AbortError');
  return fetchValidatedConnection(url,{...init,redirect:'manual'});
}
export async function fetchUpstreamWithMeta(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  return fetchWithMetaPolicy(url, options, false);
}

export async function fetchLiveUpstreamWithMeta(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  return fetchWithMetaPolicy(url, options, true);
}

/** 普通公网代理：调用者不能启用内网例外。 */
export async function fetchWithSafeRedirects(url: string, init: Omit<RequestInit, 'redirect'> = {}, options: SafeRedirectOptions = {}): Promise<FetchResult> {
  return fetchWithPolicy(url, init, options, false);
}

/** 直播专用代理：内网放行仍受 LIVE_ALLOW_PRIVATE=1 约束。 */
export async function fetchLiveWithSafeRedirects(url: string, init: Omit<RequestInit, 'redirect'> = {}, options: SafeRedirectOptions = {}): Promise<FetchResult> {
  return fetchWithPolicy(url, init, options, true);
}

export async function fetchUpstream(url: string, options: FetchOptions = {}): Promise<Response> {
  return (await fetchUpstreamWithMeta(url, options)).res;
}

export async function fetchLiveUpstream(url: string, options: FetchOptions = {}): Promise<Response> {
  return (await fetchLiveUpstreamWithMeta(url, options)).res;
}

/** 同 fetchUpstream，额外返回重定向后的最终 URL */
async function fetchWithMetaPolicy(url: string, options: FetchOptions, allowPrivate: boolean): Promise<FetchResult> {
  const { timeoutMs = 8000, retries = 0, ...init } = options;
  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = init.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

    try {
      return await fetchWithPolicy(url, { ...init, signal }, {}, allowPrivate);
    } catch (err) {
      lastError = err;
      if (init.signal?.aborted) throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('上游请求失败');
}

export async function fetchUpstreamJson<T = unknown>(url: string, options: FetchOptions = {}): Promise<T> {
  const res = await fetchUpstream(url, options);
  if (!res.ok) throw new Error(`上游请求失败: ${res.status}`);
  const data = (await res.json()) as T;
  return data;
}

/** 内存 TTL 缓存（豆瓣推荐等热点数据） */
const cache = new Map<string, { value: unknown; expiresAt: number }>();

export function getCache<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value as T;
}

export function setCache(key: string, value: unknown, ttlMs: number): void {
  if (cache.size > 500) {
    // 简单防膨胀：超限时清掉最早过期的条目
    const now = Date.now();
    for (const [k, v] of cache) {
      if (now > v.expiresAt) cache.delete(k);
    }
    if (cache.size > 500) cache.clear();
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

/**
 * 公开目录数据的边缘共享缓存头（Bangumi 放送表 / 热榜等）。
 *
 * 这些数据对全体访客完全一致、不依赖会话，且更新频率为小时级；
 * 进程内 setCache 只在单实例热请求有效（无服务器冷启动即空、实例间不共享），
 * 因此公开浏览模式下额外允许 CDN 边缘共享缓存，消除每访客跨境回源。
 *
 * 安全约束：仅在 publicBrowseMode 开启时返回缓存头。私有部署保持 no-cache，
 * 避免任何鉴权响应被边缘缓存串给其他访客。错误响应同样不套用。
 *
 * Ported from PR #123 (fix/libretv-public-browse-cn).
 */
export function publicCatalogCacheControl(publicBrowseMode: boolean): string | null {
  // 30 分钟边缘共享缓存 + 10 分钟后台刷新，与数据源进程内 TTL 一致。
  return publicBrowseMode ? 'public, s-maxage=1800, stale-while-revalidate=600' : null;
}
