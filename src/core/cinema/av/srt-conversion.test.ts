import { describe, expect, it } from 'vitest';
import { convertCinemaSrtToVtt } from './subtitle-compatibility';

describe('local SRT conversion', () => {
  it('converts BOM and CRLF timestamps and escapes markup', () => {
    expect(convertCinemaSrtToVtt('\uFEFF1\r\n00:00:01,000 --> 00:00:02,500\r\n你好 <b>&</b>')).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n你好 &lt;b&gt;&amp;&lt;/b&gt;\n');
  });
  it('rejects malformed, reversed and oversized cues', () => {
    expect(() => convertCinemaSrtToVtt('bad')).toThrow();
    expect(() => convertCinemaSrtToVtt('1\n00:00:02,000 --> 00:00:01,000\nx')).toThrow();
    expect(() => convertCinemaSrtToVtt('x'.repeat(2000001))).toThrow();
  });
});
