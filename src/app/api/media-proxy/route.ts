import { NextResponse } from 'next/server';
import { handleProxyRequest } from '@/lib/proxy-handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Max-Age': '86400',
};

/**
 * Canonical query-string media proxy: /api/media-proxy?url=<encodeURIComponent(target)>.
 *
 * Uses its own path (separate from the legacy /api/proxy endpoint) so cached
 * entries created before query-aware Netlify caching cannot be reused for a
 * different ?url= target. All generated player/image/HLS URLs point here.
 */
export async function GET(req: Request) {
  const targetUrl = new URL(req.url).searchParams.get('url');
  if (!targetUrl) {
    return NextResponse.json(
      { error: '缺少 url 参数' },
      { status: 400, headers: { 'Cache-Control': 'no-store', ...CORS_HEADERS } }
    );
  }
  return handleProxyRequest(req, targetUrl);
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}
