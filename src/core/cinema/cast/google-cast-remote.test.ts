import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleCastRemoteController } from './google-cast';

afterEach(() => vi.unstubAllGlobals());

describe('Cinema Stage 09 Google Cast verified receiver state', () => {
  it('subscribes to actual SDK changes, forwards commands and cleans listeners on disconnect', async () => {
    const loads: Array<{ currentTime: number; autoplay: boolean }> = [];
    const session = {
      loadMedia: async (request: { currentTime: number; autoplay: boolean }) => { loads.push(request); },
      getCastDevice: () => ({ friendlyName: 'Bedroom TV' }),
    };
    let currentSession: typeof session | null = session;
    const context = {
      setOptions: vi.fn(),
      requestSession: async () => {},
      getCurrentSession: () => currentSession,
      endCurrentSession: vi.fn(() => { currentSession = null; }),
    };
    class Player {
      isPaused = false;
      isConnected = true;
      currentTime = 0;
      volumeLevel = 0.5;
      duration = 180;
    }
    const listeners = new Map<string, Set<() => void>>();
    class PlayerController {
      constructor(private readonly player: Player) {}
      addEventListener(event: string, callback: () => void) {
        const set = listeners.get(event) ?? new Set<() => void>();
        set.add(callback);
        listeners.set(event, set);
      }
      removeEventListener(event: string, callback: () => void) {
        listeners.get(event)?.delete(callback);
      }
      playOrPause() {
        this.player.isPaused = !this.player.isPaused;
        listeners.get('isPausedChanged')?.forEach(listener => listener());
      }
      seek() { listeners.get('currentTimeChanged')?.forEach(listener => listener()); }
      setVolumeLevel() { listeners.get('volumeLevelChanged')?.forEach(listener => listener()); }
    }
    class MediaInfo {
      constructor(public readonly contentId: string, public readonly contentType: string) {}
    }
    class LoadRequest {
      currentTime = 0;
      autoplay = true;
      constructor(public readonly media: MediaInfo) {}
    }
    vi.stubGlobal('window', {
      cast: { framework: { CastContext: { getInstance: () => context },
        RemotePlayer: Player, RemotePlayerController: PlayerController } },
      chrome: { cast: { media: { DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845',
        MediaInfo, LoadRequest } } },
    });
    const cast = new GoogleCastRemoteController();
    await cast.connectAndLoad({
      url: 'https://cdn.example.org/movie.mp4', mimeType: 'video/mp4',
    }, 25, false);
    expect(loads).toMatchObject([{ currentTime: 25, autoplay: true }]);
    expect(cast.snapshot).toMatchObject({
      connected: true, deviceName: 'Bedroom TV', position: 0, duration: 180, volume: 0.5,
    });
    const observed: number[] = [];
    const unsubscribe = cast.subscribe(state => observed.push(state.position));
    expect(cast.seek(30)).toBe(true);
    expect(cast.position).toBe(30);
    expect(cast.setVolume(0.8)).toBe(true);
    expect(cast.volume).toBe(0.8);
    expect(cast.toggle()).toBe(true);
    expect(cast.paused).toBe(true);
    expect(observed[0]).toBe(0);
    expect(observed.filter(value => value === 30).length).toBeGreaterThan(0);
    unsubscribe();
    cast.disconnect();
    expect(context.endCurrentSession).toHaveBeenCalledWith(true);
    expect(cast.connected).toBe(false);
    expect(cast.seek(120)).toBe(false);
    expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
  });
  it('rejects a stale episode before the sender can load it on the TV', async () => {
    let finishPicker!: () => void;
    const loaded = vi.fn(async () => {});
    const session = { loadMedia: loaded, getCastDevice: () => ({ friendlyName: 'Living Room' }) };
    const currentSession = () => session;
    vi.stubGlobal('window', {
      cast: { framework: { CastContext: { getInstance: () => ({
        setOptions() {}, requestSession: () => new Promise<void>(resolve => { finishPicker = resolve; }),
        getCurrentSession: currentSession, endCurrentSession: vi.fn(),
      }) }, RemotePlayer: class {}, RemotePlayerController: class {} } },
      chrome: { cast: { media: { DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845',
        MediaInfo: class { constructor(_url: string, _format: string) {} },
        LoadRequest: class { constructor(_media: unknown) {} },
      } } },
    });
    const controller = new GoogleCastRemoteController();
    let valid = true;
    const pending = controller.connectAndLoad(
      { url: 'https://cdn.example.org/a.mp4', mimeType: 'video/mp4' }, 4, false,
      () => valid,
    );
    valid = false;
    finishPicker();
    await expect(pending).rejects.toThrow('cancelled');
    expect(loaded).not.toHaveBeenCalled();
  });

  it('does not claim confirmed playback from a successfully loaded Cast session alone', async () => {
    const session = { loadMedia: vi.fn(async () => {}), getCastDevice: () => null };
    vi.stubGlobal('window', {
      cast: { framework: { CastContext: { getInstance: () => ({
        setOptions() {}, requestSession: async () => {}, getCurrentSession: () => session,
        endCurrentSession() {},
      }) }, RemotePlayer: class { isPaused = false; isConnected = false; currentTime = 10; volumeLevel = 1; },
      RemotePlayerController: class { constructor(_player: unknown) {} } } },
      chrome: { cast: { media: { DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845',
        MediaInfo: class { constructor(_url: string, _format: string) {} },
        LoadRequest: class { constructor(_media: unknown) {} },
      } } },
    });
    const controller = new GoogleCastRemoteController();
    await controller.connectAndLoad({ url: 'https://cdn.example.org/a.mp4', mimeType: 'video/mp4' }, 0, false);
    expect(controller.snapshot.connected).toBe(true);
    expect(controller.snapshot.playingConfirmed).toBe(false);
  });

});
