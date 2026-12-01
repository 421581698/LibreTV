import { beforeEach, describe, expect, it } from 'vitest';
import { beginCinemaHandoff, cancelCinemaHandoff, confirmCinemaHandoff, getCinemaHandoffReport, peekCinemaHandoff } from './handoff-evidence';
const transport = {episodeKey:'backup:22:0',position:200,playbackRate:1.25,volume:0.4,muted:false,requiredHeight:1000};
beforeEach(cancelCinemaHandoff);
describe('one-second handoff EVIDENCE, not synthetic device proof',()=>{
  it('records a warm decoded frame within one second only with matching playback controls',()=>{
    expect(beginCinemaHandoff(transport,100)).toBe(true);
    expect(peekCinemaHandoff('different')).toBeNull();
    expect(confirmCinemaHandoff('different',{position:200,decodedWidth:1920,decodedHeight:1080,playbackRate:1.25,volume:.4,muted:false},500)).toBeNull();
    const report=confirmCinemaHandoff(transport.episodeKey,{position:201,decodedWidth:1920,decodedHeight:1080,playbackRate:1.25,volume:.4,muted:false},850);
    expect(report).toMatchObject({withinOneSecond:true,observedMs:750,qualityRetained:true,audioControlsRetained:true});
    expect(getCinemaHandoffReport()).toEqual(report);
  });
  it('never claims success if >1000ms, wrong frame or lost rate/volume/quality',()=>{
    const actual={position:200,decodedWidth:1920,decodedHeight:1080,playbackRate:1.25,volume:.4,muted:false};
    beginCinemaHandoff(transport,100);
    expect(confirmCinemaHandoff(transport.episodeKey,actual,1101)?.withinOneSecond).toBe(false);
    beginCinemaHandoff(transport,100);
    expect(confirmCinemaHandoff(transport.episodeKey,{...actual,position:250},200)?.withinOneSecond).toBe(false);
    beginCinemaHandoff(transport,100);
    expect(confirmCinemaHandoff(transport.episodeKey,{...actual,decodedHeight:720},200)?.withinOneSecond).toBe(false);
    beginCinemaHandoff(transport,100);
    expect(confirmCinemaHandoff(transport.episodeKey,{...actual,volume:1},200)?.withinOneSecond).toBe(false);
    beginCinemaHandoff(transport,100);
    expect(confirmCinemaHandoff(transport.episodeKey,{...actual,decodedWidth:0},200)?.withinOneSecond).toBe(false);
  });
});
