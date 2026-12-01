import { parseM3u8Playlist, type ParsedPlaylist } from './m3u8-parse';
import { resolveCinemaStreamingPolicy } from '@/core/playback/streaming-policy';
import { getCinemaStreamingScheduler } from '@/core/playback/streaming-scheduler';
import { isSafeStartupFetchUrl } from '@/core/playback/startup-channel-manager';
import {
  buildSegmentCacheKey,
  hasCachedSegment,
  loadCacheSettings,
  putCachedSegmentResilient,
  enforceQuota,
  ensurePersistentStorage,
  type CacheSettings,
} from './video-cache';

/**
 * 前向片段预取器。
 *
 * 设计要点（这是「视频暂停也继续缓存」的全部秘密）：
 *   预取循环体内**不读取任何播放状态**——不判断 paused、不判断 document.hidden、
 *   不听播放器事件。循环体只有 fetch 与 cache 写入，因此视频暂停、页面切到
 *   后台标签页时，队列仍会继续推进。
 *
 *   `setThrottled()` 是「临时让出带宽」（播放卡顿时由调用方触发），与
 *   「暂停视频就停缓存」是两件事，不要混用。
 *
 * 窗口语义：
 *   - horizonSeconds > 0：从当前播放位置向前铺 horizonSeconds 秒，另回看 30s；
 *   - horizonSeconds = 0：无限模式，铺满到片尾（配额交给字节上限 + LRU）。
 */

export type PrefetchState = 'idle' | 'parsing' | 'running' | 'done' | 'error' | 'disabled';

export interface PrefetchStats {
  state: PrefetchState;
  cached: number;
  total: number;
  bytes: number;
  message?: string;
}

export interface PrefetchOptions {
  /** 当前集 m3u8 地址（与播放器 loadSource 一致，直接直连或代理改写形式均可） */
  m3u8Url: string;
  currentTime: number;
  /** 剧集标识 `${source}:${vodId}:${episodeIndex}`（LRU 按集淘汰的分组键） */
  episodeKey: string;
  /** 覆盖 CacheSettings.horizonSeconds；0 = 无限铺满（暂停黄金窗口使用） */
  horizonSeconds?: number;
  lookBehindSeconds?: number;
  concurrency?: number;
  onProgress?: (stats: PrefetchStats) => void;
}

interface RunDescriptor {
  m3u8Url: string;
  episodeKey: string;
  horizonSeconds: number;
}

/** 前向余量：正在跑的窗口距播放位置还有 60s 以上时，ensure 不重建 */
const FORWARD_MARGIN_SECONDS = 60;
/** parsing 期间视为「锚点未变」的容差：恢复进度等场景下 seek 目标与读到的播放头会差一点 */
const ANCHOR_EPSILON_SECONDS = 1;
const LOOK_BEHIND_SECONDS_DEFAULT = 30;
/** 时长缺失时的兜底窗口（分片数） */
const FALLBACK_MAX_SEGMENTS = 200;
const PROGRESS_EMIT_INTERVAL_MS = 250;
const EVICT_INTERVAL_MS = 15_000;
const PARTIAL_RECHECK_INTERVAL_MS = 10_000;

/** 纯函数：按累计时长定位时间点对应的分片下标（第一个「累计结束 ≥ t」的分片） */
export function indexAtTime(durations: number[], time: number): number {
  let acc = 0;
  for (let i = 0; i < durations.length; i++) {
    acc += durations[i];
    if (acc >= time) return i;
  }
  return Math.max(0, durations.length - 1);
}

/**
 * 纯函数：计算预取窗口 [fromIdx, toIdx)（左闭右开）。
 * horizonSeconds = 0 表示无限（铺到片尾）；时长全缺失时按 FALLBACK_MAX_SEGMENTS 兜底。
 */
