'use client';

import { getMediaPlaybackKind } from '@/lib/media-playback';
import { parseM3u8Playlist } from '@/lib/m3u8-parse';
import { buildSegmentCacheKey } from '@/lib/video-cache';
import { validateSourceUrl } from '@/lib/utils';
import { clearStartupSegments, storeStartupSegment, trackStartupSegment, STARTUP_SEGMENT_BUDGET } from './startup-segment-cache';
import { resolveIpadEpisodeUrl } from './episode-navigation';
import type { VerifiedIpadResource } from '@/core/resource/coordinator';

const CHANNEL_TTL_MS = 35_000;
let channelGeneration = 0;
const SEGMENT_LIMIT_BYTES = STARTUP_SEGMENT_BUDGET / 2;
/** Background prefetch is deliberately narrower than explicit player navigation. */
export function isSafeStartupFetchUrl(raw: string): boolean {
  if (!validateSourceUrl(raw)) return false;
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host || host === 'localhost' || host.endsWith('.localhost') ||
        host.endsWith('.local') || host.endsWith('.internal') ||
        host === '[::1]' || host.startsWith('[fe80:') ||
        host.startsWith('[fc') || host.startsWith('[fd')) return false;
    const ip = host.split('.').map((part) => Number(part));
    if (ip.length === 4 && ip.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      if (ip[0] === 0 || ip[0] === 10 || ip[0] === 127 || ip[0] >= 224 ||
          (ip[0] === 169 && ip[1] === 254) || (ip[0] === 192 && ip[1] === 168) ||
          (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31) ||
          (ip[0] === 100 && ip[1] >= 64 && ip[1] <= 127)) return false;
    }
    return true;
  } catch { return false; }
}
export type StartupChannelState = 'idle' | 'buffering' | 'ready' | 'unavailable';
interface PrimaryChannel {
  url: string;
  controller: AbortController;
  expires: ReturnType<typeof setTimeout>;
  handoff: boolean;
  state: StartupChannelState;
}
export interface PreparedStandby {
  mediaId: string;
  primaryKey: string;
  sourceKey: string;
  vodId: string;
  sourceUrl: string;
  episodeIndex: number;
  episodeCount: number;
  episodeLabel?: string;
  episodeUrl: string;
  year?: string;
  expiresAt: number;
}
let primary: PrimaryChannel | null = null;
let standby: PreparedStandby | null = null;
let explicitHandoff = false;

