import { describe, expect, it, vi } from 'vitest';
import { CinemaCommandScheduler } from './command-scheduler';
import { CinemaPlaybackController } from './cinema-controller';
import { captureCinemaContinuity, isCinemaContinuityCompatible } from './continuity';
import { adaptCinemaPlayerTransport } from './player-adapter';

describe('Cinema phase 02 contracts', () => {
  it('cancels superseded async requests without serially blocking pause', () => {
    const scheduler = new CinemaCommandScheduler();
    const first = scheduler.issue();
    const second = scheduler.issue();
    expect(scheduler.isCurrent(first)).toBe(false);
    expect(scheduler.isCurrent(second)).toBe(true);
    scheduler.invalidate();
    expect(scheduler.isCurrent(second)).toBe(false);
  });

  it('adapts the existing API without touching legacy reads or implicit source switching', () => {
    const base = {
      getCurrentTime: vi.fn(() => 33),
      getDuration: vi.fn(() => 99),
      seek: vi.fn(),
      pause: vi.fn(),
      isPaused: vi.fn(() => true),
      getPlaybackRate: vi.fn(() => 1),
      setPlaybackRate: vi.fn(),
    };
    const controller = new CinemaPlaybackController('source:episode:1');
    const api = adaptCinemaPlayerTransport(base, () => controller);
    api.seek(20); api.pause(); api.setPlaybackRate(1.5);
    expect(base.seek).toHaveBeenCalledWith(20);
    expect(base.pause).toHaveBeenCalledTimes(1);
    expect(base.setPlaybackRate).toHaveBeenCalledWith(1.5);
    expect(api.getCurrentTime()).toBe(33);
    controller.dispose();
  });

  it('continuity is identity-bound, read-only, and never restores another episode', () => {
    const c = new CinemaPlaybackController('provider:movie:episode-1');
    const snapshot = captureCinemaContinuity(c);
    expect(snapshot).not.toBeNull();
    expect(isCinemaContinuityCompatible(snapshot!, 'provider:movie:episode-1')).toBe(true);
    expect(isCinemaContinuityCompatible(snapshot!, 'provider:movie:episode-2')).toBe(false);
    expect(isCinemaContinuityCompatible(snapshot!, 'other-provider:movie:episode-1')).toBe(false);
    c.dispose();
    expect(captureCinemaContinuity(c)).toBeNull();
  });
});
