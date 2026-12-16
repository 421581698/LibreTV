import { tmdbImageIdentity } from './image-registry';

/** Exact anonymous image requests only. Never share signed, ranged or conditional requests. */
export function publicTmdbImageRequestKey(publicBrowse: boolean, request: Request, targetUrl: string): string | undefined {
  const source = tmdbImageIdentity(targetUrl);
  const url = new URL(request.url);
  if (!publicBrowse || request.method !== 'GET' || !source ||
      url.pathname !== '/api/media-proxy' || url.searchParams.size !== 1 ||
      url.searchParams.get('url') !== targetUrl ||
      ['authorization','cookie','range','if-match','if-none-match','if-modified-since','if-unmodified-since','if-range'].some(name => request.headers.has(name))) return undefined;
  if (/(?:^|,)\s*(?:no-cache|no-store|max-age=0)(?:\s*[,=]|$)/i.test(request.headers.get('cache-control') ?? '') ||
      /no-cache/i.test(request.headers.get('pragma') ?? '')) return undefined;
  return source.key;
}

/** Shared caching only for an already validated, explicitly public TMDB raster.
 * Preserve origin cache restrictions; never cache private, partial or negotiated
 * user-dependent content. Never change the original image bytes.
 */
export function publicTmdbImageCacheHeaders(input: {
  publicBrowse: boolean; request: Request; targetUrl: string; finalUrl: string; response: Response;
}): Record<string, string> | undefined {
  const { publicBrowse, request, targetUrl, finalUrl, response } = input;
  const source = tmdbImageIdentity(targetUrl);
  const final = tmdbImageIdentity(finalUrl);
  if (!publicTmdbImageRequestKey(publicBrowse, request, targetUrl) || !source || source.key !== final?.key ||
      response.status !== 200 ||
      response.headers.has('set-cookie') || !response.body) return undefined;
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!['image/jpeg','image/png','image/webp','image/avif'].includes(contentType)) return undefined;
  const control = response.headers.get('cache-control') ?? '';
  if (!/(?:^|,)\s*public\s*(?:,|$)/i.test(control) || /(?:^|,)\s*(?:private|no-store|no-cache)(?:\s*[,=]|$)/i.test(control)) return undefined;
  const vary = (response.headers.get('vary') ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (vary.some(value => value !== 'accept-encoding')) return undefined;
  const seconds = (name: string) => {
    const match = new RegExp('(?:^|,)\\s*' + name + '=(\\d+)\\s*(?:,|$)', 'i').exec(control);
    return match ? Number(match[1]) : undefined;
  };
  const maxAge = seconds('max-age');
  const sharedAge = seconds('s-maxage') ?? maxAge;
  const age = Number(response.headers.get('age') ?? '0');
  if (!Number.isFinite(age) || age < 0 || !sharedAge || !maxAge) return undefined;
  const browserTTL = Math.floor(Math.min(3600, maxAge - age, sharedAge - age));
  const cdnTTL = Math.floor(Math.min(3600, sharedAge - age));
  if (browserTTL <= 0 || cdnTTL <= 0) return undefined;
  return {
    'Cache-Control': 'public, max-age=' + browserTTL + ', no-transform',
    'Netlify-CDN-Cache-Control': 'public, durable, max-age=' + cdnTTL + ', no-transform',
    'Netlify-Vary': 'query',
    'X-LibreTV-Image-Cache-Policy': 'public-tmdb-v1',
  };
}
