import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

describe('iPad Edition scoped offline service worker', () => {
  const script = readFileSync(resolve(process.cwd(), 'public/ipad-edition-sw.js'), 'utf8');

  function runWorker() {
    const handlers = new Map<string, (event: unknown) => void>();
    const fallback = new Response('Offline iPad Edition', { status: 200 });
    const match = vi.fn(async () => fallback);
    const add = vi.fn(async () => undefined);
    const cleanup = vi.fn(async () => true);
    const claims = vi.fn(async () => undefined);
    const network = vi.fn(async () => { throw new Error('offline'); });
    const caches = {
      open: vi.fn(async () => ({ add })),
      match,
      keys: vi.fn(async () => ['libretv-ipad-offline-v0', 'libretv-ipad-offline-v1', 'unrelated-cache']),
      delete: cleanup,
    };
    const scope = {
      location: { origin: 'https://example.test' },
      addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
      clients: { claim: claims },
    };
    vm.runInNewContext(script, { self: scope, caches, fetch: network, URL, Response });
    return { handlers, add, match, cleanup, claims, network };
  }

  it('prepares generic offline fallback and removes only prior edition versions', async () => {
    const w = runWorker();
    let pending: Promise<unknown> | undefined;
    w.handlers.get('install')?.({ waitUntil: (promise: Promise<unknown>) => { pending = promise; } });
    await pending;
    expect(w.add).toHaveBeenCalledWith('/ipad-edition-offline.html');

    w.handlers.get('activate')?.({ waitUntil: (promise: Promise<unknown>) => { pending = promise; } });
    await pending;
    expect(w.cleanup).toHaveBeenCalledWith('libretv-ipad-offline-v0');
    expect(w.cleanup).not.toHaveBeenCalledWith('unrelated-cache');
    expect(w.claims).toHaveBeenCalledOnce();
  });

  it('uses the static fallback only for offline edition navigations', async () => {
    const w = runWorker();
    let response: Promise<Response> | undefined;
    const respondWith = (promise: Promise<Response>) => { response = promise; };
    w.handlers.get('fetch')?.({
      request: { url: 'https://example.test/ipad-edition', mode: 'navigate', method: 'GET' },
      respondWith,
    });
    expect((await response)?.status).toBe(200);
    expect(w.network).toHaveBeenCalledOnce();
    expect(w.match).toHaveBeenCalledWith('/ipad-edition-offline.html', { cacheName: 'libretv-ipad-offline-v1' });
  });

  it('does not serve an unrelated cache entry when the edition fallback is missing', async () => {
    const w = runWorker();
    w.match.mockImplementation(async () => undefined as unknown as Response);
    let response: Promise<Response> | undefined;
    w.handlers.get('fetch')?.({
      request: { url: 'https://example.test/ipad-edition', mode: 'navigate', method: 'GET' },
      respondWith: (promise: Promise<Response>) => { response = promise; },
    });
    expect((await response)?.type).toBe('error');
    expect(w.match).toHaveBeenCalledWith('/ipad-edition-offline.html', { cacheName: 'libretv-ipad-offline-v1' });
  });

  it('uses the network response unchanged while online', async () => {
    const fallback = new Response('Offline fallback', { status: 200 });
    const networkResponse = new Response('Online document', { status: 200 });
    const handlers = new Map<string, (event: unknown) => void>();
    const caches = { match: vi.fn(async () => fallback) };
    const fetch = vi.fn(async () => networkResponse);
    vm.runInNewContext(script, {
      self: {
        location: { origin: 'https://example.test' },
        addEventListener: (name: string, handler: (event: unknown) => void) => handlers.set(name, handler),
      }, caches, fetch, URL, Response,
    });
    let response: Promise<Response> | undefined;
    handlers.get('fetch')?.({
      request: { url: 'https://example.test/ipad-edition/detail?id=123', mode: 'navigate', method: 'GET' },
      respondWith: (promise: Promise<Response>) => { response = promise; },
    });
    expect(await response).toBe(networkResponse);
    expect(caches.match).not.toHaveBeenCalled();
  });

  it('never intercepts streams, APIs, other routes, or cross-origin navigation', () => {
    const w = runWorker();
    const respondWith = vi.fn();
    const requests = [
      { url: 'https://example.test/api/status', mode: 'navigate', method: 'GET' },
      { url: 'https://example.test/ipad-edition/watch', mode: 'cors', method: 'GET' },
      { url: 'https://example.test/ipad-edition', mode: 'navigate', method: 'POST' },
      { url: 'https://other.example/ipad-edition', mode: 'navigate', method: 'GET' },
      { url: 'https://example.test/', mode: 'navigate', method: 'GET' },
    ];
    for (const request of requests) w.handlers.get('fetch')?.({ request, respondWith });
    expect(respondWith).not.toHaveBeenCalled();
    expect(w.network).not.toHaveBeenCalled();
  });
});
