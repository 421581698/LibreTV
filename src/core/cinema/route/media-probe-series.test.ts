import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeCinemaMediaPoints, safeCinemaSampleUrl } from './media-probe-series';

afterEach(() => { vi.unstubAllGlobals(); });

describe('bounded multi-point discovery sampling', () => {
  it('does not fetch private or credential-bearing media', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    expect(safeCinemaSampleUrl('http://localhost/movie.mp4')).toBeUndefined();
    expect(safeCinemaSampleUrl('http://192.168.1.2/x.m3u8')).toBeUndefined();
    expect(safeCinemaSampleUrl('https://user:pass@video.example/a')).toBeUndefined();
    const result = await probeCinemaMediaPoints({ url: 'http://127.0.0.1/movie.mp4' });
    expect(result.status).toBe('unsupported');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('samples three independent MP4 ranges rather than relying on 64 KiB once', async () => {
    const fetcher = vi.fn(async (_input: URL, _init?: RequestInit) =>
      new Response(new Uint8Array(8192), { status: 206 }));
    vi.stubGlobal('fetch', fetcher);
    const result = await probeCinemaMediaPoints({ url: 'https://video.example/film.mp4' });
    expect(result).toMatchObject({ status: 'sampled', sampleCount: 3,
      mediaKind: 'range', decoded: false });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect((fetcher.mock.calls[0][1]?.headers as Record<string, string>).Range).toBe('bytes=0-65535');
    expect((fetcher.mock.calls[1][1]?.headers as Record<string, string>).Range).toBe('bytes=524288-589823');
  });

  it('stops after the first sample if the upstream ignores Range', async () => {
    const fetcher = vi.fn(async () => new Response(new Uint8Array(8192), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);
    const result = await probeCinemaMediaPoints({ url: 'https://video.example/film.mp4' });
    expect(result.sampleCount).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('samples three HLS fragments and treats declared 2160P as unverified', async () => {
    const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160,CODECS="hvc1"\nvideo.m3u8\n';
    const media = '#EXTM3U\n#EXTINF:4,\n0.ts\n#EXTINF:4,\n1.ts\n#EXTINF:4,\n2.ts\n';
    const fetcher = vi.fn(async (raw: URL) => {
      const pathname = new URL(raw.toString()).pathname;
      if (pathname === '/master.m3u8') return new Response(master);
      if (pathname === '/video.m3u8') return new Response(media);
      return new Response(new Uint8Array(8192));
    });
    vi.stubGlobal('fetch', fetcher);
    const result = await probeCinemaMediaPoints({ url: 'https://video.example/master.m3u8' });
    expect(result).toMatchObject({ status: 'sampled', mediaKind: 'hls',
      declaredHeight: 2160, declaredBitrateKbps: 8000, codec: 'hvc1',
      sampleCount: 3, decoded: false });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('keeps encrypted HLS unknown without requesting protected segments', async () => {
    const playlist = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="secret.key"\n#EXTINF:4,\n0.ts\n';
    const fetcher = vi.fn(async () => new Response(playlist));
    vi.stubGlobal('fetch', fetcher);
    const result = await probeCinemaMediaPoints({ url: 'https://video.example/encrypted.m3u8' });
    expect(result).toMatchObject({ status: 'manifest-only', sampleCount: 0, decoded: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
