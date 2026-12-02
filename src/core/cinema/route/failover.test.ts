import { describe, expect, it } from 'vitest';
import { planCinemaColdFailover, type CinemaColdFailoverInput } from './failover';
import type { VerifiedIpadResource } from '@/core/resource/coordinator';

const candidate = {
  source: { key: 'backup', name: 'Backup', url: 'https://backup.example/api' },
  item: { sourceKey: 'backup', vodId: '22', name: 'Movie' },
  episodeCount: 1, episodeIndex: 0, segmentVerified: true,
  detail: { episodes: ['https://backup.example/video.m3u8'] },
} as unknown as VerifiedIpadResource;
const input = (): CinemaColdFailoverInput => ({
  candidate, sourceKey: 'primary', vodId: '11', currentIndex: 0,
  catalogueId: 'tmdb:movie:123', title: 'Movie',
  identityVerified: true, destinationAuthorized: true,
  preference: 'auto', position: 456.78,
  query: new URLSearchParams('identityTitle=Movie'),
});
describe('Cinema failure-only provider handoff', () => {
  it('preserves exact media identity, episode, and playback position without changing quality', () => {
    const planned = planCinemaColdFailover(input());
    expect(planned?.targetKey).toBe('backup:22');
    const url = new URL(planned!.href, 'https://app.example');
    expect(url.pathname).toBe('/ipad-edition/watch');
    expect(url.searchParams.get('index')).toBe('0');
    expect(url.searchParams.get('position')).toBe('456');
    expect(url.searchParams.get('mediaId')).toBe('tmdb:movie:123');
    expect(url.searchParams.get('identityTitle')).toBe('Movie');
  });
  it('never changes provider without a confirmed real media segment or authorization', () => {
    expect(planCinemaColdFailover({ ...input(), candidate: {...candidate, segmentVerified: false} })).toBeNull();
    expect(planCinemaColdFailover({ ...input(), destinationAuthorized: false })).toBeNull();
    expect(planCinemaColdFailover({ ...input(), identityVerified: false })).toBeNull();
    expect(planCinemaColdFailover({ ...input(), currentIndex: 1 })).toBeNull();
  });
  it('refuses unknown manual 4K and 1080P quality instead of silently downgrading', () => {
    expect(planCinemaColdFailover({ ...input(), preference: '4k' })).toBeNull();
    expect(planCinemaColdFailover({ ...input(), preference: '1080' })).toBeNull();
    expect(planCinemaColdFailover({ ...input(), preference: '1080',
      quality: {from:'play',height:1080,timestamp:Date.now()} })).not.toBeNull();
  });
  it('rejects ambiguous series labels and prevents provider ping-pong', () => {
    const series = {...candidate,episodeCount:2,episodeIndex:1,
      detail:{episodes:['https://backup.example/1.m3u8','https://backup.example/2.m3u8'],
        episodeItems:[{title:'第一集',url:'https://backup.example/1.m3u8'},{title:'第二集',url:'https://backup.example/2.m3u8'}]} } as VerifiedIpadResource;
    expect(planCinemaColdFailover({...input(),candidate:series,currentIndex:1})).toBeNull();
    expect(planCinemaColdFailover({...input(),candidate:series,currentIndex:1,currentEpisodeLabel:'第二集'})).not.toBeNull();
    expect(planCinemaColdFailover({...input(),query:new URLSearchParams('failoverTried=%5B%22backup%3A22%22%5D')})).toBeNull();
    expect(planCinemaColdFailover({...input(),query:new URLSearchParams('failoverTried=%5B%22a%22%2C%22b%22%5D')})).toBeNull();
  });
});
