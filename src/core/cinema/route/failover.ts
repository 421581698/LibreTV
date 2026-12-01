import type { VerifiedIpadResource } from '@/core/resource/coordinator';
import { buildWatchUrl, validateSourceUrl } from '@/lib/utils';
import { isSafeStartupFetchUrl } from '@/core/playback/startup-channel-manager';
import { canPreserveCinemaRouteQuality } from './preference';
import { maySwitchCinemaRoute } from './guard';
import type { QualityEntry } from '@/lib/types';
import type { QualityPreference } from '@/lib/player-quality';

export interface CinemaColdFailoverInput {
  candidate: VerifiedIpadResource;
  sourceKey: string;
  vodId: string;
  currentIndex: number;
  catalogueId: string;
  title: string;
  identityVerified: boolean;
  destinationAuthorized: boolean;
  preference: QualityPreference;
  quality?: QualityEntry;
  currentEpisodeLabel?: string;
  position: number;
  query: URLSearchParams;
}
export interface CinemaColdFailoverPlan {
  href: string;
  targetKey: string;
}
/** Bounded fallback after confirmed playback failure; a probe is NOT a decoded standby. */
export function planCinemaColdFailover(input: CinemaColdFailoverInput): CinemaColdFailoverPlan | null {
  const c = input.candidate;
  const targetKey = c.source.key + ':' + String(c.item.vodId);
  const currentKey = input.sourceKey + ':' + input.vodId;
  const previous: unknown = (() => {
    try { return JSON.parse(input.query.get('failoverTried') || '[]'); }
    catch { return []; }
  })();
  const tried = Array.isArray(previous)
    ? previous.filter((key): key is string => typeof key === 'string').slice(0, 2)
    : [];
  if (!input.catalogueId || !input.title.trim() || !Number.isSafeInteger(input.currentIndex) ||
      input.currentIndex < 0 || tried.length >= 2 || tried.includes(targetKey) ||
      !c.detail || c.episodeCount <= input.currentIndex || c.episodeIndex !== input.currentIndex)
    return null;
  const targetEpisode = c.detail.episodes?.[input.currentIndex] ?? '';
  const targetUrl = typeof targetEpisode === 'string' ? targetEpisode :
    (targetEpisode && typeof targetEpisode === 'object' && 'url' in targetEpisode
      ? String(targetEpisode.url) : '');
  const sourceUrl = c.item.sourceUrl || c.source.url;
  if (!validateSourceUrl(sourceUrl) || !isSafeStartupFetchUrl(targetUrl)) return null;
  // A numbered series can have reordered episodes on another CMS provider.
  // Without a matching title/label on both sides, do not auto-resume it.
  const norm = (label: string) => label.toLowerCase().replace(/\s+/g, '');
  const destinationLabel = c.detail.episodeItems?.[input.currentIndex]?.title;
  const episodeVerified = c.episodeCount === 1 && input.currentIndex === 0 ||
    Boolean(input.currentEpisodeLabel && destinationLabel &&
      norm(input.currentEpisodeLabel) === norm(destinationLabel));
  if (!maySwitchCinemaRoute({
    cause: 'error',
    from: JSON.stringify([input.sourceKey, input.vodId]),
    to: JSON.stringify([c.source.key, c.item.vodId]),
    sourceVerified: input.identityVerified && c.segmentVerified === true,
    episodeVerified,
    qualityCompatible: canPreserveCinemaRouteQuality(input.preference, input.quality),
    automaticRecoveryEnabled: true, titleVerified: input.identityVerified,
    destinationAuthorized: input.destinationAuthorized,
    standbyReady: false, coldRecoveryApproved: true, segmentVerified: c.segmentVerified === true,
  })) return null;
  const initial = buildWatchUrl({
    sourceKey: c.source.key, vodId: String(c.item.vodId), index: input.currentIndex,
    title: input.title, episodeUrl: targetUrl,
    sourceUrl, detail: c.source.detail,
  });
  const params = new URLSearchParams(initial.split('?')[1]);
  for (const [key, value] of input.query.entries()) {
    if (key.startsWith('identity') && value) params.set(key, value);
  }
  if (c.item.year) params.set('identitySearchYear', c.item.year);
  params.set('mediaId', input.catalogueId);
  if (Number.isFinite(input.position) && input.position > 5)
    params.set('position', String(Math.floor(input.position)));
  params.set('failoverTried', JSON.stringify([...tried, currentKey].slice(-2)));
  return { href: '/ipad-edition/watch?' + params.toString(), targetKey };
}
