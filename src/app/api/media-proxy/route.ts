import { handleProxyRequest } from '@/lib/proxy-handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Dedicated query-string media proxy. Its path is separate from the legacy
 * /api/proxy endpoint to prevent old query-insensitive cache entries from
 * contaminating media responses across target URLs. */
export async function GET(req: Request) {
  const targetUrl = new URL(req.url).searchParams.get('url');
  if (!targetUrl) return new Response('缺少 url 参数', { status: 400 });
  return handleProxyRequest(req, targetUrl);
}
