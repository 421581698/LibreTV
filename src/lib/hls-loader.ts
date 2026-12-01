import type HlsType from 'hls.js';
import { stripAdGroups } from './m3u8';
import { buildSegmentCacheKey, readCachedSegment, touchMeta } from './video-cache';
import { takeStartupSegment, awaitStartupSegment } from '@/core/playback/startup-segment-cache';
import { getCinemaStreamingScheduler, type CinemaStreamTicket } from '@/core/playback/streaming-scheduler';
import { recordCinemaCacheProbe } from '@/core/playback/cache-telemetry';

/**
 * hls.js loader 工厂：在同一个 loader 里组合「广告过滤」与「片段缓存命中」。
 *
 * - manifest / level：走基类网络加载；blockAd 开启时在 onSuccess 里剔除
 *   片头插入的广告段（整段移除，保留 DISCONTINUITY 时间轴标记）；
 * - fragment：cache-first——本地缓存命中直接合成响应（不回源），未命中走基类。
 *   BYTERANGE 分片（原文件切片）不缓存、直接回源。
 *
 * 关键细节：缓存命中时用预取阶段记录的**真实耗时**（costMs）合成 hls.js 的
 * loader stats——如果让加载时长为 0，ABR 会把它当成无限带宽，错误地拉高码率。
 *
 * hls.js 对每次请求都会 new 一个 loader 实例，因此实例上的 destroyed 标记
 * 生命周期安全（abort/destroy 后不再回调，防孤儿 onSuccess）。
 */
interface LoaderOptions {
  blockAd?: boolean;
  /** 缓存命中探针（设置面板展示命中率用），可缺省 */
  onProbe?: (hit: boolean) => void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type HlsLoaderCtor = new (config: any) => any;

export function createHlsLoader(
  HlsCtor: typeof HlsType,
  options: LoaderOptions = {}
): HlsLoaderCtor {
  const { blockAd = false, onProbe } = options;

  return class CacheFirstHlsLoader extends (HlsCtor.DefaultConfig.loader as HlsLoaderCtor) {
    private destroyed = false;
    private requestGeneration = 0;
    private streamTicket: CinemaStreamTicket | null = null;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    constructor(config: any) {
      super(config);
      const load = this.load.bind(this);

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      this.load = (context: any, config: any, callbacks: any) => {
        const generation = ++this.requestGeneration;
        const ipad = typeof window !== 'undefined' &&
          window.location.pathname.startsWith('/ipad-edition/watch');
        this.streamTicket?.release();
        const ticket = ipad ? getCinemaStreamingScheduler().acquire('playback') : null;
        this.streamTicket = ticket;
        const releaseTicket = () => {
          if (ticket && this.streamTicket === ticket) {
            ticket.release();
            this.streamTicket = null;
          }
        };
        // Media data and callbacks from the previous seek must not enter the
        // new playback generation, even when a cache read resolves late.
        const current = () => !this.destroyed && generation === this.requestGeneration;
        if (ipad) {
          for (const key of ['onSuccess', 'onError', 'onTimeout', 'onAbort'] as const) {
            const handler = callbacks[key];
            if (typeof handler === 'function') {
              callbacks[key] = (...args: unknown[]) => {
                releaseTicket();
                if (current()) handler(...args);
              };
            }
          }
        }
        const isPlaylist = context.type === 'manifest' || context.type === 'level';

        // —— 播放列表：网络加载 + 可选广告过滤 ——
        if (isPlaylist) {
           
          if (blockAd) {
             
            const onSuccess = callbacks.onSuccess;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            callbacks.onSuccess = function (response: any, stats: any, ctx: any, networkDetails: any) {
              if (response.data && typeof response.data === 'string') {
                response.data = stripAdGroups(response.data);
              }
              onSuccess(response, stats, ctx, networkDetails);
            };
          }
          load(context, config, callbacks);
          return;
        }

        // —— BYTERANGE 分片：整文件切片，无法独立缓存，直接回源 ——
        if (context.rangeStart !== undefined && context.rangeStart !== null ||
            context.rangeEnd !== undefined && context.rangeEnd !== null) {
          load(context, config, callbacks);
          return;
        }

        // —— 片段：cache-first ——
        const key = buildSegmentCacheKey(context.url);
        const deliver = (hit: { data: ArrayBuffer; costMs: number }, kind: 'startup' | 'persistent') => {
          if (!current()) return;
          onProbe?.(true);
          if (ipad) recordCinemaCacheProbe(kind);
          const now = performance.now();
          Object.assign(this.stats, {
            loading: { start: now - hit.costMs, first: now - hit.costMs + 1, end: now },
            total: hit.data.byteLength,
            loaded: hit.data.byteLength,
          });
          callbacks.onSuccess({ url: context.url, data: hit.data }, this.stats, context, undefined);
        };
        // Only the explicit iPad watch route may consume prebuffered startup
        // fragments. Other routes retain their existing persistent cache path.
        const startup = ipad ? takeStartupSegment(key) : null;
        if (startup) { deliver(startup, 'startup'); return; }
        const pending = ipad ? awaitStartupSegment(key, 60) : Promise.resolve(null);
        pending.then(async (warm) => {
          if (!current()) return;
          if (warm) { deliver(warm, 'startup'); return; }
          // A slow IndexedDB read must not block the real video segment fetch.
          const lookup = readCachedSegment(key).catch(() => null);
          let timer: ReturnType<typeof setTimeout> | undefined;
          const hit = ipad
            ? await Promise.race([lookup, new Promise<null>(resolve => {
                timer = setTimeout(() => resolve(null), 65);
              })])
            : await lookup;
          if (timer !== undefined) clearTimeout(timer);
          if (!current()) return;
          if (hit) {
            void touchMeta(key);
            deliver(hit, 'persistent');
            return;
          }
          onProbe?.(false);
          if (ipad) recordCinemaCacheProbe('miss');
           
          const onSuccess = callbacks.onSuccess;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          callbacks.onSuccess = (response: any, stats: any, ctx: any, networkDetails: any) => {
            if (!this.destroyed) onSuccess(response, stats, ctx, networkDetails);
          };
          load(context, config, callbacks);
        }).catch(() => {
          if (!current()) return;
          load(context, config, callbacks);
        });
      };
    }

    abort(): void {
      this.destroyed = true;
      this.requestGeneration += 1;
      this.streamTicket?.release();
      this.streamTicket = null;
      super.abort();
    }

    destroy(): void {
      this.destroyed = true;
      this.requestGeneration += 1;
      this.streamTicket?.release();
      this.streamTicket = null;
      super.destroy?.();
    }
  };
}
