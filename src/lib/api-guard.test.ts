import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE, signSession } from './auth';
import { guardPrivateFeatureRequest, guardRequest } from './api-guard';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('guardRequest — scoped public browsing (PR #123 port)', () => {
  it('allows anonymous read-only catalogue/playback APIs in public mode', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    for (const path of [
      '/api/detail',
      '/api/hot-list',
      '/api/bangumi/calendar',
      '/api/source-list',
      '/api/tmdb/configuration',
      '/api/tmdb/countries',
      '/api/tmdb/details',
      '/api/tmdb/discover',
      '/api/tmdb/match',
      '/api/tmdb/search',
      '/api/ipad-edition/trending',
      '/api/bangumi/subject',
    ]) {
      expect(guardRequest(new Request(`https://preview.example${path}`))).toBeNull();
    }
  });

  it('allows anonymous bounded search and probe POSTs in public mode', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PASSWORD', '');
    for (const path of ['/api/search', '/api/source/test', '/api/quality', '/api/live/probe']) {
      expect(guardRequest(new Request(`https://preview.example${path}`, { method: 'POST' }))).toBeNull();
    }
    // Costly/private AI and publishing routes must not inherit anonymous access.
    for (const path of ['/api/chat', '/api/tts', '/api/publish', '/api/resource-collector/health']) {
      expect(guardRequest(new Request(`https://preview.example${path}`, { method: 'POST' }))?.status).toBe(503);
    }
  });

  it('allows anonymous bounded search POST in public mode', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    expect(guardRequest(new Request('https://preview.example/api/search', { method: 'POST' }))).toBeNull();
  });

  it('allows anonymous media proxy only for approved HTTPS hosts', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PUBLIC_MEDIA_PROXY_HOSTS', 'image.tmdb.org,cdn.example.com');
    const allowed = new Request('https://preview.example/api/proxy?url=' + encodeURIComponent('https://image.tmdb.org/poster.jpg'));
    const denied = new Request('https://preview.example/api/proxy?url=' + encodeURIComponent('https://evil.example/track.ts'));
    const plainHttp = new Request('https://preview.example/api/proxy?url=' + encodeURIComponent('http://image.tmdb.org/track.ts'));
    expect(guardRequest(allowed)).toBeNull();
    expect(guardRequest(denied)?.status).toBe(503);
    expect(guardRequest(plainHttp)?.status).toBe(503);
  });

  it('keeps administrative APIs behind a session in public mode', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'true');
    vi.stubEnv('PASSWORD', 'admin-password');
    const publish = guardRequest(new Request('https://preview.example/api/publish'));
    expect(publish?.status).toBe(401);
  });

  it('keeps legacy AUTH_DISABLED behaviour when public mode is off', () => {
    vi.stubEnv('PUBLIC_BROWSE_MODE', 'false');
    vi.stubEnv('AUTH_DISABLED', 'true');
    expect(guardRequest(new Request('https://preview.example/api/publish'))).toBeNull();
  });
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
