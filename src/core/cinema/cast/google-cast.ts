/**
 * Optional Google Cast CAF Web Sender adapter. Only loads from an explicit user
 * action; does not discover local devices or invent connected session state.
 * Default Media Receiver needs no TV app or custom receiver registration.
 */
interface CastMediaInfo { contentId: string; contentType: string }
interface CastLoadRequest { currentTime: number; autoplay: boolean }
interface CastSession {
  loadMedia(request: CastLoadRequest): Promise<unknown>;
  getMediaSession?(): { media?: { contentId?: string } } | null;
  getCastDevice(): { friendlyName?: string } | null;
}
interface CastContext {
  setOptions(options: { receiverApplicationId: string; autoJoinPolicy?: unknown }): void;
  requestSession(): Promise<unknown>;
  getCurrentSession(): CastSession | null;
  endCurrentSession(stopCasting: boolean): void;
}
interface CastPlayer {
  isPaused: boolean;
  isConnected: boolean;
  currentTime: number;
  volumeLevel: number;
  playerState?: string;
}
interface CastPlayerController {
  playOrPause(): void;
  seek(): void;
  setVolumeLevel(): void;
  addEventListener?(event: string, callback: () => void): void;
  removeEventListener?(event: string, callback: () => void): void;
}
interface CastEnvironment extends Window {
  __onGCastApiAvailable?: (available: boolean) => void;
  cast?: {
    framework: {
      CastContext: { getInstance(): CastContext };
      RemotePlayer: new () => CastPlayer;
      RemotePlayerController: new (player: CastPlayer) => CastPlayerController;
    };
  };
  chrome?: {
    cast: {
      media: {
        DEFAULT_MEDIA_RECEIVER_APP_ID: string;
        MediaInfo: new (url: string, contentType: string) => CastMediaInfo;
        LoadRequest: new (info: CastMediaInfo) => CastLoadRequest;
      };
      AutoJoinPolicy?: { ORIGIN_SCOPED: unknown };
    };
  };
}

export type CastMediaFormat = 'application/x-mpegURL' | 'video/mp4' | 'video/webm';
export interface PublicCastMedia { readonly url: string; readonly mimeType: CastMediaFormat }
const forbiddenQueryName = /(?:token|key|auth|secret|pass|signature|sig|credential|jwt|session|cookie)/i;
const privateHostname = /^(?:localhost|.*\.localhost|.*\.local|.*\.internal|(?:127|10|0|169\.254|192\.168|172\.(?:1[6-9]|2[0-9]|3[01])|100\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\..*|::1|fc[0-9a-f]{2}:.*|fd[0-9a-f]{2}:.*)$/i;

/** Only a public, credential-free direct media URL may leave the browser for TV. */
export function resolvePublicCastMedia(input: string): PublicCastMedia | null {
  if (typeof input !== 'string' || input.length > 4096 || !input.startsWith('https://')) return null;
  try {
    const url = new URL(input);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !hostname.includes('.') || privateHostname.test(hostname) || url.hash) return null;
    for (const key of url.searchParams.keys()) if (forbiddenQueryName.test(key)) return null;
    let mimeType: CastMediaFormat;
    if (/\.m3u8$/i.test(url.pathname)) mimeType = 'application/x-mpegURL';
    else if (/\.mp4$/i.test(url.pathname)) mimeType = 'video/mp4';
    else if (/\.webm$/i.test(url.pathname)) mimeType = 'video/webm';
    else return null;
    return { url: url.href, mimeType };
  } catch {
    return null;
  }
}

