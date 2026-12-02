import { resolveIpadCrossSourceEpisodeIndex, resolveIpadEpisodeUrl } from '@/core/playback/episode-navigation';
import { api, type LiveProbeResult } from '@/lib/client-api';
import { getMovieSearchTerms, matchesMovieTitle } from '@/lib/movie-title-match';
import { validateSourceUrl } from '@/lib/utils';
import type { SearchResultItem, SourceConfig, VideoDetail } from '@/lib/types';
import { ipadIdentityKey, type IpadMovieIdentity } from '@/core/identity/assess-media';
import { decideEvidence } from '@/core/evidence/decision';
import { getRejectedIpadResourceKeys, recordIpadResourceVerdict } from '@/core/resource/verdict-registry';

export interface VerifiedIpadResource {
  item: SearchResultItem;
  source: SourceConfig;
  episodeCount: number;
  episodeIndex: number;
  /** Reuse identity-verified detail in the player cache; never fetch it twice. */
  detail?: VideoDetail;
  /** True only when the live probe fetched a real target media segment. Not decoded output. */
  segmentVerified?: boolean;
}

export interface IpadResourceDiagnostic {
  sourceKey: string;
  vodId: string;
  verdict: 'verified' | 'uncertain' | 'rejected' | 'unavailable';
  reasons: readonly string[];
}

export interface IpadResourceSearch {
  expected: IpadMovieIdentity;
  sources: SourceConfig[];
  yellowFilter: boolean;
  signal: AbortSignal;
  excluded?: ReadonlySet<string>;
  maxDetails?: number;
  /** Interactive startup prefers the first eligible resource over extra probes. */
  fastStart?: boolean;
  /** Automatic provider replacement requires conflict-free year/type/title evidence. */
  strictIdentity?: boolean;
  requiredEpisodeCount?: number;
  requiredEpisodeLabel?: string;
  rank?: (items: SearchResultItem[]) => SearchResultItem[];
  onDiagnostic?: (record: IpadResourceDiagnostic) => void;
}

export const ipadResourceKey = (sourceKey: string, vodId: string) => sourceKey + ':' + vodId;

/**
 * Probing is not decoding. Skip only definitely broken media URLs. Timeouts,
 * blocked upstreams and 401/403/5xx are inconclusive on another device.
 */
export function hasDefinitivePlaybackFailure(result: LiveProbeResult | undefined): boolean {
  if (!result || result.ok || result.timedOut) return false;
  if (result.status === 404 || result.status === 410) return true;
  return /^(返回内容不是有效的 m3u8|返回内容不是流媒体|playlist 中没有可用的流地址|源返回错误占位内容)/.test(result.error ?? '');
}


/**
 * Shared bounded background discovery for the detail-page Play action and
 * direct player recovery. An exact CMS title is necessary but never sufficient:
 * the provider detail must also pass identity checks and include episodes.
 */
