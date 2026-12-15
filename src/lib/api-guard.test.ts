import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, signSession } from './auth';
import { guardPrivateFeatureRequest, guardRequest } from './api-guard';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('guardPrivateFeatureRequest', () => {
  it('does not require the website password in public preview when Collector credentials are absent', async () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    vi.stubEnv('PASSWORD', 'preview-password');
    vi.stubEnv('SCRAPLING_API_BASE', '');
    vi.stubEnv('SCRAPLING_API_TOKEN', '');

    const response = guardPrivateFeatureRequest(new Request('https://preview.example/api/resource-collector'));
    expect(response?.status).toBe(503);
    expect(response?.headers.get('Cache-Control')).toBe('no-store');
    await expect(response?.json()).resolves.toMatchObject({ code: 'COLLECTOR_NOT_CONFIGURED' });
  });

  it('requires a login session when normal authentication is enabled', () => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('PASSWORD', 'test-password');

    const response = guardPrivateFeatureRequest(new Request('https://app.example/api/resource-collector'));
    expect(response?.status).toBe(401);
  });

  it('allows a valid password-protected session', () => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('PASSWORD', 'test-password');
    const { token } = signSession();

    const response = guardPrivateFeatureRequest(new Request('https://app.example/api/resource-collector', {
      headers: { Cookie: `${SESSION_COOKIE}=${token}` },
    }));
    expect(response).toBeNull();
  });
  it('does not expose server-side Collector credentials through an unauthenticated public preview', async () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    vi.stubEnv('SCRAPLING_API_BASE', 'https://collector.example');
    vi.stubEnv('SCRAPLING_API_TOKEN', 'server-only-token');

    const response = guardPrivateFeatureRequest(new Request('https://preview.example/api/resource-collector'));
    expect(response?.status).toBe(503);
    await expect(response?.json()).resolves.toMatchObject({ code: 'COLLECTOR_NOT_CONFIGURED' });
  });

  it('allows only SeedHub read endpoints through a server-configured public Preview Collector', () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    vi.stubEnv('SCRAPLING_API_BASE', 'https://collector.example');
    vi.stubEnv('SCRAPLING_API_TOKEN', 'server-only-token');

    expect(guardPrivateFeatureRequest(new Request(
      'https://preview.example/api/resource-collector?action=seedhub-catalog&category=movies'
    ))).toBeNull();
    expect(guardPrivateFeatureRequest(new Request(
      'https://preview.example/api/resource-collector?action=seedhub-detail&url=https%3A%2F%2Fwww.seedhub.cc%2Fmovies%2F1%2F'
    ))).toBeNull();
    expect(guardPrivateFeatureRequest(new Request(
      'https://preview.example/api/resource-collector?action=jobs'
    ))?.status).toBe(503);
    expect(guardPrivateFeatureRequest(new Request(
      'https://preview.example/api/resource-collector',
      { method: 'POST' }
    ))?.status).toBe(503);
  });

  it('allows a public preview caller to provide its own browser-local Collector credentials', () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    vi.stubEnv('SCRAPLING_API_BASE', 'https://collector.example');
    vi.stubEnv('SCRAPLING_API_TOKEN', 'server-only-token');

    const response = guardPrivateFeatureRequest(new Request('https://preview.example/api/resource-collector', {
      headers: {
        'x-scrapling-api-base': 'https://my-collector.example',
        'x-scrapling-api-token': 'browser-local-token',
      },
    }));
    expect(response).toBeNull();
  });

});

describe('production public browsing mode', () => {
  it('allows only visitor-facing read and playback APIs without a password', () => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PASSWORD', '');

    for (const [method, path] of [
      ['GET', '/api/douban'],
      ['GET', '/api/hot-list'],
      ['GET', '/api/detail'],
      ['GET', '/api/source-list'],
      ['POST', '/api/search'],
      ['POST', '/api/source/test'],
      ['POST', '/api/source/test'],
    ] as const) {
      expect(guardRequest(new Request(`https://app.example${path}`, { method }))).toBeNull();
    }
  });

  it('keeps administration, source mutation and collector APIs protected', () => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PASSWORD', 'management-password');

    vi.stubEnv('PUBLIC_MEDIA_PROXY_HOSTS', 'media.example,cdn.example');
    expect(guardRequest(new Request('https://app.example/api/media-proxy?url=https%3A%2F%2Fedge.media.example%2Fmaster.m3u8'))).toBeNull();
    expect(guardRequest(new Request('https://app.example/api/live/stream?url=https%3A%2F%2Fcdn.example%2Flive.m3u8'))).toBeNull();
    expect(guardRequest(new Request('https://app.example/api/media-proxy?url=https%3A%2F%2Fevil.example%2Fmaster.m3u8'))?.status).toBe(401);
    expect(guardRequest(new Request('https://app.example/api/media-proxy?url=http%3A%2F%2Fmedia.example%2Fmaster.m3u8'))?.status).toBe(401);

    for (const [method, path] of [
      ['POST', '/api/publish'],
      ['POST', '/api/quality'],
      ['POST', '/api/ai-chat'],
      ['GET', '/api/resource-collector'],
    ] as const) {
      expect(guardRequest(new Request(`https://app.example${path}`, { method }))?.status).toBe(401);
    }
  });

  it('scoped public mode overrides the legacy Preview-wide bypass', () => {
    vi.stubEnv('AUTH_DISABLED', 'true');
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PASSWORD', 'management-password');

    expect(guardRequest(new Request('https://app.example/api/douban'))).toBeNull();
    expect(guardRequest(new Request('https://app.example/api/publish', { method: 'POST' }))?.status).toBe(401);
    expect(guardPrivateFeatureRequest(new Request('https://app.example/api/resource-collector?action=jobs'))?.status).toBe(401);
    expect(guardPrivateFeatureRequest(new Request('https://app.example/api/resource-collector?action=seedhub-catalog'))).toBeNull();
    expect(guardPrivateFeatureRequest(new Request('https://app.example/api/resource-collector', {
      headers: {
        'x-scrapling-api-base': 'https://my-collector.example',
        'x-scrapling-api-token': 'user-owned-token',
      },
    }))).toBeNull();
  });

  it('does not activate when the public-browse flag is absent', () => {
    vi.stubEnv('AUTH_DISABLED', 'false');
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'false');
    vi.stubEnv('PASSWORD', 'management-password');
    expect(guardRequest(new Request('https://app.example/api/douban'))?.status).toBe(401);
  });
});