let sdkRequest: Promise<void> | null = null;
function castEnvironment(): CastEnvironment {
  return window as CastEnvironment;
}
function frameworkReady(env: CastEnvironment): boolean {
  return Boolean(env.cast?.framework?.CastContext && env.chrome?.cast?.media?.MediaInfo);
}
function initializeFramework(env: CastEnvironment): void {
  const receiverApplicationId = env.chrome?.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID;
  if (!frameworkReady(env) || !receiverApplicationId) throw new Error('Google Cast SDK not available');
  env.cast!.framework.CastContext.getInstance().setOptions({
    receiverApplicationId,
    autoJoinPolicy: env.chrome?.cast.AutoJoinPolicy?.ORIGIN_SCOPED,
  });
}
/** Must be called by a user choosing Google Cast; not a silent page-load probe. */
export function prepareGoogleCastSdk(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser required'));
  const env = castEnvironment();
  if (frameworkReady(env)) {
    try { initializeFramework(env); return Promise.resolve(); }
    catch { return Promise.reject(new Error('Cast framework initialization failed')); }
  }
  if (sdkRequest) return sdkRequest;
  sdkRequest = new Promise<void>((resolve, reject) => {
    let settled = false;
    const before = env.__onGCastApiAvailable;
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => finish(false), 12000);
    function finish(available: boolean) {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      if (available) {
        try { initializeFramework(env); resolve(); return; }
        catch { /* fail closed */ }
      }
      sdkRequest = null;
      reject(new Error('Google Cast is unavailable in this browser'));
    }
    env.__onGCastApiAvailable = (available: boolean) => {
      try { before?.(available); } catch { /* unrelated callback cannot block this session */ }
      finish(available && frameworkReady(env));
    };
    script.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    script.async = true;
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  });
  return sdkRequest;
}

export interface GoogleCastPlaybackSnapshot {
  connected: boolean;
  deviceName: string | null;
  position: number;
  duration: number | null;
  volume: number;
  paused: boolean;
  /** Positive SDK receiver-state evidence; not inferred from a load request. */
  playingConfirmed: boolean;
}

/**
 * CAST SDK remains the source of truth. React must subscribe rather than
 * invent TV playback state from a request that merely returned successfully.
 */
