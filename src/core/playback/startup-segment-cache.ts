// Ephemeral exact-URL startup media bytes; only hls.js on the iPad watch route
// may consume them. No persistent writes and no sharing with unrelated titles.
export const STARTUP_SEGMENT_BUDGET = 8 * 1024 * 1024;
const TTL_MS = 30_000;
const pending = new Map<string, Promise<unknown>>();
let generation = 0;
interface Entry { data: ArrayBuffer; costMs: number; expires: number }
const entries = new Map<string, Entry>();
const expirations = new Map<string, ReturnType<typeof setTimeout>>();
let bytes = 0;
function remove(url: string) {
  const timer = expirations.get(url);
  if (timer !== undefined) clearTimeout(timer);
  expirations.delete(url);
  const previous = entries.get(url);
  if (previous) bytes -= previous.data.byteLength;
  entries.delete(url);
}
export function clearStartupSegments(): void {
  for (const timer of expirations.values()) clearTimeout(timer);
  expirations.clear();
  entries.clear();
  bytes = 0;
  pending.clear();
  generation += 1;
}
export function startupSegmentBytes(): number { return bytes; }
export function startupSegmentCount(): number { return entries.size; }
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
  const timer = setTimeout(() => {
    const entry = entries.get(url);
    if (entry && entry.expires <= Date.now()) remove(url);
  }, TTL_MS);
  expirations.set(url, timer);
  return true;
}
/** One-time transfer prevents reusing stale startup data on a retry. */
export function takeStartupSegment(url: string): { data: ArrayBuffer; costMs: number } | null {
  const entry = entries.get(url);
  remove(url);
  return entry && entry.expires > Date.now() ? { data: entry.data, costMs: entry.costMs } : null;
}

/** Share only an already-running exact fragment request, never start a new one.
 * A cold or slow prefetch must not hold up the player's normal network path. */
export function trackStartupSegment(url: string, task: Promise<unknown>): void {
  const currentGeneration = generation;
  pending.set(url, task);
  void task.catch(() => {}).finally(() => {
    if (generation === currentGeneration && pending.get(url) === task) pending.delete(url);
  });
}
export async function awaitStartupSegment(url: string, waitMs = 80): Promise<ReturnType<typeof takeStartupSegment>> {
  const task = pending.get(url);
  if (!task) return null;
  const currentGeneration = generation;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([task.catch(() => {}), new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    })]);
    return generation === currentGeneration ? takeStartupSegment(url) : null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
