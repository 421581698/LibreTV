import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHlsLoader } from './hls-loader';
import { readCachedSegment } from './video-cache';
import { takeStartupSegment } from '@/core/playback/startup-segment-cache';

vi.mock('./video-cache', () => ({
  buildSegmentCacheKey: (url: string) => url,
  readCachedSegment: vi.fn().mockResolvedValue(null),
  touchMeta: vi.fn(),
}));
vi.mock('@/core/playback/startup-segment-cache', () => ({ takeStartupSegment: vi.fn(), awaitStartupSegment: vi.fn().mockResolvedValue(null) }));

const networkLoad = vi.fn();
class FakeNetworkLoader {
  stats = { loading: { start: 0, first: 0, end: 0 }, total: 0, loaded: 0 };
  constructor(_config: unknown) { /* test-only network transport */ }
  load(context: unknown, config: unknown, callbacks: unknown) {
    networkLoad(context, config, callbacks);
  }
  abort() {}
  destroy() {}
}
const FakeHls = { DefaultConfig: { loader: FakeNetworkLoader } };

beforeEach(() => {
  vi.stubGlobal('window', { location: { pathname: '/ipad-edition/watch' } });
  vi.mocked(takeStartupSegment).mockReset();
  vi.mocked(readCachedSegment).mockReset().mockResolvedValue(null);
  networkLoad.mockReset();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('V4 hls.js startup segment handoff', () => {
  it('reuses exact prebuffered bytes without a network request or persistent cache read', () => {
    const fragment = 'https://video.example/seg.ts';
    vi.mocked(takeStartupSegment).mockReturnValue({ data: new Uint8Array([11, 12]).buffer, costMs: 53 });
    const Loader = createHlsLoader(FakeHls as never);
    const instance = new Loader({});
    const onSuccess = vi.fn();
    instance.load({ type: 'fragment', url: fragment }, {}, { onSuccess });
    expect(takeStartupSegment).toHaveBeenCalledWith(fragment);
    expect(readCachedSegment).not.toHaveBeenCalled();
    expect(networkLoad).not.toHaveBeenCalled();
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onSuccess.mock.calls[0][0].data.byteLength).toBe(2);
    expect(instance.stats.loading.end - instance.stats.loading.start).toBe(53);
  });

  it('does not expose the iPad startup buffer to the shared non-iPad player', async () => {
    vi.stubGlobal('window', { location: { pathname: '/watch' } });
    const Loader = createHlsLoader(FakeHls as never);
    const instance = new Loader({});
    instance.load({ type: 'fragment', url: 'https://video.example/seg.ts' }, {}, { onSuccess: vi.fn() });
    await vi.waitFor(() => expect(networkLoad).toHaveBeenCalledTimes(1));
    expect(takeStartupSegment).not.toHaveBeenCalled();
  });
});
