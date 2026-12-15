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
 * Legacy query-string proxy: /api/proxy?url=<encodeURIComponent(target)>.
 * New URLs use /api/media-proxy (fresh query-keyed edge cache namespace);
 * this route stays for old bookmarks/cached pages. Query strings are not
 * normalized by EdgeOne-like gateways, so both path forms work consistently.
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
