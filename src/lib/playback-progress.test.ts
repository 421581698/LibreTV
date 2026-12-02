import { describe, expect, it } from 'vitest';
import { boundedPlaybackPosition } from './playback-progress';

describe('bounded playback progress shared by runtime and backups', () => {
  it('retains valid playback positions', () => {
    expect(boundedPlaybackPosition(45, 100)).toBe(45);
    expect(boundedPlaybackPosition(100, 100)).toBe(100);
  });
  it('never saves a position outside the media duration', () => {
    expect(boundedPlaybackPosition(999, 100)).toBe(100);
    expect(boundedPlaybackPosition(999, 0)).toBe(0);
    expect(boundedPlaybackPosition(-1, 100)).toBe(0);
    expect(boundedPlaybackPosition(NaN, 100)).toBe(0);
    expect(boundedPlaybackPosition(10, Infinity)).toBe(0);
  });
});
