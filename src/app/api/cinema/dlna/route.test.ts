import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const access = 'a'.repeat(48);
const secret = 'b'.repeat(48);
const endpoint = 'https://bridge.example.org/api/cinema/dlna';
const url = 'https://preview.example.org/api/cinema/dlna';
const request = (body: Record<string, unknown>, options: { access?: string; origin?: string } = {}) =>
  new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: options.origin ?? 'https://preview.example.org',
      ...(options.access === undefined ? {} : { 'x-cinema-dlna-access': options.access }),
    },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.stubEnv('CINEMA_DLNA_ENABLED', 'true');
  vi.stubEnv('CINEMA_DLNA_BRIDGE_URL', endpoint);
  vi.stubEnv('CINEMA_DLNA_BRIDGE_TOKEN', secret);
  vi.stubEnv('CINEMA_DLNA_USER_ACCESS_KEY', access);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Cinema Stage 09 hosted DLNA gateway security', () => {
  it('never makes an unconfigured local-LAN bridge available', async () => {
    vi.stubEnv('CINEMA_DLNA_ENABLED', 'false');
    expect((await POST(request({ action: 'discover' }, { access }))).status).toBe(404);
    vi.stubEnv('CINEMA_DLNA_ENABLED', 'true');
    vi.stubEnv('CINEMA_DLNA_USER_ACCESS_KEY', secret);
    expect((await POST(request({ action: 'discover' }, { access }))).status).toBe(404);
  });
  it('requires a separate user access key; rejects cross-site actions', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    expect((await POST(request({ action: 'discover' }))).status).toBe(401);
    expect((await POST(request({ action: 'discover' }, { access: 'invalid' }))).status).toBe(401);
    expect((await POST(request({ action: 'discover' }, {
      access, origin: 'https://malicious.example.org',
    }))).status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('rejects credentialed and local-media sends before calling the bridge', async () => {
    const upstream = vi.fn();
    vi.stubGlobal('fetch', upstream);
    const input = { action: 'load', deviceId: 'television_1', position: 0,
      autoplay: true, mimeType: 'video/mp4' };
    expect((await POST(request({ ...input, url: 'https://192.168.1.4/movie.mp4' }, { access }))).status).toBe(400);
    expect((await POST(request({ ...input, url: 'https://cdn.example.org/movie.mp4?token=secret' }, { access }))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
  it('forwards validated commands only to the fixed operator upstream with a server-only token', async () => {
    const upstream = vi.fn(async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify([{ id: 'tv_1', name: 'Real TV' }]), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const answer = await POST(request({ action: 'discover' }, { access }));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual([{ id: 'tv_1', name: 'Real TV' }]);
    expect(upstream).toHaveBeenCalledTimes(1);
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe(endpoint);
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer ' + secret);
    expect((init.headers as Record<string, string>)['x-cinema-dlna-access']).toBeUndefined();
    expect(init.redirect).toBe('error');
  });
  it('bounds chunked user requests and upstream responses before JSON parsing', async () => {
    const upstream = vi.fn(async () => new Response('x'.repeat(70_000), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const huge = new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cinema-dlna-access': access },
      body: JSON.stringify({ action: 'discover', padding: 'y'.repeat(10_000) }),
    });
    expect((await POST(huge)).status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
    expect((await POST(request({ action: 'discover' }, { access }))).status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

});