export async function findVerifiedIpadResource(options: IpadResourceSearch): Promise<VerifiedIpadResource | undefined> {
  if (options.fastStart) return findFastStartIpadResource(options);
  const { expected, sources, yellowFilter, signal, rank, onDiagnostic } = options;
  if (signal.aborted || !sources.length || !expected.titles.some((title) => title.trim())) return undefined;
  const usableSources = sources.filter((source) => validateSourceUrl(source.url));
  if (!usableSources.length) return undefined;
  const terms = getMovieSearchTerms(expected.titles[0] || '', expected.titles.slice(1));
  const matches = new Map<string, { item: SearchResultItem; source: SourceConfig }>();
  const target = ipadIdentityKey(expected);
  const knownWrong = getRejectedIpadResourceKeys(target);
  const diagnose = (record: IpadResourceDiagnostic) => {
    recordIpadResourceVerdict(record, target);
    onDiagnostic?.(record);
  };

  const resultsByTerm: SearchResultItem[][] = terms.map(() => []);
  let nextTerm = 0;
  const searchWorker = async () => {
  while (!signal.aborted && nextTerm < terms.length) {
    const termIndex = nextTerm++;
    const term = terms[termIndex];
    try {
      const response = await api.search(term, usableSources, yellowFilter, { signal });
      if (signal.aborted) return undefined;
      resultsByTerm[termIndex] = response.list;
    } catch (error) {
      if (signal.aborted) return undefined;
      // A failed provider must not prevent another enabled provider from working.
      diagnose({ sourceKey: '', vodId: '', verdict: 'unavailable', reasons: [
        error instanceof Error ? error.name : 'search-failed',
      ] });
    }
  }

  };
  await Promise.all(Array.from({ length: Math.min(3, terms.length) }, searchWorker));
  if (signal.aborted) return undefined;

  for (const item of resultsByTerm.flat()) {
    const source = usableSources.find((candidate) => candidate.key === item.sourceKey);
    if (!source) continue;
    const key = ipadResourceKey(item.sourceKey, String(item.vodId));
    if (options.excluded?.has(key) || knownWrong.has(key) || matches.has(key)) continue;
    matches.set(key, { item, source });
  }

  const candidates = Array.from(matches.values(), (value) => value.item);
  const exact = (item: SearchResultItem) => expected.titles.some(
    (title) => title.trim() && matchesMovieTitle(title, item.name),
  );
  // Search labels are discovery hints, not authoritative detail metadata.
  // Exact matches retain priority; other returned hits get a bounded detail check.
  const order = (items: SearchResultItem[]) => rank ? rank(items) : items;
  const ranked = [...order(candidates.filter(exact)), ...order(candidates.filter(item => !exact(item)))];
  const maxDetails = Math.min(24, Math.max(1, options.maxDetails ?? 12));
  let inspected = 0;
  let fallback: VerifiedIpadResource | undefined;
  let fallbackConfidence = -1;
  let provisionalProbes = 0;
  for (const candidate of ranked) {
    if (signal.aborted || inspected >= maxDetails) break;
    const entry = matches.get(ipadResourceKey(candidate.sourceKey, String(candidate.vodId)));
    if (!entry) continue;
    inspected += 1;
    const sourceUrl = entry.item.sourceUrl || entry.source.url;
    if (!validateSourceUrl(sourceUrl)) continue;
    try {
      const detail = await api.detail(entry.item.vodId, { ...entry.source, url: sourceUrl }, signal);
      if (signal.aborted) return undefined;
      const assessment = decideEvidence([{ kind: 'catalogue', expected, candidate: {
        title: detail.videoInfo?.title || '',
        originalTitle: detail.videoInfo?.originalTitle,
        years: [detail.videoInfo?.year, entry.item.year],
        typeNames: [detail.videoInfo?.typeName, entry.item.typeName],
      } }]);
      const requiredIndex = Math.max(0, (options.requiredEpisodeCount ?? 1) - 1);
      const matchedIndex = resolveIpadCrossSourceEpisodeIndex(
        detail.episodes ?? [], detail.episodeItems, requiredIndex, options.requiredEpisodeLabel,
      );
      const episode = resolveIpadEpisodeUrl(detail.episodes ?? [], matchedIndex);
      const playable = Boolean(episode && validateSourceUrl(episode));
      // Initial user-directed discovery can tolerate conflicting CMS metadata.
      // Autonomous replacement cannot: it might switch to another film or season.
      const identityAllowed = assessment.playableByIdentityPolicy &&
        (options.strictIdentity !== true || assessment.reasons.length === 0);
      if (identityAllowed && playable) {
        // Existing live probe checks HLS playlists/segments with SSRF and host
        // limits. A bounded inconclusive probe cannot blacklist a valid film.
        let probe: LiveProbeResult | undefined;
        try {
          const result = await api.liveProbe([episode], AbortSignal.any([
            signal, AbortSignal.timeout(options.fastStart ? 800 : 3000),
          ]));
          if (signal.aborted) return undefined;
          probe = result.results.find((entry) => entry.url === episode);
        } catch {
          if (signal.aborted) return undefined;
          // Probe transport errors do not prove a media stream is broken.
        }
        if (hasDefinitivePlaybackFailure(probe)) {
          diagnose({ sourceKey: entry.source.key, vodId: String(entry.item.vodId),
            verdict: 'unavailable', reasons: ['playback-probe-definitive-failure'] });
          continue;
        }
        diagnose({ sourceKey: entry.source.key, vodId: String(entry.item.vodId),
          verdict: assessment.identity, reasons: assessment.reasons });
        const verified = { ...entry, episodeCount: detail.episodes.length, episodeIndex: matchedIndex, detail,
          segmentVerified: probe?.ok === true && probe.level === 'segment' };
        // A confirmed segment outranks a reachable-only or inconclusive source.
        // Keep at most two provisional checks so recovery remains bounded.
        if (options.fastStart || (probe?.ok && probe.level === 'segment')) return verified;
        const confidence = probe?.ok
          ? (probe.level === 'manifest' ? 2 : probe.level === 'head' ? 1 : 0)
          : 0;
        if (confidence > fallbackConfidence) {
          fallback = verified;
          fallbackConfidence = confidence;
        }
        if (++provisionalProbes >= 2) return fallback;
        continue;
      }
      diagnose({ sourceKey: entry.source.key, vodId: String(entry.item.vodId),
        verdict: playable ? (identityAllowed ? assessment.identity : 'rejected') : 'unavailable',
        reasons: playable ? assessment.reasons : ['missing-or-invalid-episode-url'] });
    } catch (error) {
      if (signal.aborted) return undefined;
      diagnose({ sourceKey: entry.source.key, vodId: String(entry.item.vodId),
        verdict: 'unavailable', reasons: [error instanceof Error ? error.name : 'detail-failed'] });
    }
  }
  return signal.aborted ? undefined : fallback;
}