export function computeWindow(
  durations: number[],
  currentTime: number,
  horizonSeconds: number,
  lookBehindSeconds = LOOK_BEHIND_SECONDS_DEFAULT
): { fromIdx: number; toIdx: number } {
  const total = durations.reduce((s, d) => s + d, 0);
  const cur = Math.max(0, Math.min(currentTime, total));
  const fromIdx = indexAtTime(durations, Math.max(0, cur - lookBehindSeconds));
  // 时长数据不可信（全 0，累计时长恒为 0）时按数量兜底，避免无限窗口
  if (total === 0) {
    return { fromIdx, toIdx: Math.min(durations.length, fromIdx + FALLBACK_MAX_SEGMENTS) };
  }
  if (horizonSeconds <= 0) return { fromIdx, toIdx: durations.length };
  const toTime = Math.min(total, cur + horizonSeconds);
  const toIdx = Math.min(durations.length, indexAtTime(durations, toTime) + 1);
  return { fromIdx, toIdx };
}


/** Closest-next media first, then later segments, then already-passed segments.
 * A look-behind window is for seeking recovery, not a reason to delay playback.
 * Never cross the bounded computeWindow range or enqueue the same URI twice.
 */
export function buildPlaybackFirstPrefetchQueue(
  segments: readonly { url: string; duration: number }[],
  currentTime: number,
  fromIdx: number,
  toIdx: number
): Array<{ url: string; index: number }> {
  if (segments.length === 0) return [];
  const from = Math.max(0, Math.min(segments.length, fromIdx));
  const to = Math.max(from, Math.min(segments.length, toIdx));
  if (to === from) return [];
  let anchor = from;
  let elapsed = 0;
  const target = Math.max(0, currentTime);
  const knownDuration = segments.some(segment => segment.duration > 0);
  if (knownDuration) {
    anchor = to - 1;
    for (let i = 0; i < to; i++) {
      elapsed += Math.max(0, segments[i].duration);
      if (elapsed > target) { anchor = Math.max(from, i); break; }
    }
  }
  const seen = new Set<string>();
  const queue: Array<{ url: string; index: number }> = [];
  const add = (i: number) => {
    const item = segments[i];
    if (!item?.url) return;
    const key = buildSegmentCacheKey(item.url);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push({ url: item.url, index: i + 1 });
  };
  for (let i = anchor; i < to; i++) add(i);
  for (let i = anchor - 1; i >= from; i--) add(i);
  return queue;
}

export function shouldPrefetch(): boolean {
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!conn) return true;
  if (conn.saveData) return false;
  if (conn.effectiveType && /^(slow-)?2g$/.test(conn.effectiveType)) return false;
  return true;
}

export class VideoPrefetcher {
  private generation = 0;
  private abort = new AbortController();
  private throttled = false;
  private readonly resumeWaiters = new Set<() => void>();
  private stats: PrefetchStats = { state: 'idle', cached: 0, total: 0, bytes: 0 };
  private onProgress?: (stats: PrefetchStats) => void;
  private lastEmit = 0;
  private lastCompletedAt = 0;

