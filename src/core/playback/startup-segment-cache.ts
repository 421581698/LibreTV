// Ephemeral exact-URL startup media bytes; only hls.js on the iPad watch route
// may consume them. No persistent writes and no sharing with unrelated titles.
export const STARTUP_SEGMENT_BUDGET = 8 * 1024 * 1024;
const TTL_MS = 30_000;
interface Entry { data: ArrayBuffer; costMs: number; expires: number }
const entries = new Map<string, Entry>();
let bytes = 0;
function remove(url: string) {
  const previous = entries.get(url);
  if (previous) bytes -= previous.data.byteLength;
  entries.delete(url);
}
export function clearStartupSegments(): void {
  entries.clear();
  bytes = 0;
}
export function startupSegmentBytes(): number { return bytes; }
export function storeStartupSegment(url: string, data: ArrayBuffer, costMs: number): boolean {
  if (!url || !data.byteLength || data.byteLength > STARTUP_SEGMENT_BUDGET) return false;
  remove(url);
  for (const [key, entry] of entries) {
    if (entry.expires <= Date.now()) remove(key);
  }
  while (bytes + data.byteLength > STARTUP_SEGMENT_BUDGET && entries.size) {
    remove(entries.keys().next().value!);
  }
  entries.set(url, { data, costMs: Math.max(1, costMs), expires: Date.now() + TTL_MS });
  bytes += data.byteLength;
  setTimeout(() => {
    const entry = entries.get(url);
    if (entry && entry.expires <= Date.now()) remove(url);
  }, TTL_MS);
  return true;
}
/** One-time transfer prevents reusing stale startup data on a retry. */
export function takeStartupSegment(url: string): { data: ArrayBuffer; costMs: number } | null {
  const entry = entries.get(url);
  remove(url);
  return entry && entry.expires > Date.now() ? { data: entry.data, costMs: entry.costMs } : null;
}
