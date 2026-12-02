import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/client-api';
import { findVerifiedIpadResource } from '@/core/resource/coordinator';
import { planCinemaColdFailover } from './failover';
import { armIpadDecodedStandbyHandoff, cancelIpadDecodedStandby,
  ipadDecodedStandbyReady, primeIpadDecodedStandby,
  releaseIpadDecodedStandbyOnRouteLeave, takeIpadDecodedStandby } from '@/core/playback/decoded-standby';
import { beginCinemaHandoff, cancelCinemaHandoff, confirmCinemaHandoff } from '@/core/playback/handoff-evidence';

const url = 'https://backup.example/film.mp4';
const selectedBackup = {key:'backup',name:'Backup',url:'https://backup.example/api'};
function nativeVideo() {
  const video = {
    error:null, readyState:3, videoWidth:1920,videoHeight:1080,
    duration:500,currentTime:0,playbackRate:1,defaultPlaybackRate:1,
    volume:1,muted:false,preload:'',playsInline:false,src:'',
    dataset:{} as Record<string,string>,style:{cssText:''},
    load:vi.fn(),pause:vi.fn(),remove:vi.fn(),
    play:vi.fn().mockResolvedValue(undefined),
    canPlayType:vi.fn(()=>'probably'),
    setAttribute:vi.fn(),removeAttribute:vi.fn(),addEventListener:vi.fn(),
    requestVideoFrameCallback:vi.fn((callback:(_now:number,frame:{mediaTime:number})=>void)=>{
      callback(0,{mediaTime:video.currentTime});return 1;
    }),
  };
  return video;
}
beforeEach(()=>{
  vi.stubGlobal('navigator',{connection:{saveData:false,effectiveType:'4g'}});
  vi.stubGlobal('document',{
    visibilityState:'visible',body:{appendChild:vi.fn()},createElement:vi.fn(()=>nativeVideo()),
  });
});
afterEach(()=>{
  cancelIpadDecodedStandby();
  cancelCinemaHandoff();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('isolated multi-provider failover orchestration regression',()=>{
  it('flows from CMS identity + real-segment evidence to one decoded standby, route and frame receipt',async()=>{
    vi.spyOn(api,'search').mockResolvedValue({
      list:[{sourceKey:'backup',sourceName:'Backup',vodId:'22',name:'Verified Movie',year:'2026'}],
      failures:[],
    } as never);
    vi.spyOn(api,'detail').mockResolvedValue({
      videoInfo:{title:'Verified Movie',year:'2026',typeName:'电影'},
      episodes:[url],
    } as never);
    vi.spyOn(api,'liveProbe').mockResolvedValue({
      results:[{url,ok:true,level:'segment',status:206}],
    } as never);
    const candidate=await findVerifiedIpadResource({
      expected:{titles:['Verified Movie'],year:'2026',type:'movie'},
      sources:[selectedBackup],yellowFilter:false,signal:new AbortController().signal,
      strictIdentity:true,maxDetails:2,requiredEpisodeCount:1,
    });
    expect(candidate?.segmentVerified).toBe(true);
    const input={
      candidate:candidate!,sourceKey:'primary',vodId:'11',currentIndex:0,
      catalogueId:'tmdb:movie:100',title:'Verified Movie',
      identityVerified:true,destinationAuthorized:true,preference:'auto' as const,
      position:35.5,query:new URLSearchParams('identityTitle=Verified%20Movie'),
    };
    const plan=planCinemaColdFailover(input);
    expect(plan?.href).toContain('position=35');
    expect(primeIpadDecodedStandby(url,35.5)).toBe(true);
    expect(ipadDecodedStandbyReady(url,35.5)).toBe(true);
    expect(armIpadDecodedStandbyHandoff(url)).toBe(true);
    releaseIpadDecodedStandbyOnRouteLeave();
    expect(beginCinemaHandoff({
      episodeKey:'backup:22:0',position:35.5,playbackRate:1.25,
      volume:0.4,muted:false,requiredHeight:0,
    },100)).toBe(true);
    const transferred=takeIpadDecodedStandby(url);
    expect(transferred?.dataset.libretvWarmUrl).toBe(url);
    expect(document.createElement).toHaveBeenCalledTimes(1);
    const receipt=confirmCinemaHandoff('backup:22:0',{
      position:35.6,decodedWidth:transferred!.videoWidth,
      decodedHeight:transferred!.videoHeight,
      playbackRate:1.25,volume:0.4,muted:false,
    },900);
    expect(receipt).toMatchObject({
      observedMs:800,withinOneSecond:true,playheadContinuous:true,
      qualityRetained:true,audioControlsRetained:true,
    });
  });
  it('never prepares unknown or incompatible identities for autoplay',async()=>{
    vi.spyOn(api,'search').mockResolvedValue({
      list:[{sourceKey:'backup',sourceName:'Backup',vodId:'wrong',name:'Verified Movie',year:'2024'}],
      failures:[],
    } as never);
    vi.spyOn(api,'detail').mockResolvedValue({
      videoInfo:{title:'Verified Movie',year:'2024',typeName:'电影'},episodes:[url],
    } as never);
    const probe = vi.spyOn(api,'liveProbe').mockResolvedValue({results:[]} as never);
    const result=await findVerifiedIpadResource({
      expected:{titles:['Verified Movie'],year:'2026',type:'movie'},sources:[selectedBackup],
      yellowFilter:false,signal:new AbortController().signal,strictIdentity:true,
    });
    expect(result).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
    expect(document.createElement).not.toHaveBeenCalled();
  });
});
