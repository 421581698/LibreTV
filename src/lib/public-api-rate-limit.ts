/**
 * Best-effort per-client rate limiting for anonymous read/probe endpoints.
 * Netlify supplies x-nf-client-connection-ip; the fallback is the first
 * forwarded address. Entries expire lazily and the map is strictly bounded.
 */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function checkPublicApiRateLimit(
  request: Request,
  action: string,
  limit = 30,
  windowMs = 60_000,
): { allowed: boolean; retryAfterSeconds: number } {
  const trustedIp = request.headers.get('x-nf-client-connection-ip')?.trim();
  // Do not trust caller-supplied forwarding headers for identity. Netlify sets
  // x-nf-client-connection-ip at the edge; when absent, share one conservative
  // fallback bucket instead of allowing clients to spoof unlimited identities.
  const clientIp = trustedIp || 'unknown';
  const key = `${action}:${clientIp}`;
  const now = Date.now();
  const current = buckets.get(key);

  if (!current || current.resetAt <= now) {
    if (buckets.size >= MAX_BUCKETS) {
      for (const [entryKey, entry] of buckets) {
        if (entry.resetAt <= now) buckets.delete(entryKey);
        if (buckets.size < MAX_BUCKETS) break;
      }
      while (buckets.size >= MAX_BUCKETS) {
        const oldest = buckets.keys().next().value;
        if (!oldest) break;
        buckets.delete(oldest);
      }
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (current.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
    };
  }
  current.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}
