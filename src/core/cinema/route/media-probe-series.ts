/**
 * Bounded multi-point media sampling for poster-detail route discovery.
 * Observations are only network samples and declared manifest metadata;
 * never evidence of actual decoding, HDR output, Dolby, or guaranteed bitrate.
 */
export interface CinemaMultiPointResult {
  status: 'sampled' | 'manifest-only' | 'unknown' | 'unsupported';
  mediaKind: 'hls' | 'range' | 'unknown';
  sampleCount: number;
  sampledKbpsMin?: number;
  sampledKbpsMedian?: number;
  declaredHeight?: number;
  declaredBitrateKbps?: number;
  codec?: string;
  decoded: false;
}
const MAX_BYTES = 64 * 1024;
const empty = (status: CinemaMultiPointResult['status'], mediaKind: CinemaMultiPointResult['mediaKind'] = 'unknown'):
  CinemaMultiPointResult => ({ status, mediaKind, sampleCount: 0, decoded: false });

/** Reject private hosts; never follow redirects or attach credentials. */
export function safeCinemaSampleUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      /^(localhost|.*\.localhost|.*\.local|0\.|127\.|10\.|192\.168\.|169\.254\.|::1$|::$|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|fe80:)/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return undefined;
    return url;
  } catch { return undefined; }
}

async function sample(url: URL, signal: AbortSignal, range?: string) {
  const started = performance.now();
  const response = await fetch(url, {
    method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error',
    ...(range ? { headers: { Range: range } } : {}),
    signal: AbortSignal.any([signal, AbortSignal.timeout(2800)]),
  });
  if (!response.ok || !response.body) return undefined;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < MAX_BYTES) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const take = Math.min(MAX_BYTES - size, chunk.value.byteLength);
      if (take > 0) { chunks.push(chunk.value.slice(0, take)); size += take; }
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { bytes, status: response.status,
    type: response.headers.get('Content-Type') || '',
    kbps: Math.round(size * 8 / Math.max(1, performance.now() - started)) };
}
const summarise = (rates: number[], kind: CinemaMultiPointResult['mediaKind'],
  meta: Partial<CinemaMultiPointResult> = {}): CinemaMultiPointResult => {
  const sorted = [...rates].sort((a, b) => a - b);
  return { status: rates.length ? 'sampled' : kind === 'hls' ? 'manifest-only' : 'unknown',
    mediaKind: kind, sampleCount: rates.length, decoded: false, ...meta,
    sampledKbpsMin: sorted[0],
    sampledKbpsMedian: sorted[Math.floor(sorted.length / 2)] };
};

/** Run only during route discovery, never while actual playback is active. */
export async function probeCinemaMediaPoints(request: {
  url: string; signal?: AbortSignal; playbackActive?: boolean; maxSamples?: number;
}): Promise<CinemaMultiPointResult> {
  if (request.playbackActive || request.signal?.aborted) return empty('unknown');
  let root = safeCinemaSampleUrl(request.url);
  if (!root) return empty('unsupported');
  const signal = request.signal ?? new AbortController().signal;
  const limit = Math.min(3, Math.max(1, request.maxSamples ?? 3));
  const isHls = /\.m3u8$/i.test(root.pathname);
  try {
    if (!isHls) {
      const rates: number[] = [];
      for (let i = 0; i < limit && !signal.aborted; i++) {
        const start = i * 524288;
        let response;
        try { response = await sample(root, signal,
          'bytes=' + start + '-' + (start + MAX_BYTES - 1)); } catch { break; }
        if (!response || /mpegurl/i.test(response.type)) break;
        if (i > 0 && response.status !== 206) break;
        if (response.bytes.byteLength >= 1024) rates.push(response.kbps);
        if (response.status !== 206) break; // No independent Range samples.
      }
      return summarise(rates, 'range');
    }
    let playlist = await sample(root, signal);
    if (!playlist) return empty('unknown', 'hls');
    let content = new TextDecoder().decode(playlist.bytes);
    if (!content.startsWith('#EXTM3U')) return empty('unknown', 'hls');
    const meta: Partial<CinemaMultiPointResult> = {};
    if (content.includes('#EXT-X-STREAM-INF')) {
      const lines = content.split(/\r?\n/);
      const variants: Array<{ url: URL; height: number; bandwidth: number; codec?: string }> = [];
      for (let i = 0; i < lines.length - 1; i++) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
        const ref = lines[i + 1].trim();
        if (!ref || ref.startsWith('#')) continue;
        const url = safeCinemaSampleUrl(new URL(ref, root).toString());
        if (!url) continue;
        variants.push({
          url, height: Number(/RESOLUTION=\d+x(\d+)/i.exec(lines[i])?.[1] || 0),
          bandwidth: Number(/BANDWIDTH=(\d+)/i.exec(lines[i])?.[1] || 0),
          codec: /CODECS="([^"]+)"/i.exec(lines[i])?.[1],
        });
      }
      const best = variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth)[0];
      if (!best) return empty('manifest-only', 'hls');
      meta.declaredHeight = best.height || undefined;
      meta.declaredBitrateKbps = best.bandwidth > 0 ? best.bandwidth / 1000 : undefined;
      meta.codec = best.codec;
      root = best.url;
      playlist = await sample(root, signal);
      if (!playlist) return summarise([], 'hls', meta);
      content = new TextDecoder().decode(playlist.bytes);
    }
    if (!content.startsWith('#EXTM3U') ||
      /#EXT-X-KEY:|#EXT-X-SESSION-KEY:|#EXT-X-BYTERANGE:|#EXT-X-MAP:.*BYTERANGE/.test(content))
      return summarise([], 'hls', meta);
    const fragments = content.split(/\r?\n/).map(x => x.trim())
      .filter(x => x && !x.startsWith('#'))
      .map(x => safeCinemaSampleUrl(new URL(x, root).toString()))
      .filter((x): x is URL => Boolean(x));
    if (!fragments.length) return summarise([], 'hls', meta);
    const positions = [...new Set([0, Math.floor((fragments.length - 1) / 2),
      fragments.length - 1])].slice(0, limit);
    const rates: number[] = [];
    for (const position of positions) {
      if (signal.aborted) break;
      try {
        const result = await sample(fragments[position], signal);
        if (result && result.bytes.byteLength >= 1024) rates.push(result.kbps);
      } catch { /* CORS / protected segment: unknown, never blacklisted. */ }
    }
    return summarise(rates, 'hls', meta);
  } catch { return empty('unknown', isHls ? 'hls' : 'range'); }
}
