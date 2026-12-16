import { afterEach, describe, expect, it, vi } from 'vitest';
import { tmdbImageIdentity, observePosterCandidate, preferObservedPosterPath } from './image-registry';
import { publicTmdbImageCacheHeaders } from './image-cache-policy';

const image = 'https://image.tmdb.org/t/p/w1280/PosterV2.jpg';
const proxy = '/api/media-proxy?url=' + encodeURIComponent(image);
const response = (headers: Record<string,string> = {}, status=200) => new Response('fixture', { status, headers: { 'Content-Type':'image/jpeg', 'Cache-Control':'public, max-age=7200', ...headers } });
const request = (headers: Record<string,string> = {}) => new Request('https://example.test'+proxy, {headers});
const policy = (overrides: Partial<Parameters<typeof publicTmdbImageCacheHeaders>[0]> = {}) => publicTmdbImageCacheHeaders({ publicBrowse:true, request:request(), targetUrl:image, finalUrl:image, response:response(), ...overrides });

describe('Poster Engine V2 resource and cache policy', () => {
  afterEach(() => vi.useRealTimers());
  it('uses exact version/rendition identities and never indexes signed or unrelated sources', () => {
    expect(tmdbImageIdentity(image)?.rendition).toBe('w1280');
    expect(tmdbImageIdentity(image)?.key).not.toEqual(tmdbImageIdentity(image.replace('w1280','original'))?.key);
    expect(tmdbImageIdentity(image+'?token=private')).toBeUndefined();
    expect(tmdbImageIdentity('https://example.test/poster.jpg')).toBeUndefined();
  });
  it('preserves original cache restrictions and sets bounded public image CDN policy', () => {
    expect(policy()?.['Netlify-CDN-Cache-Control']).toBe('public, durable, max-age=3600, no-transform');
    expect(policy({response:response({'Cache-Control':'public, max-age=100',age:'40'})})?.['Cache-Control']).toBe('public, max-age=60, no-transform');
  });
  it('does not share private, partial, credentialed, failed, expired or non-raster responses', () => {
    for (const item of [
      {publicBrowse:false},
      {request:request({cookie:'session=test'})},
      {request:request({authorization:'Bearer test'})},
      {request:request({range:'bytes=0-1'})},
      {response:response({'Cache-Control':'private, max-age=300'})},
      {response:response({'Cache-Control':'public, no-store, max-age=300'})},
      {response:response({'Cache-Control':'public, max-age=100',age:'100'})},
      {response:response({'set-cookie':'session=test'})},
      {response:response({vary:'Cookie'})},
      {response:response({'content-type':'text/html'})},
      {response:response({},206)},
      {response:response({},404)},
      {finalUrl:image.replace('w1280','original')},
    ]) expect(policy(item)).toBeUndefined();
  });
  it('prefers a recently successful identical route only after an observed direct failure', () => {
    vi.useFakeTimers();
    observePosterCandidate(image,{ok:false});
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([image,proxy]);
    observePosterCandidate(proxy,{ok:true,width:1280,height:720});
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([proxy,image]);
    expect(preferObservedPosterPath([image,proxy],'direct')).toEqual([image,proxy]);
    expect(preferObservedPosterPath([image,proxy],'custom')).toEqual([image,proxy]);
    vi.advanceTimersByTime(5*60_000+1);
    expect(preferObservedPosterPath([image,proxy],'proxy')).toEqual([image,proxy]);
  });
});
