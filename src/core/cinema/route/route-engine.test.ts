import {describe,it,expect,vi} from 'vitest';
import {rankCinemaRoutes} from './ranking';
import {registerCinemaRoutes} from './registry';
import {maySwitchCinemaRoute} from './guard';
import {CinemaRouteEvidenceCache} from './cache';
import {probeCinemaMedia} from './media-probe';
const now=100_000;
const sample=(props:Record<string,number>={})=>({
 sampleCount:3,playedSeconds:300,lastSampleAt:now,stallsPerHour:0,
 fatalErrorsPerHour:0,throughputKbpsAvg:20000,mediaBitrateKbpsAvg:8000,
 heightMax:1080,startupMsAvg:900,recoveryCount:0,...props,
});
describe('Cinema Route Engine V3.0.3',()=>{
 it('uses real playback stability and never equates API latency with playback',()=>{
  const candidates=[{sourceKey:'poor',vodId:'1',apiVerified:true},
    {sourceKey:'stable',vodId:'1',apiVerified:true},
    {sourceKey:'unknown',vodId:'1',apiVerified:true}];
  const ranked=rankCinemaRoutes(candidates,{sourceHealth:{
   poor:sample({stallsPerHour:11,fatalErrorsPerHour:3,throughputKbpsAvg:2000}),
   stable:sample()},resourceHealth:{},qualityMap:{}},{minimumHeight:1080},now);
  // A known bandwidth bottleneck must rank after a yet-unmeasured provider.
  expect(ranked.map(x=>x.candidate.sourceKey)).toEqual(['stable','unknown','poor']);
  expect(ranked[1].score).toBeNull();
  expect(ranked[2].score).not.toBeNull();
 });
 it('protects a manual 1080p preference from known lower resolution',()=>{
  const ranked=rankCinemaRoutes([
   {sourceKey:'low',vodId:'1',apiVerified:true},
   {sourceKey:'high',vodId:'1',apiVerified:true},
   {sourceKey:'unknown',vodId:'1',apiVerified:true}],
   {sourceHealth:{low:sample({heightMax:720}),high:sample()},
    resourceHealth:{},qualityMap:{'low:1':{from:'play',height:720,timestamp:now},
      'high:1':{from:'play',height:1080,timestamp:now}}},{minimumHeight:1080},now);
  expect(ranked.map(x=>x.candidate.sourceKey)).toEqual(['high','unknown','low']);
  expect(ranked[2].compatibility).toBe('insufficient');
 });
 it('does not promote future-dated or invalid quality evidence',()=>{
  const candidates=[{sourceKey:'future',vodId:'1'},{sourceKey:'invalid',vodId:'1'},{sourceKey:'valid',vodId:'1'}];
  const ranked=rankCinemaRoutes(candidates,{sourceHealth:{},resourceHealth:{},qualityMap:{
   'future:1':{from:'play',height:2160,timestamp:now+1},
   'invalid:1':{from:'play',height:2160,timestamp:NaN},
   'valid:1':{from:'play',height:1080,timestamp:now}}},{minimumHeight:1080},now);
  expect(ranked.map(x=>x.candidate.sourceKey)).toEqual(['valid','future','invalid']);
  expect(ranked.map(x=>x.compatibility)).toEqual(['supported','unknown','unknown']);
 });
 it('never fabricates Dolby from playlist declared quality',()=>{
  const result=rankCinemaRoutes([{sourceKey:'a',vodId:'1'}],
   {sourceHealth:{},resourceHealth:{},qualityMap:{'a:1':{height:2160,from:'probe',timestamp:now}}},
   {minimumHeight:2160,requireDolby:true},now);
  expect(result[0].compatibility).toBe('unknown');
  expect(result[0].score).toBeNull();
 });
 it('deduplicates exact media identity and requires an explicit user switch',()=>{
  const same={sourceKey:'s',resourceId:'1',episodeIndex:0,label:'S',enabled:true};
  expect(registerCinemaRoutes([same,same])).toHaveLength(1);
  const request={cause:'stall' as const,from:'a',to:'b',sourceVerified:true,
    episodeVerified:true,qualityCompatible:true};
  expect(maySwitchCinemaRoute(request)).toBe(false);
  expect(maySwitchCinemaRoute({...request,cause:'user'})).toBe(true);
  expect(maySwitchCinemaRoute({...request,cause:'user',qualityCompatible:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,cause:'user',episodeVerified:false})).toBe(false);
 });
 it('requires explicit authorization and a ready exact-title standby for failure-driven recovery',()=>{
  const verified={cause:'stall' as const,from:'provider-a',to:'provider-b',
    sourceVerified:true,episodeVerified:true,qualityCompatible:true,
    automaticRecoveryEnabled:true,standbyReady:true,titleVerified:true,destinationAuthorized:true};
  expect(maySwitchCinemaRoute(verified)).toBe(true);
  expect(maySwitchCinemaRoute({...verified,cause:'error'})).toBe(true);
  expect(maySwitchCinemaRoute({...verified,cause:'automatic'})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,cause:'probe'})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,standbyReady:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,automaticRecoveryEnabled:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,titleVerified:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,destinationAuthorized:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,episodeVerified:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,qualityCompatible:false})).toBe(false);
  expect(maySwitchCinemaRoute({...verified,to:'provider-a'})).toBe(false);
 });
 it('permits bounded cold fallback only after a confirmed media segment, never as warm standby',()=>{
  const request={cause:'error' as const,from:'a',to:'b',sourceVerified:true,
    episodeVerified:true,qualityCompatible:true,automaticRecoveryEnabled:true,
    titleVerified:true,destinationAuthorized:true,coldRecoveryApproved:true,segmentVerified:true};
  expect(maySwitchCinemaRoute(request)).toBe(true);
  expect(maySwitchCinemaRoute({...request,segmentVerified:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,coldRecoveryApproved:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,automaticRecoveryEnabled:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,titleVerified:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,destinationAuthorized:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,episodeVerified:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,qualityCompatible:false})).toBe(false);
  expect(maySwitchCinemaRoute({...request,cause:'startup'})).toBe(false);
 });
 it('expires and bounds in-memory cache',()=>{
  const cache=new CinemaRouteEvidenceCache<number>(20,1);
  cache.set('a',1,0);expect(cache.get('a',10)).toBe(1);
  cache.set('b',2,10);expect(cache.get('a',10)).toBeUndefined();
  expect(cache.get('b',31)).toBeUndefined();
 });
 it('never fetches an already cancelled media probe',async()=>{
  const controller=new AbortController();
  controller.abort();
  const fetchSpy=vi.spyOn(globalThis,'fetch').mockRejectedValue(new Error('unexpected fetch'));
  try{
   const result=await probeCinemaMedia({url:'https://video.example/a.m3u8',userInitiated:true,playbackActive:false,signal:controller.signal});
   expect(result.status).toBe('failed');
   expect(fetchSpy).not.toHaveBeenCalled();
  }finally{fetchSpy.mockRestore();}
 });
 it('never probes in background, while playing or to local addresses',async()=>{
  const input={url:'https://video.example/a.m3u8',userInitiated:true,playbackActive:true};
  expect((await probeCinemaMedia(input)).status).toBe('busy');
  expect((await probeCinemaMedia({...input,userInitiated:false,playbackActive:false})).status).toBe('busy');
  expect((await probeCinemaMedia({...input,url:'http://127.0.0.1',playbackActive:false})).status).toBe('unsupported');
 });
});