  /** 幂等入口：窗口已覆盖请求时不重建，否则中止当前运行并重开 */
  ensure(options: PrefetchOptions): void {
    const settings = loadCacheSettings();
    if (!settings.enabled || !shouldPrefetch()) {
      // Disabling the feature must cancel an already-running download, not just
      // change the status label while its workers continue in the background.
      this.generation += 1;
      this.abort.abort();
      this.descriptor = undefined;
      this.onProgress = options.onProgress;
      this.setState({ state: 'disabled', cached: 0, total: 0, bytes: 0 });
      return;
    }
    const horizon = options.horizonSeconds ?? settings.horizonSeconds;
    const descriptor: RunDescriptor = { m3u8Url: options.m3u8Url, episodeKey: options.episodeKey, horizonSeconds: horizon };

    // 幂等判断：先确认是同一个运行（同集、同清单、同窗口长度），再看窗口罩不罩得住新锚点。
    // - parsing：窗口还没算出来，无从判断覆盖——只在锚点基本没变时复用，省掉「刚起跑
    //   就被第二次 ensure abort」那次白扔的拉取与解析；锚点变了必须重建，否则会一直
    //   把窗口算在旧位置上，直到队列耗尽才有机会纠正；
    // - running：窗口已知，按**本次传入**的播放头判断前向余量。这里不能用
    //   this.currentTime——它只在 run() 里赋过一次值，播放头跑出去后仍按建窗时的
    //   位置判定，会一路误判「还够用」而不再重建。
    const sameRun =
      !!this.descriptor &&
      this.descriptor.m3u8Url === descriptor.m3u8Url &&
      this.descriptor.episodeKey === descriptor.episodeKey &&
      this.descriptor.horizonSeconds === descriptor.horizonSeconds;
    if (sameRun) {
      // A completed prefetch window should not refetch the same manifest and
      // media fragments on every repeated ensure(). Partial runs may retry
      // after a bounded cooldown; seeking outside the window always restarts.
      if (this.stats.state === 'done' &&
          options.currentTime >= this.windowFromTime && options.currentTime < this.windowToTime &&
          (this.stats.cached === this.stats.total ||
           Date.now() - this.lastCompletedAt < PARTIAL_RECHECK_INTERVAL_MS)) return;
      if (
        this.stats.state === 'parsing' &&
        Math.abs(options.currentTime - this.currentTime) < ANCHOR_EPSILON_SECONDS
      ) {
        return;
      }
      if (
        this.stats.state === 'running' &&
        options.currentTime + FORWARD_MARGIN_SECONDS < this.windowToTime &&
        options.currentTime >= this.windowFromTime
      ) {
        return;
      }
    }

    void this.run(options, settings, descriptor);
  }

  stop(): void {
    this.generation += 1;
    this.abort.abort();
    // A former playback stall must not leave a later episode's worker suspended.
    this.throttled = false;
    this.descriptor = undefined;
    this.setState({ state: 'idle', cached: 0, total: 0, bytes: 0 });
  }

  /** 播放卡顿（video:waiting）时临时让出带宽；playing / 暂停黄金窗口时解除 */
  setThrottled(value: boolean): void {
    this.throttled = value;
    // A real playback recovery releases speculative work on the same turn.
    // No repeating 500 ms timer per worker and no lingering polling after seek.
    if (!value) for (const wake of [...this.resumeWaiters]) wake();
  }

  getStats(): PrefetchStats {
    return this.stats;
  }

  // —— 内部运行时状态 ——
  private descriptor?: RunDescriptor;
  private currentTime = 0;
  private windowFromTime = 0;
  private windowToTime = 0;

  private setState(next: PrefetchStats): void {
    this.stats = next;
    const now = Date.now();
    if (now - this.lastEmit >= PROGRESS_EMIT_INTERVAL_MS || next.state !== 'running') {
      this.lastEmit = now;
      this.onProgress?.(next);
    }
  }

