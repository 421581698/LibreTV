import {describe,it,expect} from 'vitest';
import {cinemaRequiredHeight,canPreserveCinemaRouteQuality} from './preference';
describe('strict route quality preservation',()=>{
 const now=100000;
 it('uses auto only when user explicitly selects auto',()=>{
  expect(cinemaRequiredHeight('auto')).toBe(0);
  expect(cinemaRequiredHeight('720')).toBe(680);
  expect(cinemaRequiredHeight('1080')).toBe(1000);
  expect(cinemaRequiredHeight('4k')).toBe(2000);
 });
 it('rejects unknown, stale, under-tier and over-tier manual candidates',()=>{
  const entry=(height:number,timestamp=now)=>({from:'play' as const,height,timestamp});
  expect(canPreserveCinemaRouteQuality('auto',undefined,now)).toBe(true);
  expect(canPreserveCinemaRouteQuality('720',entry(720),now)).toBe(true);
  expect(canPreserveCinemaRouteQuality('720',entry(1080),now)).toBe(false);
  expect(canPreserveCinemaRouteQuality('1080',undefined,now)).toBe(false);
  expect(canPreserveCinemaRouteQuality('1080',entry(720),now)).toBe(false);
  expect(canPreserveCinemaRouteQuality('1080',entry(1080),now)).toBe(true);
  expect(canPreserveCinemaRouteQuality('1080',entry(2160),now)).toBe(false);
  expect(canPreserveCinemaRouteQuality('4k',entry(1080),now)).toBe(false);
  expect(canPreserveCinemaRouteQuality('4k',entry(2160),now)).toBe(true);
  expect(canPreserveCinemaRouteQuality('4k',entry(2160,now-40*86400000),now)).toBe(false);
 });
});
