import type { IpadResourceDiagnostic } from '@/core/resource/coordinator';

const KEY = 'libretv:ipad:resource-verdicts:v2';
const MAX_RECORDS = 64;
const TTL_MS = 10 * 60_000;
interface StoredVerdict extends IpadResourceDiagnostic { at: number; target: string; }

function read(now = Date.now()): StoredVerdict[] {
  if (typeof window === 'undefined') return [];
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is StoredVerdict =>
      entry && typeof entry.sourceKey === 'string' &&
      typeof entry.vodId === 'string' && typeof entry.target === 'string' &&
      Array.isArray(entry.reasons) && typeof entry.at === 'number' &&
      now >= entry.at && now - entry.at <= TTL_MS &&
      (entry.verdict === 'verified' || entry.verdict === 'uncertain' ||
       entry.verdict === 'rejected' || entry.verdict === 'unavailable')).slice(-MAX_RECORDS);
  } catch { return []; }
}

/** Stores only bounded, short-lived verdict metadata, never tokens or URLs. */
export function recordIpadResourceVerdict(result: IpadResourceDiagnostic, target: string): void {
  if (typeof window === 'undefined' || !result.sourceKey || !result.vodId || !target) return;
  try {
    const previous = read().filter((entry) =>
      !(entry.target === target && entry.sourceKey === result.sourceKey && entry.vodId === result.vodId));
    previous.push({
      sourceKey: result.sourceKey, vodId: result.vodId, verdict: result.verdict,
      reasons: [...result.reasons].filter((reason) => typeof reason === 'string').slice(0, 4),
      target, at: Date.now(),
    });
    window.sessionStorage.setItem(KEY, JSON.stringify(previous.slice(-MAX_RECORDS)));
  } catch { /* Private mode must not break playback. */ }
}

/** Never apply a rejection for one catalogue work to another work. */
export function getRejectedIpadResourceKeys(target: string): Set<string> {
  return new Set(read().filter((entry) => entry.target === target &&
    entry.verdict === 'rejected' && entry.reasons.some((reason) =>
      reason === 'different-title' || reason === 'different-media-type'))
    .map((entry) => entry.sourceKey + ':' + entry.vodId));
}