/**
 * Detail-page fast path. Streaming callbacks let a healthy provider advance to
 * identity/detail/probe immediately, without waiting for slow providers or all
 * translated-title searches. Kept separate from the exhaustive recovery path.
 */
async function findFastStartIpadResource(options: IpadResourceSearch): Promise<VerifiedIpadResource | undefined> {
  const { expected, yellowFilter, signal } = options;
  if (signal.aborted || !expected.titles.some((title) => title.trim())) return undefined;
  const sources = options.sources.filter((source) => validateSourceUrl(source.url));
  if (!sources.length) return undefined;
  const bySource = new Map(sources.map((source) => [source.key, source]));
  const terms = getMovieSearchTerms(expected.titles[0] || '', expected.titles.slice(1));
  const rejected = getRejectedIpadResourceKeys(ipadIdentityKey(expected));
  const seen = new Set<string>();
  const queue: Array<{ item: SearchResultItem; source: SourceConfig }> = [];
  const stop = new AbortController();
  const workerSignal = AbortSignal.any([signal, stop.signal]);
  let notify: (() => void) | undefined;
  let finished = false;
  let nextTerm = 0;
  const dispatch: { current?: () => void } = {};
  const wake = () => { const waiter = notify; notify = undefined; waiter?.(); };
  signal.addEventListener('abort', wake, { once: true });
  const enqueue = (items: SearchResultItem[]) => {
    if (workerSignal.aborted) return;
    for (const item of items) {
      const source = bySource.get(item.sourceKey);
      if (!source || !item.vodId) continue;
      const key = ipadResourceKey(item.sourceKey, String(item.vodId));
      if (seen.has(key) || rejected.has(key) || options.excluded?.has(key)) continue;
      seen.add(key);
      queue.push({ item, source });
    }
    if (queue.length) {
      // Exact titles go first; historical source quality decides ties.
      const rank = options.rank;
      if (rank) {
        const order = new Map(rank(queue.map((entry) => entry.item)).map((item, index) =>
          [ipadResourceKey(item.sourceKey, String(item.vodId)), index]));
        queue.sort((a, b) => (order.get(ipadResourceKey(a.item.sourceKey, String(a.item.vodId))) ?? 999) -
          (order.get(ipadResourceKey(b.item.sourceKey, String(b.item.vodId))) ?? 999));
      }
      queue.sort((a, b) =>
        Number(expected.titles.some((title) => matchesMovieTitle(title, b.item.name))) -
        Number(expected.titles.some((title) => matchesMovieTitle(title, a.item.name))));
    }
    wake();
    dispatch.current?.();
  };
  const searchWorker = async () => {
    while (!workerSignal.aborted && nextTerm < terms.length) {
      const term = terms[nextTerm++];
      try {
        const response = await api.search(term, sources, yellowFilter, {
          signal: workerSignal,
          onSource: (outcome) => { if (outcome.ok) enqueue(outcome.list); },
        });
        enqueue(response.list);
      } catch {
        // Failed search terms do not block a healthy source or a second alias.
      }
    }
  };
  const workers = Array.from({ length: Math.min(3, terms.length) }, searchWorker);
  void Promise.all(workers).then(() => { finished = true; wake(); dispatch.current?.(); });
  const maxDetails = Math.min(24, Math.max(1, options.maxDetails ?? 12));
  let inspected = 0;
  let active = 0;
  let settled = false;
  const concurrency = 3;
  let finish: ((match: VerifiedIpadResource | undefined) => void) | undefined;
  const answer = new Promise<VerifiedIpadResource | undefined>((resolve) => { finish = resolve; });
  const complete = (match: VerifiedIpadResource | undefined) => {
    if (settled) return;
    settled = true;
    finish?.(match);
    wake();
  };
  const verify = async ({ item, source }: { item: SearchResultItem; source: SourceConfig }) => {
    const url = item.sourceUrl || source.url;
    if (!validateSourceUrl(url)) return;
    try {
      const detail = await api.detail(String(item.vodId), { ...source, url },
        AbortSignal.any([workerSignal, AbortSignal.timeout(2500)]));
      if (workerSignal.aborted) return;
      const evidence = decideEvidence([{ kind: 'catalogue', expected, candidate: {
        title: detail.videoInfo?.title || '', originalTitle: detail.videoInfo?.originalTitle,
        years: [detail.videoInfo?.year, item.year],
        typeNames: [detail.videoInfo?.typeName, item.typeName],
      } }]);
      const episodeIndex = resolveIpadCrossSourceEpisodeIndex(
        detail.episodes ?? [], detail.episodeItems,
        Math.max(0, (options.requiredEpisodeCount ?? 1) - 1), options.requiredEpisodeLabel);
      const episode = resolveIpadEpisodeUrl(detail.episodes ?? [], episodeIndex);
      const identityAllowed = evidence.playableByIdentityPolicy &&
        (options.strictIdentity !== true || evidence.reasons.length === 0);
      if (!identityAllowed || !episode || !validateSourceUrl(episode)) {
        const verdict = episode ? (identityAllowed ? evidence.identity : 'rejected') : 'unavailable';
        const reasons = episode ? evidence.reasons : ['missing-or-invalid-episode-url'];
        const diagnostic: IpadResourceDiagnostic = {
          sourceKey: source.key, vodId: String(item.vodId), verdict, reasons,
        };
        if (!workerSignal.aborted) {
          recordIpadResourceVerdict(diagnostic, ipadIdentityKey(expected));
          options.onDiagnostic?.(diagnostic);
        }
        return;
      }
      let probe: LiveProbeResult | undefined;
      try {
        const outcome = await api.liveProbe([episode],
          AbortSignal.any([workerSignal, AbortSignal.timeout(800)]));
        if (workerSignal.aborted) return;
        probe = outcome.results.find((result) => result.url === episode);
      } catch {
        if (workerSignal.aborted) return;
      }
      if (hasDefinitivePlaybackFailure(probe)) {
        const diagnostic: IpadResourceDiagnostic = { sourceKey: source.key, vodId: String(item.vodId),
          verdict: 'unavailable', reasons: ['playback-probe-definitive-failure'] };
        recordIpadResourceVerdict(diagnostic, ipadIdentityKey(expected));
        options.onDiagnostic?.(diagnostic);
        return;
      }
      const diagnostic: IpadResourceDiagnostic = { sourceKey: source.key, vodId: String(item.vodId),
        verdict: evidence.identity, reasons: evidence.reasons };
      recordIpadResourceVerdict(diagnostic, ipadIdentityKey(expected));
      options.onDiagnostic?.(diagnostic);
      complete({ item, source, episodeCount: detail.episodes.length, episodeIndex, detail,
        segmentVerified: probe?.ok === true && probe.level === 'segment' });
    } catch {
      if (!workerSignal.aborted) options.onDiagnostic?.({ sourceKey: source.key,
        vodId: String(item.vodId), verdict: 'unavailable', reasons: ['detail-failed'] });
    }
  };
  // Start a small bounded number of provider checks in parallel; a 2.5-second
  // timeout on one CMS must not hold up a healthy provider already in the queue.
  const pump = () => {
    while (!settled && !workerSignal.aborted && active < concurrency &&
      inspected < maxDetails && queue.length) {
      const entry = queue.shift()!;
      inspected++;
      active++;
      void verify(entry).finally(() => {
        active--;
        if (!settled) {
          pump();
          if ((finished && queue.length === 0 || inspected >= maxDetails) && active === 0)
            complete(undefined);
        }
      });
    }
    if (!settled && ((finished && !queue.length) || inspected >= maxDetails) && active === 0)
      complete(undefined);
  };
  // Streaming callbacks can schedule a detail worker even when another detail is in flight.
  dispatch.current = pump;
  pump();
  // Streaming search callbacks wake this dispatcher as soon as a result arrives.
  const awaiting = (async () => {
    while (!settled && !workerSignal.aborted) {
      pump();
      if (settled) break;
      await new Promise<void>((resolve) => { notify = resolve; });
    }
    if (!settled) complete(undefined);
  })();
  void awaiting;
  try {
    return await answer;
  } finally {
    stop.abort();
    signal.removeEventListener('abort', wake);
  }
}