  private waitForResume(generation: number, signal: AbortSignal): Promise<void> {
    if (!this.throttled || generation !== this.generation || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = () => {
        signal.removeEventListener('abort', finish);
        this.resumeWaiters.delete(finish);
        resolve();
      };
      this.resumeWaiters.add(finish);
      signal.addEventListener('abort', finish, { once: true });
      if (!this.throttled || generation !== this.generation || signal.aborted) finish();
    });
  }

  private async run(options: PrefetchOptions, settings: CacheSettings, descriptor: RunDescriptor): Promise<void> {
    const generation = ++this.generation;
    this.abort.abort();
    this.abort = new AbortController();
    const runAbort = this.abort;
    this.onProgress = options.onProgress;
    this.descriptor = descriptor;
    this.currentTime = options.currentTime;
    this.setState({ state: 'parsing', cached: 0, total: 0, bytes: 0 });

    void ensurePersistentStorage();

    let parsed: ParsedPlaylist;
    try {
      parsed = await parseM3u8Playlist(options.m3u8Url, 0, undefined, { signal: runAbort.signal });
    } catch (err) {
      if (generation !== this.generation) return;
      this.setState({
        state: 'error',
        cached: 0,
        total: 0,
        bytes: 0,
        message: err instanceof Error ? err.message : 'm3u8 解析失败',
      });
      return;
    }
    if (generation !== this.generation) return;
    if (parsed.byterange) {
      this.setState({ state: 'error', cached: 0, total: 0, bytes: 0, message: '该集使用 BYTERANGE 分片，不支持本地缓存' });
      return;
    }

    const durations = parsed.segments.map((s) => s.duration);
    const horizon = descriptor.horizonSeconds;
    const { fromIdx, toIdx } = computeWindow(durations, options.currentTime, horizon, options.lookBehindSeconds);
    this.windowFromTime = durations.slice(0, fromIdx).reduce((s, d) => s + d, 0);
    this.windowToTime = durations.slice(0, toIdx).reduce((s, d) => s + d, 0);
    this.currentTime = options.currentTime;

    const taskQueue = buildPlaybackFirstPrefetchQueue(
      parsed.segments, options.currentTime, fromIdx, toIdx
    );

    this.setState({ state: 'running', cached: 0, total: taskQueue.length, bytes: 0 });
    let cursor = 0;
    // At most two retries for a segment preempted by real playback.
    const preemptedRetries = new Map<string, number>();
    let cached = 0;
    let bytes = 0;
    let lastEvict = Date.now();
    // iPad: only one speculative fragment at a time. The active HLS
    // renderer must own the network; classic playback retains old limits.
    const isIpad = typeof window !== 'undefined' &&
      window.location.pathname.startsWith('/ipad-edition/watch');
    const policy = isIpad ? resolveCinemaStreamingPolicy(
      typeof navigator === 'undefined' ? undefined :
      (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string; downlink?: number; rtt?: number } }).connection
    ) : null;
    const concurrency = isIpad ? 1 : Math.min(options.concurrency ?? 3, 4);

    const worker = async (): Promise<void> => {
      while (cursor < taskQueue.length) {
        if (generation !== this.generation) return;
        await this.waitForResume(generation, runAbort.signal);
        if (generation !== this.generation || runAbort.signal.aborted) return;
        const task = taskQueue[cursor++];
        if (!task) return;
        const key = buildSegmentCacheKey(task.url);
        if (isIpad && (!isSafeStartupFetchUrl(task.url) || !policy?.prefetchSegments)) continue;
        // The cache is shared by prefetch and playback. Never issue another
        // speculative network request for a byte-identical exact-URL hit.
        if (await hasCachedSegment(key)) {
          if (generation !== this.generation || runAbort.signal.aborted) return;
          cached++;
          this.setState({ state: 'running', cached, total: taskQueue.length, bytes });
          continue;
        }
        if (generation !== this.generation || runAbort.signal.aborted) return;
        const ticket = isIpad ? getCinemaStreamingScheduler().acquire('prefetch') : null;
        // A playing video always wins. Missing spare capacity means skip,
        // never wait in front of the primary HLS segment.
        if (isIpad && !ticket) {
          // The player has priority, but discarding every task while a short
          // foreground fragment is in flight defeats speculative caching.
          // Wait only for spare capacity, with an abortable finite bound.
          const available = await getCinemaStreamingScheduler().waitForPrefetchSlot(runAbort.signal);
          if (generation !== this.generation || runAbort.signal.aborted) return;
          if (available) cursor--; // One iPad worker owns this cursor.
          continue;
        }
        const started = performance.now();
        try {
          const signal = ticket
            ? AbortSignal.any([runAbort.signal, ticket.signal])
            : runAbort.signal;
          const res = await fetch(task.url, { signal, headers: { Accept: '*/*' } });
          if (!res.ok) continue;
          if (isIpad && policy) {
            // No full-episode eager buffering: individual speculative reads
            // are bounded even when Content-Length is omitted.
            const contentLength = Number(res.headers.get('content-length') || 0);
            if (contentLength > policy.maxSegmentBytes) {
              await res.body?.cancel().catch(() => undefined);
              continue;
            }
          }
          // A missing or dishonest Content-Length cannot force an unbounded
          // arrayBuffer allocation. Read incrementally and abort past budget.
          let buffer: ArrayBuffer;
          if (isIpad && policy) {
            if (!res.body) continue;
            const reader = res.body.getReader();
            const pieces: Uint8Array[] = [];
            let size = 0;
            let overBudget = false;
            try {
              for (;;) {
                const part = await reader.read();
                if (part.done) break;
                size += part.value.byteLength;
                if (size > policy.maxSegmentBytes) {
                  overBudget = true;
                  await reader.cancel();
                  break;
                }
                pieces.push(part.value);
              }
            } finally {
              reader.releaseLock();
            }
            if (overBudget || !size) continue;
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const piece of pieces) {
              bytes.set(piece, offset);
              offset += piece.byteLength;
            }
            buffer = bytes.buffer;
          } else {
            buffer = await res.arrayBuffer();
          }
          if (generation !== this.generation) return;
          if (generation !== this.generation || (ticket && !ticket.current())) continue;
          const costMs = performance.now() - started;
          const result = await putCachedSegmentResilient(key, buffer, {
            episodeKey: options.episodeKey,
            index: task.index,
            costMs,
            settings,
          });
          // Cache writes cannot be aborted once started. A previous run must
          // never publish statistics or cancel a replacement run on completion.
          if (generation !== this.generation || runAbort.signal.aborted) return;
          if (result === 'ok') {
            cached += 1;
            bytes += buffer.byteLength;
            this.setState({ state: 'running', cached, total: taskQueue.length, bytes });
          } else if (result === 'quota') {
            this.setState({ state: 'done', cached, total: taskQueue.length, bytes, message: '存储空间已满，已停止预取' });
            this.generation += 1; // 终止其他 worker
            return;
          }
        } catch {
          // Playback preemption is not a failed source and can be retried
          // at most twice when a spare slot becomes available.
          if (generation !== this.generation) return;
          if (isIpad && ticket?.signal.aborted && !runAbort.signal.aborted) {
            const attempts = preemptedRetries.get(key) ?? 0;
            if (attempts < 2) {
              preemptedRetries.set(key, attempts + 1);
              cursor--;
            }
          }
        } finally {
          ticket?.release();
        }
        // 周期性触发 LRU 淘汰（写放大与配额的双保险）
        if (Date.now() - lastEvict > EVICT_INTERVAL_MS) {
          lastEvict = Date.now();
          void enforceQuota(settings);
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, worker));
    if (generation !== this.generation) return;
    // Small/fast windows can finish before the 15s periodic eviction fires.
    // Enforce both per-episode and global LRU limits even for those short runs.
    await enforceQuota(settings);
    if (generation !== this.generation) return;
    this.lastCompletedAt = Date.now();
    this.setState({
      state: 'done',
      cached,
      total: taskQueue.length,
      bytes,
      message: cached < taskQueue.length ? '部分分片未缓存（源不可达或存储受限）' : undefined,
    });
  }
}

/** 全站单例：当前集的预取器 */
let currentPrefetcher: VideoPrefetcher | undefined;
export function getVideoPrefetcher(): VideoPrefetcher {
  currentPrefetcher ??= new VideoPrefetcher();
  return currentPrefetcher;
}

/** 独立单例：下一集预热（避免打断当前集的预取队列） */
let nextEpisodePrefetcher: VideoPrefetcher | undefined;
export function getNextEpisodePrefetcher(): VideoPrefetcher {
  nextEpisodePrefetcher ??= new VideoPrefetcher();
  return nextEpisodePrefetcher;
}
