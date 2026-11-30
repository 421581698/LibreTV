import { seekWatchPlayback } from '@/lib/watch-playback-state';
import { CinemaCommandScheduler } from './command-scheduler';
import {
  transitionCinemaPlayback,
  type CinemaPlaybackEvent,
  type CinemaPlaybackStatus,
} from './playback-state';

export interface CinemaPlaybackSnapshot {
  readonly sessionKey: string;
  readonly revision: number;
  readonly status: CinemaPlaybackStatus;
  readonly currentTime: number;
  readonly duration: number;
  readonly playbackRate: number;
  readonly bufferedAhead: number;
  readonly isPlaying: boolean;
  readonly error: string | null;
}

type Listener = (snapshot: CinemaPlaybackSnapshot) => void;

const MEDIA_EVENTS = [
  'loadstart', 'loadedmetadata', 'canplay', 'play', 'playing',
  'pause', 'waiting', 'stalled', 'seeking', 'seeked',
  'timeupdate', 'ratechange', 'ended', 'error', 'emptied',
] as const;

const safeNumber = (value: number, fallback = 0): number =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

/**
 * Owns the iPad Edition's user playback commands, not the underlying ArtPlayer
 * or hls.js lifecycle. Native HTMLMediaElement events are the source of truth.
 *
 * No automatic provider switch, quality downgrade, network request, or
 * platform-specific fullscreen/casting side effect is authorized here.
 */
export class CinemaPlaybackController {
  private sessionKey: string;
  private video: HTMLVideoElement | null = null;
  private status: CinemaPlaybackStatus = 'initializing';
  private revision = 0;
  private scheduler = new CinemaCommandScheduler();
  private pendingPlay = false;
  private error: string | null = null;
  private listeners = new Set<Listener>();
  private detachMediaEvents: (() => void) | null = null;

  constructor(sessionKey: string) {
    this.sessionKey = sessionKey;
    this.change('resolve');
  }

  get hasMedia(): boolean { return this.video !== null && this.status !== 'destroyed'; }

  getSnapshot(): CinemaPlaybackSnapshot {
    const video = this.video;
    let bufferedAhead = 0;
    if (video) {
      try {
        const ranges = video.buffered;
        const position = safeNumber(video.currentTime);
        for (let i = 0; i < ranges.length; i++) {
          if (ranges.start(i) <= position && ranges.end(i) >= position) {
            bufferedAhead = Math.max(bufferedAhead, ranges.end(i) - position);
          }
        }
      } catch { /* Native ranges can be invalidated by a source replacement. */ }
    }
    return Object.freeze({
      sessionKey: this.sessionKey,
      revision: this.revision,
      status: this.status,
      currentTime: safeNumber(video?.currentTime ?? 0),
      duration: safeNumber(video?.duration ?? 0),
      playbackRate: safeNumber(video?.playbackRate ?? 1, 1) || 1,
      bufferedAhead,
      isPlaying: Boolean(video && !video.paused && !video.ended),
      error: this.error,
    });
  }

  subscribe(listener: Listener): () => void {
    if (this.status === 'destroyed') return () => undefined;
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => { this.listeners.delete(listener); };
  }

  private publish(): void {
    this.revision++;
    const snapshot = this.getSnapshot();
    for (const listener of Array.from(this.listeners)) listener(snapshot);
  }

  private change(event: CinemaPlaybackEvent, pausedAfterSeek = false): void {
    if (this.status === 'destroyed') return;
    this.status = transitionCinemaPlayback(this.status, event, pausedAfterSeek);
    this.publish();
  }

  beginSession(sessionKey: string): void {
    if (this.status === 'destroyed' || this.sessionKey === sessionKey) return;
    this.scheduler.invalidate();
    this.pendingPlay = false;
    this.sessionKey = sessionKey;
    this.error = null;
    this.change('resolve');
  }

  /**
   * Keep the same controller when ArtPlayer replaces its underlying video.
   * Late events from a detached element and stale play() settlements are fenced.
   */
  attach(video: HTMLVideoElement | null): void {
    if (this.status === 'destroyed' || this.video === video) return;
    this.scheduler.invalidate();
    this.pendingPlay = false;
    this.detachMediaEvents?.();
    this.detachMediaEvents = null;
    this.video = video;
    this.error = null;
    if (!video) { this.change('resolve'); return; }
    const handle = (event: Event) => {
      if (this.status === 'destroyed' || this.video !== video) return;
      this.onNativeEvent(video, event.type);
    };
    for (const type of MEDIA_EVENTS) video.addEventListener(type, handle);
    this.detachMediaEvents = () => {
      for (const type of MEDIA_EVENTS) video.removeEventListener(type, handle);
    };
    if (video.ended) this.change('end');
    else if (!video.paused) this.change('playing');
    else if (video.readyState >= 2) this.change('pause');
    else this.change('load');
  }

