import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { armIpadDecodedStandbyHandoff, cancelIpadDecodedStandby, ipadDecodedStandbyReady, primeIpadDecodedStandby, releaseIpadDecodedStandbyOnRouteLeave, takeIpadDecodedStandby } from './decoded-standby';

const url = 'https://video.example/movie.mp4';
function fakeVideo() {
  const v = {
    error: null, readyState: 2, duration: 3600, currentTime: 0,
    videoWidth: 1920, videoHeight: 1080, muted: false, preload: '',
    playsInline: false, src: '', dataset: {} as Record<string,string>,
    style: {cssText:''},
    pause: vi.fn(), load: vi.fn(), remove: vi.fn(),
    play: vi.fn().mockResolvedValue(undefined),
    requestVideoFrameCallback: vi.fn((cb: (_now:number, data:{mediaTime:number})=>void) => {
      cb(0,{mediaTime:v.currentTime}); return 1;
    }),
    canPlayType: vi.fn(()=>'probably'), setAttribute: vi.fn(),
    removeAttribute: vi.fn(),
    addEventListener: vi.fn(), 
  };
  return v;
}
beforeEach(() => {
  vi.useFakeTimers({now:new Date('2026-12-02T00:00:00Z')});
  vi.stubGlobal('navigator',{connection:{saveData:false,effectiveType:'4g'}});
  vi.stubGlobal('document',{visibilityState:'visible',body:{appendChild:vi.fn()},createElement:vi.fn(()=>fakeVideo())});
});
afterEach(()=>{cancelIpadDecodedStandby();vi.unstubAllGlobals();vi.useRealTimers();});
describe('exact-decoded iPad alternative',()=>{
  it('requires a real native decoded frame and transfers the exact existing element',async()=>{
    expect(primeIpadDecodedStandby(url,123)).toBe(true);
    const v=vi.mocked(document.createElement).mock.results[0].value as ReturnType<typeof fakeVideo>;
    expect(ipadDecodedStandbyReady(url,123)).toBe(true);
    expect(ipadDecodedStandbyReady(url,140)).toBe(false);
    expect(takeIpadDecodedStandby('https://video.example/other.mp4')).toBeNull();
    expect(takeIpadDecodedStandby(url)).toBe(v);
    expect(v.dataset.libretvWarmUrl).toBe(url);
    expect(v.muted).toBe(false);
    expect(takeIpadDecodedStandby(url)).toBeNull();
  });
  it('keeps a committed decoded element across only one outgoing route cleanup',()=>{
    primeIpadDecodedStandby(url,123);
    expect(armIpadDecodedStandbyHandoff(url)).toBe(true);
    releaseIpadDecodedStandbyOnRouteLeave();
    expect(ipadDecodedStandbyReady(url,123)).toBe(true);
    releaseIpadDecodedStandbyOnRouteLeave();
    expect(ipadDecodedStandbyReady(url,123)).toBe(true);
    vi.advanceTimersByTime(45_000);
    expect(ipadDecodedStandbyReady(url,123)).toBe(false);
  });
  it('does not claim a warm frame if the browser provides no actual frame callback',()=>{
    const v=fakeVideo();
    v.requestVideoFrameCallback=vi.fn(()=>1);
    vi.stubGlobal('document',{visibilityState:'visible',body:{appendChild:vi.fn()},createElement:vi.fn(()=>v)});
    expect(primeIpadDecodedStandby(url,100)).toBe(true);
    expect(ipadDecodedStandbyReady(url,100)).toBe(false);
    vi.advanceTimersByTime(4_001);
    expect(v.pause).toHaveBeenCalled();
    expect(takeIpadDecodedStandby(url)).toBeNull();
  });
  it('releases standby after its bounded lifetime and prevents stale decoded claims',()=>{
    expect(primeIpadDecodedStandby(url,0)).toBe(true);
    vi.advanceTimersByTime(45_000);
    expect(ipadDecodedStandbyReady(url,0)).toBe(false);
    expect(takeIpadDecodedStandby(url)).toBeNull();
  });
  it('declines saving data or unsupported native decoding',()=>{
    vi.stubGlobal('navigator',{connection:{saveData:true}});
    expect(primeIpadDecodedStandby(url,0)).toBe(false);
    expect(document.createElement).not.toHaveBeenCalled();
  });
});
