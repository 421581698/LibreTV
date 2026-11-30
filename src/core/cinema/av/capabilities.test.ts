import { describe, expect, it } from 'vitest';
import { inspectCinemaAvCapabilities } from './capabilities';
describe('Cinema AV evidence gates',()=>{
  it('does not infer Dolby output from codec support or decoded 4K',()=>{
    const result=inspectCinemaAvCapabilities(()=> 'probably',{width:3840,height:2160},true);
    expect(result.hevc).toBe('probably');expect(result.av1).toBe('probably');
    expect(result.dolbyVisionOutput).toBe('unverified');
    expect(result.dolbyAtmosOutput).toBe('unverified');
    expect(result.dolbyAudioOutput).toBe('unverified');
  });
});
