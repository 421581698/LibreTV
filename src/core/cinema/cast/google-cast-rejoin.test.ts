import { afterEach, describe, expect, it, vi } from 'vitest';
import { GoogleCastRemoteController } from './google-cast';

afterEach(() => vi.unstubAllGlobals());

describe('Cinema Stage 09 existing Cast session rejoin', () => {
  it('never replays a source when reattaching to the exact existing TV media', () => {
    const send = vi.fn();
    const session = {
      getMediaSession: () => ({ media: { contentId: 'https://cdn.example.org/movie.mp4' } }),
      loadMedia: send, getCastDevice: () => ({ friendlyName: 'Real TV' }),
    };
    class Player {
      isConnected = true;
      isPaused = false;
      playerState = 'PLAYING';
      currentTime = 52;
      volumeLevel = 0.6;
    }
    vi.stubGlobal('window', {
      cast: { framework: { CastContext: { getInstance: () => ({
        getCurrentSession: () => session, setOptions() {}, requestSession() {},
        endCurrentSession() {},
      }) }, RemotePlayer: Player, RemotePlayerController: class { constructor(_p: unknown) {} } } },
      chrome: { cast: { media: { DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845',
        MediaInfo: class {}, LoadRequest: class {},
      } } },
    });
    const controller = new GoogleCastRemoteController();
    expect(controller.tryAttachSameSource({
      url: 'https://cdn.example.org/another.mp4', mimeType: 'video/mp4',
    })).toBe(false);
    expect(controller.tryAttachSameSource({
      url: 'https://cdn.example.org/movie.mp4', mimeType: 'video/mp4',
    })).toBe(true);
    expect(controller.snapshot).toMatchObject({
      connected: true, deviceName: 'Real TV', playingConfirmed: true, position: 52,
    });
    expect(send).not.toHaveBeenCalled();
  });
  it('refuses any SDK session without independently readable media identity', () => {
    const session = { getCastDevice: () => ({ friendlyName: 'Unknown' }) };
    vi.stubGlobal('window', {
      cast: { framework: { CastContext: { getInstance: () => ({
        getCurrentSession: () => session, setOptions() {},
      }) }, RemotePlayer: class {}, RemotePlayerController: class {} } },
      chrome: { cast: { media: { DEFAULT_MEDIA_RECEIVER_APP_ID: 'CC1AD845', MediaInfo: class {} } } },
    });
    expect(new GoogleCastRemoteController().tryAttachSameSource({
      url: 'https://cdn.example.org/movie.mp4', mimeType: 'video/mp4',
    })).toBe(false);
  });
});
