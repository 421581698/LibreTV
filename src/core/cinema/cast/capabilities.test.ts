import { describe, expect, it, vi } from 'vitest';
import { inspectCastCapabilities, UniversalCastSession } from './capabilities';
describe('Cinema Universal Cast fail-closed browser feature contract', () => {
  it('does not infer LAN discovery, Dolby output or Google Cast from Safari', () => {
    expect(inspectCastCapabilities({airplayPicker:()=>{}})).toEqual({
      airplay:true,remotePlayback:false,googleCast:false,dlna:false,miracast:false,
    });
    expect(inspectCastCapabilities({castFramework:{apiReady:true,available:true},
      lanBridge:{verified:true,discoveryAvailable:true}})).toMatchObject({
      googleCast:true,dlna:true,
    });
    expect(inspectCastCapabilities({lanBridge:{verified:false,discoveryAvailable:true}}).dlna).toBe(false);
  });
  it('sends remote actions only after verified session attach and ignores stale completion', async () => {
    const session = new UniversalCastSession();
    const play = vi.fn(async () => {});
    expect(await session.command(t => t.play())).toBe(false);
    session.attach({play,pause:play,seek:async()=>{},setVolume:async()=>{},disconnect:async()=>{}});
    expect(await session.command(t=>t.play())).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    await session.disconnect();
    expect(await session.command(t=>t.play())).toBe(false);
  });
});
