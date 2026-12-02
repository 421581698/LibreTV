import { describe, expect, it, vi } from 'vitest';
import { detectLightweightRenderCapabilities, selectRenderPolicy } from './render-engine';

describe('P5 lightweight iPad first-paint capability audit', () => {
  it('never allocates a canvas or WebGL context for the navigation shell', () => {
    const createElement = vi.fn(() => { throw new Error('Unexpected GPU probe'); });
    vi.stubGlobal('document', { createElement });
    vi.stubGlobal('window', { matchMedia: vi.fn(() => ({ matches: false })) });
    vi.stubGlobal('navigator', { connection: { saveData: false } });
    try {
      const caps = detectLightweightRenderCapabilities();
      expect(createElement).not.toHaveBeenCalled();
      expect(caps.webgl).toBe(false);
      expect(caps.canvas2d).toBe(false);
      expect(selectRenderPolicy(caps).backend).toBe('css');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('preserves low-resource CPU and memory policy without a GPU allocation', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { deviceMemory: 3, hardwareConcurrency: 4 });
    try {
      const caps = detectLightweightRenderCapabilities();
      expect(caps.lowPower).toBe(true);
      expect(selectRenderPolicy(caps).allowContinuousAnimation).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
  it('respects motion, transparency and Data Saver without changing artwork or quality', () => {
    vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: query.includes('motion') || query.includes('transparency') }) });
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    try {
      const caps = detectLightweightRenderCapabilities();
      expect(caps.lowPower).toBe(true);
      expect(caps.reducedMotion).toBe(true);
      expect(caps.reducedTransparency).toBe(true);
      expect(selectRenderPolicy(caps).allowContinuousAnimation).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });
});
