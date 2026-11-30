import { describe, expect, it, vi } from 'vitest';
import {
  createVerifiedDlnaBridge, validateDlnaBridgeConfiguration,
} from './dlna-bridge';
const CONFIG = { verified: true, origin: 'https://preview.example.org',
  endpoint: 'https://preview.example.org/api/cinema/dlna', accessToken: 'a'.repeat(48) };
const STATE = { connected: true, deviceId: 'livingroom-1', playing: true,
  position: 100, duration: 300, volume: 0.45 };
const response = (value: unknown) => new Response(JSON.stringify(value), {
  status: 200, headers: { 'content-type': 'application/json' },
});

describe('Cinema Stage 09 DLNA bridge fail-closed client', () => {
  it('only accepts verified same-origin HTTPS path', () => {
    expect(validateDlnaBridgeConfiguration(CONFIG)?.pathname).toBe('/api/cinema/dlna');
    for (const endpoint of [
      'https://attacker.example/api/cinema/dlna',
      'http://preview.example.org/api/cinema/dlna',
      'https://preview.example.org/api/proxy',
      'https://preview.example.org/api/cinema/dlna?url=secret',
    ]) expect(createVerifiedDlnaBridge({ ...CONFIG, endpoint })).toBeNull();
    expect(createVerifiedDlnaBridge({ ...CONFIG, verified: false })).toBeNull();
  });
  it('discovers device IDs from the verified bridge, not fabricated browser SSDP', async () => {
    const fetcher = vi.fn(async () => response([
      { id: 'livingroom-1', name: 'Living Room', manufacturer: 'Verified TV' },
    ]));
    const bridge = createVerifiedDlnaBridge(CONFIG, fetcher as typeof fetch)!;
    expect(await bridge.discover()).toEqual([
      { id: 'livingroom-1', name: 'Living Room', manufacturer: 'Verified TV' },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CONFIG.endpoint);
    expect(init.credentials).toBe('same-origin');
    expect(init.redirect).toBe('error');
    expect((init.headers as Record<string, string>)['X-Cinema-Dlna-Access']).toBe(CONFIG.accessToken);
  });
  it('passes only credential-free media and bounded remote commands', async () => {
    const fetcher = vi.fn(async () => response(STATE));
    const bridge = createVerifiedDlnaBridge(CONFIG, fetcher as typeof fetch)!;
    const media = { url: 'https://cdn.example.org/movie.mp4', mimeType: 'video/mp4' as const };
    expect(await bridge.load('livingroom-1', media, 42, true)).toEqual(STATE);
    expect(await bridge.control('livingroom-1', 'seek', 90)).toEqual(STATE);
    expect(await bridge.status('livingroom-1')).toEqual(STATE);
    await expect(bridge.load('livingroom-1',
      { url: 'https://cdn.example.org/movie.mp4?token=secret', mimeType: 'video/mp4' }, 1, true))
      .rejects.toThrow('Unsafe');
    await expect(bridge.control('livingroom-1', 'volume', 100)).rejects.toThrow('Invalid');
    await expect(bridge.load('invalid id', media, 0, true)).rejects.toThrow('Invalid');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('rejects fake, duplicate, oversized or invalid state from a bridge', async () => {
    const fake = createVerifiedDlnaBridge(CONFIG,
      vi.fn(async () => response([{ id: 'fake', name: 'A' }, { id: 'fake', name: 'B' }])) as typeof fetch)!;
    await expect(fake.discover()).rejects.toThrow('Invalid');
    const invalidState = createVerifiedDlnaBridge(CONFIG,
      vi.fn(async () => response({ connected: true, deviceId: 42, playing: 'yes' })) as typeof fetch)!;
    await expect(invalidState.status('livingroom-1')).rejects.toThrow('Invalid');
    const oversized = createVerifiedDlnaBridge(CONFIG,
      vi.fn(async () => response('x'.repeat(65537))) as typeof fetch)!;
    await expect(oversized.discover()).rejects.toThrow('too large');
  });
});
