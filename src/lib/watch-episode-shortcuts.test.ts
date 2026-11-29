import { describe, expect, it } from 'vitest';
import { shouldHandleWatchEpisodeShortcut, type WatchEpisodeShortcutEvent } from './watch-episode-shortcuts';

const shortcut = (overrides: Partial<WatchEpisodeShortcutEvent> = {}): WatchEpisodeShortcutEvent => ({
  altKey: true,
  ctrlKey: false,
  metaKey: false,
  defaultPrevented: false,
  repeat: false,
  target: null,
  ...overrides,
});

const target = (matched: boolean, isContentEditable = false): EventTarget => ({
  closest: () => (matched ? {} : null),
  isContentEditable,
} as unknown as EventTarget);

describe('watch episode hotkey keyboard ownership', () => {
  it('allows a single Alt+Arrow gesture without overlays or editable focus', () => {
    expect(shouldHandleWatchEpisodeShortcut(shortcut(), false)).toBe(true);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ target: target(false) }), false)).toBe(true);
  });
  it('refuses keyboard navigation when a modal or utility panel owns focus', () => {
    expect(shouldHandleWatchEpisodeShortcut(shortcut(), true)).toBe(false);
  });
  it('does not intercept combinations, held keys or already-handled shortcuts', () => {
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ altKey: false }), false)).toBe(false);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ ctrlKey: true }), false)).toBe(false);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ metaKey: true }), false)).toBe(false);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ defaultPrevented: true }), false)).toBe(false);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ repeat: true }), false)).toBe(false);
  });
  it('does not steal Alt+Arrow from editors, inputs, dropdowns or dialogs', () => {
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ target: target(true) }), false)).toBe(false);
    expect(shouldHandleWatchEpisodeShortcut(shortcut({ target: target(false, true) }), false)).toBe(false);
  });
});