export class GoogleCastRemoteController {
  private session: CastSession | null = null;
  private player: CastPlayer | null = null;
  private remote: CastPlayerController | null = null;
  private listeners = new Set<(snapshot: GoogleCastPlaybackSnapshot) => void>();
  private unsubscribePlayer: (() => void) | null = null;
  private lastSnapshot: GoogleCastPlaybackSnapshot | null = null;
  private generation = 0;
  private receiverWasConnected = false;
  get connected(): boolean {
    if (typeof window === 'undefined' || !this.session) return false;
    const sameSession = castEnvironment().cast?.framework.CastContext.getInstance().getCurrentSession() === this.session;
    if (!sameSession) return false;
    if (this.player?.isConnected === true) this.receiverWasConnected = true;
    // A transient false state during SDK initialization is not a lost session;
    // once a receiver was verified, a real disconnect must be reflected.
    return !(this.receiverWasConnected && this.player?.isConnected === false);
  }
  get deviceName(): string | null {
    return this.connected ? this.session?.getCastDevice()?.friendlyName || null : null;
  }
  get position(): number {
    return this.connected && Number.isFinite(this.player?.currentTime) ? Math.max(0, this.player?.currentTime ?? 0) : 0;
  }
  get duration(): number | null {
    if (!this.connected) return null;
    const value = (this.player as CastPlayer & { duration?: number })?.duration;
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  }
  get volume(): number {
    return this.connected && Number.isFinite(this.player?.volumeLevel) ? Math.min(1, Math.max(0, this.player?.volumeLevel ?? 1)) : 1;
  }
  get paused(): boolean { return this.connected ? this.player?.isPaused ?? true : true; }
  get playingConfirmed(): boolean {
    return this.connected && this.player?.isConnected === true &&
      this.player?.isPaused === false && this.player?.playerState === 'PLAYING';
  }
  get snapshot(): GoogleCastPlaybackSnapshot {
    return { connected: this.connected, deviceName: this.deviceName, position: this.position,
      duration: this.duration, volume: this.volume, paused: this.paused,
      playingConfirmed: this.playingConfirmed };
  }
  subscribe(listener: (snapshot: GoogleCastPlaybackSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => { this.listeners.delete(listener); };
  }
  private publish(): void {
    const next = this.snapshot;
    if (this.lastSnapshot && JSON.stringify(this.lastSnapshot) === JSON.stringify(next)) return;
    this.lastSnapshot = next;
    for (const listener of this.listeners) {
      try { listener(next); } catch { /* independent UI listener */ }
    }
  }
  private observeRemotePlayer(): void {
    this.unsubscribePlayer?.();
    const controller = this.remote;
    if (!controller?.addEventListener || !controller.removeEventListener) return;
    const events = ['isConnectedChanged','isPausedChanged','currentTimeChanged',
      'durationChanged','volumeLevelChanged','playerStateChanged'];
    const handle = () => this.publish();
    for (const event of events) controller.addEventListener(event, handle);
    this.unsubscribePlayer = () => {
      for (const event of events) controller.removeEventListener?.(event, handle);
    };
  }
  /**
   * isCurrent is checked after the asynchronous device picker and after load.
   * A stale source must NEVER be sent to the TV after the episode changes.
   */
  async connectAndLoad(
    media: PublicCastMedia, currentTime: number, paused: boolean,
    isCurrent: () => boolean = () => true,
  ): Promise<void> {
    if (this.session) this.disconnect();
    const epoch = ++this.generation;
    const env = castEnvironment();
    if (!frameworkReady(env)) throw new Error('Cast SDK is not ready');
    const context = env.cast!.framework.CastContext.getInstance();
    await context.requestSession();
    const session = context.getCurrentSession();
    if (!session) throw new Error('No connected Google Cast device');
    if (epoch !== this.generation || !isCurrent()) {
      if (context.getCurrentSession() === session) {
        try { context.endCurrentSession(false); } catch { /* no receiver media loaded */ }
      }
      throw new Error('Cast was cancelled before the media request');
    }
    try {
      const info = new env.chrome!.cast.media.MediaInfo(media.url, media.mimeType);
      const load = new env.chrome!.cast.media.LoadRequest(info);
      load.currentTime = Number.isFinite(currentTime) && currentTime > 0 ? currentTime : 0;
      load.autoplay = !paused;
      await session.loadMedia(load);
      if (epoch !== this.generation || !isCurrent() || context.getCurrentSession() !== session) {
        if (context.getCurrentSession() === session) context.endCurrentSession(true);
        throw new Error('Cast was cancelled after media load');
      }
      this.session = session;
      this.receiverWasConnected = false;
      this.player = new env.cast!.framework.RemotePlayer();
      this.remote = new env.cast!.framework.RemotePlayerController(this.player);
      this.observeRemotePlayer();
      this.publish();
    } catch (error) {
      // A failed load is not a confirmed playing session; do not leave a
      // lingering sender connection that appears successful in the UI.
      if (context.getCurrentSession() === session) {
        try { context.endCurrentSession(false); } catch { /* preserve original error */ }
      }
      throw error;
    }
  }
  /** Reattach to a Cast session only when the receiver is already showing
   * this exact approved source. Never load or switch the TV during rejoin. */
  tryAttachSameSource(media: PublicCastMedia): boolean {
    if (typeof window === 'undefined') return false;
    const approved = resolvePublicCastMedia(media.url);
    if (!approved || approved.mimeType !== media.mimeType) return false;
    const env = castEnvironment();
    if (!frameworkReady(env)) return false;
    const session = env.cast!.framework.CastContext.getInstance().getCurrentSession();
    if (!session || session.getMediaSession?.()?.media?.contentId !== approved.url) return false;
    if (this.session === session && this.connected) return true;
    this.unsubscribePlayer?.();
    this.generation++;
    this.session = session;
    this.receiverWasConnected = false;
    this.player = new env.cast!.framework.RemotePlayer();
    this.remote = new env.cast!.framework.RemotePlayerController(this.player);
    this.observeRemotePlayer();
    this.publish();
    return true;
  }
  toggle(): boolean {
    if (!this.connected || !this.remote) return false;
    this.remote.playOrPause(); this.publish(); return true;
  }
  seek(seconds: number): boolean {
    if (!this.connected || !this.remote || !this.player || !Number.isFinite(seconds) || seconds < 0) return false;
    this.player.currentTime = this.duration === null ? seconds : Math.min(seconds, this.duration);
    this.remote.seek(); this.publish(); return true;
  }
  setVolume(value: number): boolean {
    if (!this.connected || !this.remote || !this.player || !Number.isFinite(value)) return false;
    this.player.volumeLevel = Math.min(1, Math.max(0, value));
    this.remote.setVolumeLevel(); this.publish(); return true;
  }
  /** An interrupted Cast session is not proof of playback acceptance; user reconnect is required. */
  disconnect(): void {
    this.generation++;
    this.unsubscribePlayer?.(); this.unsubscribePlayer = null;
    if (this.session && typeof window !== 'undefined') {
      const context = castEnvironment().cast?.framework.CastContext.getInstance();
      if (context?.getCurrentSession() === this.session)
        context.endCurrentSession(true);
    }
    this.session = null; this.player = null; this.remote = null;
    this.receiverWasConnected = false;
    this.publish();
  }
}
