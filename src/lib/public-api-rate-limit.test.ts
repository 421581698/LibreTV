import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkPublicApiRateLimit } from './public-api-rate-limit';

afterEach(() => {
  vi.useRealTimers();
});

describe('checkPublicApiRateLimit', () => {
  it('limits requests independently by endpoint and trusted Netlify client IP', () => {
    const request = () => new Request('https://app.example/api/search', {
      headers: { 'x-nf-client-connection-ip': '203.0.113.10' },
    });
    expect(checkPublicApiRateLimit(request(), 'search-test', 2, 60_000).allowed).toBe(true);
    expect(checkPublicApiRateLimit(request(), 'search-test', 2, 60_000).allowed).toBe(true);
    const limited = checkPublicApiRateLimit(request(), 'search-test', 2, 60_000);
    expect(limited.allowed).toBe(false);
    expect(limited.retryAfterSeconds).toBeGreaterThan(0);
    expect(checkPublicApiRateLimit(request(), 'poster-test', 2, 60_000).allowed).toBe(true);
  });

  it('does not trust caller-supplied forwarding headers when the edge IP is absent', () => {
    const first = new Request('https://app.example/api/search', {
      headers: { 'x-forwarded-for': '203.0.113.20' },
    });
    const spoofed = new Request('https://app.example/api/search', {
      headers: { 'x-forwarded-for': '203.0.113.21' },
    });
    expect(checkPublicApiRateLimit(first, 'spoof-test', 1, 60_000).allowed).toBe(true);
    expect(checkPublicApiRateLimit(spoofed, 'spoof-test', 1, 60_000).allowed).toBe(false);
  });

  it('resets an expired client window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T00:00:00Z'));
    const request = new Request('https://app.example/api/search', {
      headers: { 'x-nf-client-connection-ip': '203.0.113.11' },
    });
    expect(checkPublicApiRateLimit(request, 'window-test', 1, 1000).allowed).toBe(true);
    expect(checkPublicApiRateLimit(request, 'window-test', 1, 1000).allowed).toBe(false);
    vi.advanceTimersByTime(1001);
    expect(checkPublicApiRateLimit(request, 'window-test', 1, 1000).allowed).toBe(true);
  });
});
