import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { isPublicBrowseMode } from '@/lib/auth';
import { checkPublicApiRateLimit } from '@/lib/public-api-rate-limit';
import { checkUpstreamAllowed } from '@/lib/ssrf';
import { fetchUpstream } from '@/lib/fetch-utils';
import { parseSearchList } from '@/lib/cms-parser';

export const runtime = 'nodejs';

/** 点播源探活：以搜索 "test" 的响应耗时与结果量衡量可用性 */
export async function POST(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;
  if (isPublicBrowseMode()) {
    const rate = checkPublicApiRateLimit(req, 'source-test', 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json({ ok: false, ms: 0, error: '来源检测过于频繁，请稍后重试。' }, {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds), 'Cache-Control': 'no-store' },
      });
    }
  }

  let url = '';
  try {
    const contentLength = Number(req.headers.get('content-length') || 0);
    if (Number.isFinite(contentLength) && contentLength > 4096) {
      return NextResponse.json({ error: '请求体不能超过 4 KB' }, { status: 413 });
    }
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 4096) {
      return NextResponse.json({ error: '请求体不能超过 4 KB' }, { status: 413 });
    }
    const body = JSON.parse(raw) as { url?: string };
    url = (body.url || '').trim().replace(/\/+$/, '');
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 });
  }
  if (!/^https?:\/\//.test(url)) {
    return NextResponse.json({ error: '无效的源地址' }, { status: 400 });
  }

  // URLSearchParams preserves existing query parameters and replaces only CMS probe keys.
  const probeUrl = new URL(url);
  const probeHost = probeUrl.hostname.toLowerCase();
  // A disabled source must never report "alive": search/detail reject BFZY for
  // product-policy reasons, so the probe returns the same explicit verdict
  // instead of misleading users with an ok result that yields zero search hits.
  if (probeHost === 'bfzyapi.com' || probeHost.endsWith('.bfzyapi.com')) {
    return NextResponse.json({ ok: false, ms: 0, error: '风暴（BFZY）数据源已停用' });
  }
  probeUrl.searchParams.set('ac', 'videolist');
  probeUrl.searchParams.set('wd', 'test');
  const verdict = await checkUpstreamAllowed(probeUrl.toString());
  if (!verdict.ok) {
    return NextResponse.json({ ok: false, ms: 0, error: verdict.reason });
  }

  const start = Date.now();
  try {
    const res = await fetchUpstream(probeUrl.toString(), {
      timeoutMs: 6000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36', Accept: 'application/json' },
    });
    const ms = Date.now() - start;
    if (!res.ok) {
      return NextResponse.json({ ok: false, ms, error: `HTTP ${res.status}` });
    }
    const data = await res.json();
    const list = parseSearchList(data, { key: 'test', name: 'test', url });
    return NextResponse.json({ ok: true, ms, count: list.length });
  } catch (err) {
    return NextResponse.json({
      ok: false,
      ms: Date.now() - start,
      error: err instanceof Error ? (err.name === 'TimeoutError' || err.name === 'AbortError' ? '超时' : err.message) : '请求失败',
    });
  }
}
