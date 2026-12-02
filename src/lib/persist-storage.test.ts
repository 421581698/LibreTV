import { afterEach, describe, expect, it, vi } from 'vitest';
import { createThrottledStorage } from './persist-storage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('throttled local storage', () => {
  it('does not resurrect an explicitly removed key after the throttle interval', () => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const storage = createThrottledStorage();
    storage.setItem('libretv-settings', 'stale');
    storage.removeItem('libretv-settings');
    vi.advanceTimersByTime(1200);
    expect(values.has('libretv-settings')).toBe(false);
  });
  it('does not discard writes to different keys inside the same throttle window', () => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const storage = createThrottledStorage();
    storage.setItem('a', 'first');
    storage.setItem('b', 'second');
    storage.setItem('a', 'latest');
    vi.advanceTimersByTime(800);
    expect(Array.from(values.entries())).toEqual([['a', 'latest'], ['b', 'second']]);
  });

  it('removing one queued key retains other queued writes', () => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const storage = createThrottledStorage();
    storage.setItem('a', 'removed');
    storage.setItem('b', 'survives');
    storage.removeItem('a');
    vi.advanceTimersByTime(800);
    expect(values.has('a')).toBe(false);
    expect(values.get('b')).toBe('survives');
  });

});