import { probeCinemaMediaPoints, type CinemaMultiPointResult } from '@/core/cinema/route/media-probe';
import { rankCinemaDiscoveryRoutes, type CinemaRouteEvidence } from '@/core/cinema/route/ranking';

export interface IpadRankedResource extends VerifiedIpadResource {
  /** Live API probe is reachability/segment response, not decoded playback. */
  liveProbe?: LiveProbeResult;
  /** CORS-gated multi-point network observations; no claimed decoded pixels. */
  multiPoint?: CinemaMultiPointResult;
  /** Strict metadata consistency is required before autonomous failover. */
  strictIdentityConfirmed: boolean;
}
export type IpadSourceScanState = 'verified' | 'no-match' | 'unverified' | 'unavailable' | 'unknown';
export interface IpadRouteSourceScan {
  sourceKey: string;
  state: IpadSourceScanState;
  /** Search attempted even if there were no matching titles. */
  searched: boolean;
  candidates: number;
  inspected: number;
}
export interface IpadRouteDecision {
  primary?: IpadRankedResource;
  standby?: IpadRankedResource;
  ranked: IpadRankedResource[];
  sources: IpadRouteSourceScan[];
  inspected: number;
  /** True only if every enabled source's search returned before the deadline. */
  searchComplete: boolean;
  timedOut: boolean;
}

