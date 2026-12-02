import { afterEach, describe, expect, it, vi } from 'vitest';
import { markIpadPlayClick, observeIpadFirstFrame } from './startup-metrics';
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('decoded first-frame V3.0.4 KPI', () => {
  it('uses real video-frame notification and a strict 3s target, not player mount', () => {
    let now = 100;
    vi.stubGlobal('performance', { now: () => now });
    const setItem = vi.fn();
    const dispatchEvent = vi.fn();
    vi.stubGlobal('sessionStorage', { setItem });
    vi.stubGlobal('window', { dispatchEvent });
    vi.stubGlobal('CustomEvent', class {
      detail: unknown;
      constructor(_name: string, init: { detail: unknown }) { this.detail = init.detail; }
    });
    vi.spyOn(console, 'info').mockImplementation(() => {});
    let callback: (() => void) | undefined;
    const video = {
      requestVideoFrameCallback: (cb: () => void) => { callback = cb; return 1; },
      cancelVideoFrameCallback: vi.fn(),
    } as unknown as HTMLVideoElement;
    markIpadPlayClick();
    const observed = vi.fn();
    const cleanup = observeIpadFirstFrame(video, observed);
    expect(setItem).not.toHaveBeenCalled();
    now = 2999;
    callback?.();
    expect(setItem).toHaveBeenCalledWith('libretv:ipad:last-first-frame-ms', '2899');
    expect(observed).toHaveBeenCalledTimes(1);
    expect(observed).toHaveBeenCalledWith(2899);
    expect(dispatchEvent.mock.calls[0][0].detail).toMatchObject({
      elapsedMs: 2899, withinTarget: true, measured: 'decoded-video-frame',
    });
    cleanup();
    markIpadPlayClick();
    observeIpadFirstFrame(video);
    now += 3001;
    callback?.();
    expect(dispatchEvent.mock.calls[1][0].detail.withinTarget).toBe(false);
  });
});
