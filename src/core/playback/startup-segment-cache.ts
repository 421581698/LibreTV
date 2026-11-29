// Short-lived, exact-URL startup bytes; never persist to disk.
export const STARTUP_SEGMENT_BUDGET = 8 * 1024 * 1024;
const TTL = 30_000;
type Entry = { data: ArrayBuffer; costMs: number; expires: number };
const entries = new Map<string, Entry>();
let bytes = 0;
function remove(url: string) {
  const entry = entries.get(url);
  if (entry) bytes -= entry.data.byteLength;
  entries.delete(url);
}
export function clearStartupSegments() {
  entries.clear();
  bytes = 0;
}
export function storeStartupSegment(url: string, data: ArrayBuffer, costMs: number): boolean {
  if (!data.byteLength || data.byteLength > STARTUP_SEGMENT_BUDGET) return false;
  remove(url);
  for (const [key, entry] of entries) {
    if (entry.expires <= Date.now() || bytes + data.byteLength > STARTUP_SEGMENT_BUDGET) remove(key);
  }
  entries.set(url, { data, costMs: Math.max(1, costMs), expires: Date.now() + TTL });
  bytes += data.byteLength;
  setTimeout(() => {
    const entry = entries.get(url);
    if (entry && entry.expires <= Date.now()) remove(url);
  }, TTL);
  return true;
}
export function takeStartupSegment(url: string): { data: ArrayBuffer; costMs: number } | null {
  const entry = entries.get(url);
  remove(url);
  return entry && entry.expires > Date.now() ? { data: entry.data, costMs: entry.costMs } : null;
}
