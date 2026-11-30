import { describe, expect, it } from 'vitest';
import {
  inspectCinemaAvCapabilities,
  inspectCinemaBrowserCapabilities,
  probeCinemaCodec,
} from './capabilities';

describe('Cinema Stage 08 codec capability evidence', () => {
  it('checks the full requested video/audio matrix without claiming physical output', () => {
    const seen: string[] = [];
    const result = inspectCinemaAvCapabilities((mime) => { seen.push(mime); return 'probably'; },
      { width: 3840, height: 2160 }, true);
    for (const codec of ['h264', 'hevc', 'av1', 'vp9', 'aac', 'ac3', 'eac3', 'flac', 'opus'] as const) {
      expect(result[codec]).toBe('probably');
    }
    expect(seen.some(s => s.includes('avc1'))).toBe(true);
    expect(seen.some(s => s.includes('vp09'))).toBe(true);
    expect(seen.some(s => s.includes('mp4a.40.2'))).toBe(true);
    expect(seen.some(s => s.includes('ac-3'))).toBe(true);
    expect(seen.some(s => s.includes('ec-3'))).toBe(true);
    expect(seen.some(s => s.includes('flac'))).toBe(true);
    expect(seen.some(s => s.includes('opus'))).toBe(true);
    expect(result.decodedVideoWidth).toBe(3840);
    expect(result.decodedVideoHeight).toBe(2160);
    expect(result.hdrDisplayHint).toBe(true);
    for (const format of ['hdr10Output', 'hdr10PlusOutput', 'hlgOutput',
      'dolbyVisionOutput', 'dolbyAtmosOutput', 'dolbyAudioOutput'] as const) {
      expect(result[format]).toBe('unverified');
    }
  });

  it('uses alternative legal containers, preferring probably over maybe', () => {
    expect(probeCinemaCodec(mime => mime.startsWith('video/webm') ? 'maybe' : 'probably',
      ['video/webm; codecs="vp09.00.10.08"', 'video/mp4; codecs="vp09.00.10.08"']))
      .toBe('probably');
    expect(probeCinemaCodec(() => '', ['audio/flac', 'audio/ogg; codecs="flac"']))
      .toBe('unsupported');
    expect(probeCinemaCodec(() => { throw new Error('unsupported API'); }, ['audio/flac']))
      .toBe('unknown');
    expect(probeCinemaCodec(() => 'surprising', ['audio/flac'])).toBe('unknown');
    expect(probeCinemaCodec(() => 'maybe', ['audio/flac'])).toBe('maybe');
  });

  it('never mistakes invalid dimensions or an unavailable browser probe for actual decoding', () => {
    const zero = inspectCinemaAvCapabilities(() => '', { width: NaN, height: -5 }, null);
    expect(zero.decodedVideoWidth).toBe(0);
    expect(zero.decodedVideoHeight).toBe(0);
    expect(zero.hdrDisplayHint).toBeNull();
    const browser = inspectCinemaBrowserCapabilities(null, () => { throw Error('not available'); });
    expect(browser.hevc).toBe('unknown');
    expect(browser.hdrDisplayHint).toBeNull();
    expect(browser.dolbyVisionOutput).toBe('unverified');
  });

  it('reads native video probes without mutating playback or requiring any hardware', () => {
    const calls: string[] = [];
    const video = {
      canPlayType: (mime: string) => { calls.push(mime); return 'maybe'; },
      videoWidth: 1920,
      videoHeight: 1080,
    };
    const actual = inspectCinemaBrowserCapabilities(video as HTMLVideoElement,
      query => ({ matches: query === '(dynamic-range: high)' }));
    expect(actual.av1).toBe('maybe');
    expect(actual.decodedVideoHeight).toBe(1080);
    expect(actual.hdrDisplayHint).toBe(true);
    expect(calls.length).toBeGreaterThanOrEqual(9);
  });
});
