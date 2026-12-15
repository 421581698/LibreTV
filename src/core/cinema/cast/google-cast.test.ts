import { describe, it, expect } from 'vitest';
import { resolvePublicCastMedia } from './google-cast';
describe('Google Cast direct-media fail-closed policy', () => {
  it('only transfers public credential-free supported media', () => {
    expect(resolvePublicCastMedia('https://cdn.example.org/movie/1080p.m3u8')?.mimeType).toBe('application/x-mpegURL');
    expect(resolvePublicCastMedia('https://cdn.example.org/movie.mp4')?.mimeType).toBe('video/mp4');
    expect(resolvePublicCastMedia('https://cdn.example.org/movie.webm')?.mimeType).toBe('video/webm');
  });
  it('rejects internal, signed, credentialed, relative and unsupported inputs', () => {
    for (const url of [
      'http://cdn.example.org/a.m3u8',
      'https://192.168.1.4/a.m3u8',
      'https://172.16.3.4/a.m3u8',
      'https://100.64.2.3/a.mp4',
      'https://localhost/a.mp4',
      'https://tv.local/a.mp4',
      'https://user:password@cdn.example.org/a.mp4',
      'https://cdn.example.org/a.m3u8?token=secret',
      'https://cdn.example.org/a.m3u8?signature=signed',
      '/api/media-proxy?url=https://cdn.example.org/a.mp4',
      'https://cdn.example.org/api/video?id=1',
      'javascript:alert(1)',
    ]) expect(resolvePublicCastMedia(url)).toBeNull();
  });
});