export interface IpadRouteDiscoveryOptions extends IpadResourceSearch {
  routeEvidence?: CinemaRouteEvidence;
  /** Bounded overall discovery, not an unbounded "all sources must respond" wait. */
  budgetMs?: number;
  /** Notify detail-page preparation as soon as a real segment passes verification. */
  onReady?: (resource: IpadRankedResource) => void;
}
const blankEvidence: CinemaRouteEvidence = {
  sourceHealth: {}, resourceHealth: {}, qualityMap: {},
};

/**
 * Detail-only exhaustive, bounded source discovery. Unlike fastStart, never
 * returns the first playable candidate. Every enabled provider participates in
 * aggregated alias searches; candidates are inspected fairly by provider.
 * Unknown / timed-out sources remain explicit in the report. Preloading is
 * NOT started here: the caller receives one final immutable main/standby choice.
 */
export async function findRankedIpadResources(options: IpadRouteDiscoveryOptions): Promise<IpadRouteDecision> {
  const usable = options.sources.filter(s => validateSourceUrl(s.url));
  const records = new Map<string, {
    searched: boolean; failed: boolean; candidates: number; inspected: number;
  }>(usable.map(s => [s.key, { searched: false, failed: false, candidates: 0, inspected: 0 }]));
  const result: IpadRouteDecision = { ranked: [], sources: [], inspected: 0,
    searchComplete: false, timedOut: false };
  if (options.signal.aborted || !usable.length ||
    !options.expected.titles.some(t => t.trim())) return result;
  const budgetMs = Math.max(1000, Math.min(20000, options.budgetMs ?? 17000));
  const deadline = new AbortController();
  const timeout = setTimeout(() => deadline.abort(), budgetMs);
  const signal = AbortSignal.any([options.signal, deadline.signal]);
  // Reserve time for identity/detail/segment verification even when a search
  // provider stalls. A partial search remains explicit in source coverage.
  const searchStop = new AbortController();
  const searchSignal = AbortSignal.any([signal, searchStop.signal]);
  const searchTimer = setTimeout(() => searchStop.abort(), Math.min(7500, budgetMs * 0.45));
  const terms = getMovieSearchTerms(options.expected.titles[0] || '',
    options.expected.titles.slice(1));
  const bySource = new Map(usable.map(s => [s.key, s]));
  const seen = new Map<string, { item: SearchResultItem; source: SourceConfig }>();
  const rejected = getRejectedIpadResourceKeys(ipadIdentityKey(options.expected));
  const allDiagnostics: IpadResourceDiagnostic[] = [];
  const diagnose = (record: IpadResourceDiagnostic) => {
    allDiagnostics.push(record);
    recordIpadResourceVerdict(record, ipadIdentityKey(options.expected));
    options.onDiagnostic?.(record);
  };
  const matches: IpadRankedResource[] = [];
  const earlyTasks = new Map<string, Promise<void>>();
  const earlyCounts = new Map<string, number>();
  let earlyActive = 0;
  let earlyDispatchOpen = true;
  const earlyCap = Math.min(12, Math.max(1, options.maxDetails ?? 12));
  const verify = async ({ item, source }: { item: SearchResultItem; source: SourceConfig }) => {
    const record = records.get(source.key)!;
    record.inspected++;
    result.inspected++;
    const sourceUrl = item.sourceUrl || source.url;
    if (!validateSourceUrl(sourceUrl)) return;
    try {
      const detail = await api.detail(String(item.vodId), { ...source, url: sourceUrl },
        AbortSignal.any([signal, AbortSignal.timeout(3200)]));
      if (signal.aborted) return;
      const assessment = decideEvidence([{ kind: 'catalogue', expected: options.expected,
        candidate: { title: detail.videoInfo?.title || '',
          originalTitle: detail.videoInfo?.originalTitle,
          years: [detail.videoInfo?.year, item.year],
          typeNames: [detail.videoInfo?.typeName, item.typeName] } }]);
      const episodeIndex = resolveIpadCrossSourceEpisodeIndex(
        detail.episodes ?? [], detail.episodeItems,
        Math.max(0, (options.requiredEpisodeCount ?? 1) - 1),
        options.requiredEpisodeLabel);
      const episode = resolveIpadEpisodeUrl(detail.episodes ?? [], episodeIndex);
      const strict = assessment.playableByIdentityPolicy && assessment.reasons.length === 0;
      const allowed = assessment.playableByIdentityPolicy &&
        (options.strictIdentity !== true || strict);
      if (!allowed || !episode || !validateSourceUrl(episode)) {
        diagnose({ sourceKey: source.key, vodId: String(item.vodId),
          verdict: episode ? 'rejected' : 'unavailable',
          reasons: episode ? assessment.reasons : ['missing-or-invalid-episode-url'] });
        return;
      }
      // Existing protected SSRF-safe API is authoritative for reachability.
      // Optional browser CORS sampling is independent and may remain unknown.
      let live: LiveProbeResult | undefined;
      try {
        const response = await api.liveProbe([episode],
          AbortSignal.any([signal, AbortSignal.timeout(2600)]));
        live = response.results.find(v => v.url === episode);
      } catch { /* Server/network timeout is inconclusive. */ }
      if (signal.aborted) return;
      if (hasDefinitivePlaybackFailure(live)) {
        diagnose({ sourceKey: source.key, vodId: String(item.vodId),
          verdict: 'unavailable', reasons: ['playback-probe-definitive-failure'] });
        return;
      }
      const ready: IpadRankedResource = { item, source, detail,
        episodeCount: detail.episodes.length, episodeIndex,
        segmentVerified: live?.ok === true && live.level === 'segment',
        strictIdentityConfirmed: strict, liveProbe: live };
      if (ready.segmentVerified && strict) options.onReady?.(ready);
      const multiPoint = await probeCinemaMediaPoints({
        url: episode, signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]),
        maxSamples: 3,
      });
      if (signal.aborted) return;
      const match: IpadRankedResource = { item, source, detail,
        episodeCount: detail.episodes.length, episodeIndex,
        segmentVerified: live?.ok === true && live.level === 'segment',
        strictIdentityConfirmed: strict, liveProbe: live, multiPoint };
      matches.push(match);
      diagnose({ sourceKey: source.key, vodId: String(item.vodId),
        verdict: assessment.identity, reasons: assessment.reasons });
    } catch {
      if (!signal.aborted) diagnose({ sourceKey: source.key,
        vodId: String(item.vodId), verdict: 'unavailable',
        reasons: ['detail-or-probe-failed'] });
    }
  };
  const dispatchEarly = () => {
    if (!earlyDispatchOpen || !options.onReady || signal.aborted) return;
    const entries = [...seen.values()].filter(entry =>
      options.expected.titles.some(title => title.trim() && matchesMovieTitle(title, entry.item.name)));
    for (const entry of entries) {
      if (earlyActive >= 3 || earlyTasks.size >= earlyCap) break;
      const key = ipadResourceKey(entry.source.key, String(entry.item.vodId));
      if (earlyTasks.has(key) || (earlyCounts.get(entry.source.key) ?? 0) >= 2) continue;
      earlyCounts.set(entry.source.key, (earlyCounts.get(entry.source.key) ?? 0) + 1);
      earlyActive++;
      earlyTasks.set(key, verify(entry).finally(() => { earlyActive--; dispatchEarly(); }));
    }
  };
  const ingest = (items: SearchResultItem[]) => {
    for (const item of items) {
      const source = bySource.get(item.sourceKey);
      if (!source || !item.vodId) continue;
      const key = ipadResourceKey(source.key, String(item.vodId));
      if (seen.has(key) || rejected.has(key) || options.excluded?.has(key)) continue;
      seen.set(key, { item, source });
    }
    dispatchEarly();
  };
  let nextTerm = 0;
  let finishedTerms = 0;
  const search = async () => {
    while (!searchSignal.aborted && nextTerm < terms.length) {
      const term = terms[nextTerm++];
      try {
        const response = await api.search(term, usable, options.yellowFilter, {
          signal: searchSignal,
          onSource: outcome => {
            if (searchSignal.aborted) return;
            const record = records.get(outcome.sourceKey);
            if (record) { record.searched = true; record.failed = !outcome.ok; }
            if (outcome.ok) ingest(outcome.list);
          },
        });
        if (searchSignal.aborted) break;
        ingest(response.list);
        for (const item of response.list) {
          const record = records.get(item.sourceKey);
          if (record) record.searched = true;
        }
        for (const failure of response.failures ?? []) {
          const record = records.get(failure.sourceKey);
          if (record) { record.searched = true; record.failed = true; }
        }
        finishedTerms++;
      } catch {
        if (searchSignal.aborted) break;
        // Aggregated error does not prove that any individual provider is dead.
        finishedTerms++;
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(3, terms.length) }, search));
    clearTimeout(searchTimer);
    earlyDispatchOpen = false;
    if (signal.aborted) {
      result.timedOut = deadline.signal.aborted && !options.signal.aborted;
      result.sources = usable.map(s => ({ sourceKey: s.key, state: 'unknown',
        searched: Boolean(records.get(s.key)?.searched), candidates: 0, inspected: 0 }));
      return result;
    }
    result.searchComplete = !searchStop.signal.aborted && finishedTerms === terms.length &&
      [...records.values()].every(r => r.searched);
    const rankedHints = Array.from(seen.values());
    const ordered = options.rank ? options.rank(rankedHints.map(x => x.item)) :
      rankedHints.map(x => x.item);
    const priority = new Map(ordered.map((item, index) =>
      [ipadResourceKey(item.sourceKey, String(item.vodId)), index]));
    const exact = (item: SearchResultItem) => options.expected.titles.some(
      title => title.trim() && matchesMovieTitle(title, item.name));
    const queues = new Map<string, Array<{ item: SearchResultItem; source: SourceConfig }>>();
    for (const source of usable) queues.set(source.key, []);
    for (const entry of rankedHints) queues.get(entry.source.key)?.push(entry);
    for (const queue of queues.values()) {
      queue.sort((a, b) => Number(exact(b.item)) - Number(exact(a.item)) ||
        (priority.get(ipadResourceKey(a.item.sourceKey, String(a.item.vodId))) ?? 9999) -
        (priority.get(ipadResourceKey(b.item.sourceKey, String(b.item.vodId))) ?? 9999));
      // Limit repeated aliases from a single CMS while covering each provider.
      queue.splice(3);
    }
    for (const source of usable) records.get(source.key)!.candidates = queues.get(source.key)!.length;
    const scheduled: Array<{ item: SearchResultItem; source: SourceConfig }> = [];
    for (let pass = 0; pass < 3; pass++) for (const source of usable) {
      const entry = queues.get(source.key)?.[pass];
      if (entry) scheduled.push(entry);
    }
    const cap = Math.min(96, Math.max(1, options.maxDetails ?? Math.max(12, usable.length * 3)));
    const selected = scheduled.slice(0, cap);
    let next = 0;
    const worker = async () => {
      while (!signal.aborted && next < selected.length) {
        const entry = selected[next++];
        const key = ipadResourceKey(entry.source.key, String(entry.item.vodId));
        const pending = earlyTasks.get(key);
        if (pending) await pending;
        else await verify(entry);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, selected.length) }, worker));
    await Promise.all(earlyTasks.values());
    const ranked = rankCinemaDiscoveryRoutes(matches.map(m => ({
      ...m, sourceKey: m.source.key, vodId: String(m.item.vodId),
    })), options.routeEvidence ?? blankEvidence).map(x => x.candidate);
    const primary = ranked[0];
    const hostname = (item: IpadRankedResource) => {
      try {
        return new URL(resolveIpadEpisodeUrl(item.detail?.episodes ?? [],
          item.episodeIndex)).hostname;
      } catch { return ''; }
    };
    const standbyCandidates = ranked.filter(r => primary && r.source.key !== primary.source.key &&
      r.strictIdentityConfirmed);
    const standby = standbyCandidates.find(r => primary && hostname(r) !== hostname(primary)) ??
      standbyCandidates[0];
    result.primary = primary;
    result.standby = standby;
    result.ranked = ranked;
    result.timedOut = deadline.signal.aborted && !options.signal.aborted;
    result.sources = usable.map(s => {
      const r = records.get(s.key)!;
      const verified = ranked.some(m => m.source.key === s.key);
      const hasCandidate = r.candidates > 0;
      const state: IpadSourceScanState = verified ? 'verified' :
        !r.searched || (result.timedOut && r.inspected < r.candidates) ? 'unknown' :
        hasCandidate ? 'unverified' : r.failed ? 'unavailable' : 'no-match';
      return { sourceKey: s.key, state, searched: r.searched,
        candidates: r.candidates, inspected: r.inspected };
    });
    return result;
  } finally {
    searchStop.abort();
    clearTimeout(searchTimer);
    clearTimeout(timeout);
  }
}
