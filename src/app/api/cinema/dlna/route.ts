import { resolvePublicCastMedia } from '@/core/cinema/cast/google-cast';

export const dynamic = 'force-dynamic';
const allowed = new Set(['discover', 'load', 'play', 'pause', 'seek', 'volume', 'status', 'disconnect']);
const validId = /^[a-zA-Z0-9_-]{1,96}$/;
const jsonError = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });

/** Disabled by default. The browser never receives the bridge secret. */
function upstreamConfig(): { url: string; secret: string; accessKey: string } | null {
  const raw = process.env.CINEMA_DLNA_BRIDGE_URL;
  const secret = process.env.CINEMA_DLNA_BRIDGE_TOKEN;
  const accessKey = process.env.CINEMA_DLNA_USER_ACCESS_KEY;
  if (process.env.CINEMA_DLNA_ENABLED !== 'true' || !raw || !secret || secret.length < 32 ||
    !accessKey || accessKey.length < 32 || accessKey === secret) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      url.search || url.hash || url.pathname !== '/api/cinema/dlna' ||
      !url.hostname.includes('.')) return null;
    return { url: url.href, secret, accessKey };
  } catch { return null; }
}
function validate(input: unknown): input is Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const command = input as Record<string, unknown>;
  if (typeof command.action !== 'string' || !allowed.has(command.action)) return false;
  if (command.action === 'discover') return Object.keys(command).length === 1;
  if (typeof command.deviceId !== 'string' || !validId.test(command.deviceId)) return false;
  if (command.action === 'load') {
    if (typeof command.url !== 'string' || typeof command.mimeType !== 'string') return false;
    const media = resolvePublicCastMedia(command.url);
    return Boolean(media && media.mimeType === command.mimeType &&
      typeof command.position === 'number' && Number.isFinite(command.position) &&
      command.position >= 0 && command.position <= 864000 && typeof command.autoplay === 'boolean');
  }
  if (command.action === 'seek' || command.action === 'volume') {
    return typeof command.value === 'number' && Number.isFinite(command.value) &&
      command.value >= 0 && command.value <= (command.action === 'volume' ? 1 : 864000);
  }
  return true;
}
function authorized(provided: string | null, expected: string): boolean {
  if (!provided || provided.length > 256) return false;
  let mismatch = provided.length ^ expected.length;
  for (let i = 0; i < Math.max(provided.length, expected.length); i++) {
    mismatch |= (provided.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
  }
  return mismatch === 0;
}
class DlnaBodyLimitError extends Error {}

/** Bound network bodies while streaming, before allocating or parsing JSON. */
async function readDlnaBody(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string> {
  if (!body) throw new Error('Missing DLNA JSON body');
  const reader = body.getReader();
  const blocks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) throw new DlnaBodyLimitError();
      blocks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const complete = new Uint8Array(total);
  let offset = 0;
  for (const block of blocks) {
    complete.set(block, offset);
    offset += block.byteLength;
  }
  return new TextDecoder().decode(complete);
}
export async function POST(request: Request): Promise<Response> {
  const upstream = upstreamConfig();
  if (!upstream) return jsonError('DLNA bridge not configured', 404);
  if (!authorized(request.headers.get('x-cinema-dlna-access'), upstream.accessKey))
    return jsonError('DLNA user authorization required', 401);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return jsonError('Invalid origin', 403);
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return jsonError('Cross-site denied', 403);
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    return jsonError('JSON required', 415);
  try {
    const declared = request.headers.get('content-length');
    if (declared && Number(declared) > 4096) return jsonError('Request too large', 413);
    let body: string;
    try { body = await readDlnaBody(request.body, 4096); }
    catch (error) {
      if (error instanceof DlnaBodyLimitError) return jsonError('Request too large', 413);
      throw error;
    }
    const parsed: unknown = JSON.parse(body);
    if (!validate(parsed)) return jsonError('Invalid DLNA action', 400);
    const response = await fetch(upstream.url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json',
        Authorization: 'Bearer ' + upstream.secret },
      body: JSON.stringify(parsed), redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return jsonError('DLNA bridge refused request', 502);
    const length = response.headers.get('content-length');
    if (length && Number(length) > 65536) return jsonError('DLNA bridge response too large', 502);
    let data: string;
    try { data = await readDlnaBody(response.body, 65536); }
    catch (error) {
      if (error instanceof DlnaBodyLimitError) return jsonError('DLNA bridge response too large', 502);
      throw error;
    }
    return Response.json(JSON.parse(data), { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return jsonError('DLNA bridge unavailable', 502);
  }
}