  private onNativeEvent(video: HTMLVideoElement, name: string): void {
    switch (name) {
      case 'loadstart':
      case 'emptied':
        this.scheduler.invalidate();
        this.pendingPlay = false;
        this.change('load');
        break;
      case 'play':
        // A play event is an intent; only playing confirms decoded playback.
        if (video.paused) return;
        this.change('play-request');
        break;
      case 'playing':
        if (video.paused || video.ended) return;
        this.pendingPlay = false;
        this.change('playing');
        break;
      case 'pause':
        if (!video.paused || video.ended) return;
        this.scheduler.invalidate();
        this.pendingPlay = false;
        this.change('pause');
        break;
      case 'waiting':
      case 'stalled':
        if (!video.paused && !video.ended) this.change('waiting');
        break;
      case 'seeking': this.change('seek-start'); break;
      case 'seeked': this.change('seek-end', video.paused); break;
      case 'ended': this.change('end'); break;
      case 'error':
        this.error = 'media-error';
        this.change('fail');
        break;
      case 'loadedmetadata':
      case 'canplay':
      case 'timeupdate':
      case 'ratechange':
        this.publish();
        break;
    }
  }

  /**
   * Play never blocks a later pause. The Promise may settle after pause,
   * source replacement, route navigation or disposal; all such settlements
   * are ignored. Media event state wins over optimistic button state.
   */
  async play(): Promise<boolean> {
    const video = this.video;
    if (!video || this.status === 'destroyed') return false;
    const request = this.scheduler.issue();
    this.pendingPlay = true;
    this.change('play-request');
    try {
      await video.play();
      if (this.video !== video || !this.scheduler.isCurrent(request) || !this.hasMedia) return false;
      this.pendingPlay = false;
      if (video.paused || video.ended) { this.change('pause'); return false; }
      this.change('playing');
      return true;
    } catch {
      if (this.video === video && this.scheduler.isCurrent(request) && this.hasMedia) {
        this.pendingPlay = false;
        this.change('pause');
      }
      return false;
    }
  }

  pause(): boolean {
    const video = this.video;
    if (!video || this.status === 'destroyed') return false;
    this.scheduler.invalidate();
    this.pendingPlay = false;
    try {
      video.pause();
      this.change('pause');
      return true;
    } catch { return false; }
  }

  toggle(): Promise<boolean> | boolean {
    const video = this.video;
    if (!video || this.status === 'destroyed') return false;
    return this.pendingPlay || (!video.paused && !video.ended) ? this.pause() : this.play();
  }

  /** Strict seekable-range clamping, shared with the existing player API. */
  seek(position: number): boolean {
    if (!this.video || this.status === 'destroyed') return false;
    if (!Number.isFinite(position) || position < 0) return false;
    return seekWatchPlayback(this.video, position);
  }

  skip(seconds: number): boolean {
    if (!this.video || !Number.isFinite(seconds)) return false;
    return this.seek(safeNumber(this.video.currentTime) + seconds);
  }

  setRate(rate: number): boolean {
    if (!this.video || !Number.isFinite(rate) || rate < 0.25 || rate > 4 || this.status === 'destroyed') return false;
    try {
      this.video.defaultPlaybackRate = rate;
      this.video.playbackRate = rate;
      this.publish();
      return true;
    } catch { return false; }
  }

  /** State-only handoff contract. Never performs automatic source switching. */
  requestManualRouteSwitch(userInitiated: boolean): boolean {
    if (!userInitiated || this.status === 'destroyed') return false;
    this.change('switch');
    return true;
  }

  /** State-only casting contract; native AirPlay remains the system's owner. */
  notifyCastSession(active: boolean): void {
    if (this.status === 'destroyed') return;
    if (active) this.change('cast');
    else this.change(this.video?.paused ? 'pause' : 'playing');
  }

  dispose(): void {
    if (this.status === 'destroyed') return;
    this.scheduler.invalidate();
    this.pendingPlay = false;
    this.detachMediaEvents?.();
    this.detachMediaEvents = null;
    this.video = null;
    this.status = transitionCinemaPlayback(this.status, 'destroy');
    this.publish();
    this.listeners.clear();
  }
}
