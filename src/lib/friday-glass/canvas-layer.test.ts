import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOpticalLayer } from './canvas-layer';

afterEach(() => vi.unstubAllGlobals());

describe('Friday canvas optical lifecycle', () => {
  it('disconnects each observer on stop and does not retain orphan RAF callbacks', () => {
    let nextFrame = 0;
    const pending = new Map<number, FrameRequestCallback>();
    const cancel = vi.fn((id: number) => { pending.delete(id); });
    vi.stubGlobal('requestAnimationFrame', vi.fn((cb: FrameRequestCallback) => {
      const id = ++nextFrame;
      pending.set(id, cb);
      return id;
    }));
    vi.stubGlobal('cancelAnimationFrame', cancel);
    const disconnect = vi.fn();
    const observe = vi.fn();
    const resizeObservers: Array<{ disconnect: typeof disconnect }> = [];
    vi.stubGlobal('ResizeObserver', class {
      disconnect = disconnect;
      observe = observe;
      constructor() { resizeObservers.push(this); }
    });
    const ctx = { clearRect: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(), fillStyle: '' };
    const canvas = {
      width: 0, height: 0, getContext: () => ctx,
      getBoundingClientRect: () => ({ width: 120, height: 80 }),
    };
    const handle = createOpticalLayer(canvas as unknown as HTMLCanvasElement, {
      material: { optical: 0, edgeLight: 0 } as never,
      profile: { dprCap: 1, fps: 30, allowCanvas: true, tier: 'minimal', reducedMotion: true } as never,
    });
    for (let i = 0; i < 10; i++) {
      handle.start();
      expect(handle.running).toBe(true);
      handle.stop();
      expect(handle.running).toBe(false);
      expect(pending.size).toBe(0);
    }
    expect(disconnect).toHaveBeenCalledTimes(10);
    expect(observe).toHaveBeenCalledTimes(10);
    handle.destroy();
    expect(pending.size).toBe(0);
  });
});
