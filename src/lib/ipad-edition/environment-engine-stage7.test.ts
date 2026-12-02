import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachEnvironmentEngine } from './environment-engine';

describe('iPad Safari environment lifecycle (Stage 7)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function rootWithTheme(theme: string) {
    const properties = new Map<string, string>();
    const style = {
      colorScheme: theme,
      setProperty: vi.fn((key: string, value: string) => properties.set(key, value)),
      removeProperty: vi.fn((key: string) => {
        properties.delete(key);
        if (key === 'color-scheme') style.colorScheme = '';
      }),
    };
    return { dataset: {} as Record<string, string>, style } as unknown as HTMLElement;
  }

  function stubDocument() {
    vi.stubGlobal('document', {
      documentElement: { classList: { contains: () => false } },
    });
    const disconnect = vi.fn();
    vi.stubGlobal('MutationObserver', class {
      observe = vi.fn();
      disconnect = disconnect;
    });
    return { disconnect };
  }

  it('registers and releases legacy WebKit MediaQueryList listeners', () => {
    const { disconnect } = stubDocument();
    const listeners = new Set<() => void>();
    const addListener = vi.fn((listener: () => void) => listeners.add(listener));
    const removeListener = vi.fn((listener: () => void) => listeners.delete(listener));
    const matchMedia = vi.fn(() => ({ matches: false, addListener, removeListener }));
    vi.stubGlobal('window', { matchMedia });
    const root = rootWithTheme('dark');
    const detach = attachEnvironmentEngine(root);
    expect(matchMedia).toHaveBeenCalledTimes(4);
    expect(addListener).toHaveBeenCalledTimes(4);
    expect(listeners.size).toBe(1);
    expect(root.style.colorScheme).toBe('light');
    expect(root.dataset.environment).toBe('light');
    detach();
    expect(removeListener).toHaveBeenCalledTimes(4);
    expect(listeners.size).toBe(0);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(root.style.colorScheme).toBe('dark');
    expect(root.dataset.environment).toBeUndefined();
  });

  it('keeps modern Safari event listeners and restores absent host theme', () => {
    const { disconnect } = stubDocument();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false, addEventListener, removeEventListener }),
    });
    const root = rootWithTheme('');
    const detach = attachEnvironmentEngine(root);
    expect(addEventListener).toHaveBeenCalledTimes(4);
    expect(addEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    detach();
    expect(removeEventListener).toHaveBeenCalledTimes(4);
    expect(removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    expect(disconnect).toHaveBeenCalledOnce();
    expect(root.style.colorScheme).toBe('');
  });
});