export function ipadStartupSegmentCount(connection?: { saveData?: boolean; effectiveType?: string; downlink?: number; rtt?: number }): number {
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType ?? '')) return 0;
  return connection?.effectiveType === '3g' || (connection?.downlink !== undefined && connection.downlink < 2) || (connection?.rtt !== undefined && connection.rtt > 500) ? 1 : 2;
}
export function getIpadStartupBufferPolicy(connection?: { saveData?: boolean; effectiveType?: string }): {
  maxBufferLength: number; maxMaxBufferLength: number; maxBufferSize: number;
} {
  if (connection?.saveData || /^(slow-)?2g$/.test(connection?.effectiveType ?? '')) {
    return { maxBufferLength: 10, maxMaxBufferLength: 20, maxBufferSize: 16_000_000 };
  }
  if (ipadStartupSegmentCount(connection) === 1) {
    return { maxBufferLength: 16, maxMaxBufferLength: 30, maxBufferSize: 32_000_000 };
  }
  return { maxBufferLength: 30, maxMaxBufferLength: 60, maxBufferSize: 60_000_000 };
}
function releasePrimary(clearBytes: boolean): void {
  channelGeneration += 1;
  if (primary) {
    primary.controller.abort();
    clearTimeout(primary.expires);
    primary = null;
  }
  if (clearBytes) clearStartupSegments();
}
/** Only raw unencrypted clear TS fragments, never DRM keys, AES or BYTERANGE. */
async function readBounded(response: Response, maxBytes: number): Promise<ArrayBuffer | null> {
  if (!response.ok || !response.body) return null;
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) { await response.body.cancel().catch(() => {}); return null; }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    if (!size) return null;
    const output = new Uint8Array(size);
    let position = 0;
    for (const chunk of chunks) { output.set(chunk, position); position += chunk.byteLength; }
    return output.buffer;
  } finally { reader.releaseLock(); }
}
async function bufferChannel(entry: PrimaryChannel, count: number): Promise<void> {
  const { controller, url } = entry;
  const generation = channelGeneration;
  try {
    const list = await parseM3u8Playlist(url, 0, count === 1 ? 240 : 360,
      { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]), stripLeadAd: false });
    if (controller.signal.aborted || list.byterange || list.aesConf || !list.segments.length) {
      if (primary === entry && generation === channelGeneration) entry.state = 'unavailable';
      return;
    }
    // An fMP4 stream also needs its EXT-X-MAP initialization bytes. Keep the
    // group within two requests when present (init + first media fragment).
    const urls = [
      ...(list.initSegment ? [list.initSegment] : []),
      ...list.segments.slice(0, list.initSegment ? 1 : count).map((segment) => segment.url),
    ];
    let ready = 0;
    await Promise.all(urls.map((fragmentUrl) => {
      const task = (async () => {
        if (!isSafeStartupFetchUrl(fragmentUrl)) return;
        const started = performance.now();
        try {
          const response = await fetch(fragmentUrl, {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
            credentials: 'omit', cache: 'no-store',
          });
          const data = await readBounded(response, SEGMENT_LIMIT_BYTES);
          if (data && !controller.signal.aborted && primary === entry && generation === channelGeneration &&
              storeStartupSegment(buildSegmentCacheKey(fragmentUrl), data, performance.now() - started)) ready++;
        } catch {
          // CORS, network or timeout: hls.js uses its original network fallback.
        }
      })();
      trackStartupSegment(buildSegmentCacheKey(fragmentUrl), task);
      return task;
    }));
    if (primary === entry && !controller.signal.aborted && generation === channelGeneration)
      entry.state = ready === urls.length ? 'ready' : 'unavailable';
  } catch {
    if (primary === entry && !controller.signal.aborted) entry.state = 'unavailable';
  }
}
/** Start one exact-URL primary channel, with at most two short-lived TS segments. */
export function startIpadStartupChannel(url: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined' ||
      typeof navigator === 'undefined' || document.visibilityState !== 'visible' ||
      getMediaPlaybackKind(url) !== 'hls' || !isSafeStartupFetchUrl(url)) return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  const count = ipadStartupSegmentCount(connection);
  if (!count) return false;
  if (primary?.url === url && !primary.controller.signal.aborted) return true;
  releasePrimary(true);
  standby = null;
  explicitHandoff = false;
  const controller = new AbortController();
  const entry: PrimaryChannel = {
    url, controller, handoff: false, state: 'buffering',
    expires: setTimeout(() => { if (primary === entry) releasePrimary(true); }, CHANNEL_TTL_MS),
  };
  primary = entry;
  void bufferChannel(entry, count);
  return true;
}
export function ipadStartupChannelStatus(): StartupChannelState { return primary?.state ?? 'idle'; }
/** The explicit Play gesture is the only reason a detail-owned channel survives navigation. */
export function armIpadStartupChannelHandoff(url: string): void {
  // Preserve the verified standby even when the primary uses native MP4/HLS.
  // A mismatched primary belongs to an older media selection and must not transfer.
  if (primary && primary.url !== url) releasePrimary(true);
  explicitHandoff = true;
  if (primary?.url === url) primary.handoff = true;
}
export function releaseIpadStartupChannelOnDetailLeave(): void {
  if (!explicitHandoff) { releasePrimary(true); standby = null; }
}
export function cancelIpadStartupChannel(): void {
  releasePrimary(true);
  standby = null;
  explicitHandoff = false;
}
/** Verified backup has the same title identity, but must be a different provider. */
export function registerIpadStandby(mediaId: string, primaryKey: string, match: VerifiedIpadResource): boolean {
  const episodeUrl = resolveIpadEpisodeUrl(match.detail?.episodes ?? [], match.episodeIndex);
  if (!mediaId || primaryKey.startsWith(match.source.key + ':') || !episodeUrl || !validateSourceUrl(episodeUrl) ||
      !validateSourceUrl(match.item.sourceUrl || match.source.url)) return false;
  standby = {
    mediaId, primaryKey, sourceKey: match.source.key, vodId: String(match.item.vodId),
    sourceUrl: match.item.sourceUrl || match.source.url, episodeIndex: match.episodeIndex,
    episodeCount: match.episodeCount,
    episodeLabel: match.detail?.episodeItems?.[match.episodeIndex]?.title,
    episodeUrl, year: match.item.year, expiresAt: Date.now() + CHANNEL_TTL_MS,
  };
  return true;
}
/** Fast recovery accepts only the same item identity and the same episode index. */
export function takeIpadStandby(
  mediaId: string, failedKey: string, episodeIndex: number, excluded: ReadonlySet<string>,
  expectedEpisodeLabel?: string,
): PreparedStandby | null {
  const ready = standby;
  if (!ready || ready.mediaId !== mediaId ||
      ready.primaryKey !== failedKey || ready.episodeIndex !== episodeIndex ||
      ready.expiresAt <= Date.now() || excluded.has(ready.sourceKey + ':' + ready.vodId)) return null;
  // Single-episode movies are unambiguous; multi-episode titles require
  // matching labels or fall back to the existing cross-source episode resolver.
  const norm = (value: string) => value.toLowerCase().replace(/\s+/g, '');
  if (expectedEpisodeLabel && ready.episodeCount > 1 &&
      norm(expectedEpisodeLabel) !== norm(ready.episodeLabel ?? '')) return null;
  standby = null;
  return ready;
}
