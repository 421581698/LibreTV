import { describe,expect,it,vi } from 'vitest';
import { retryDeadline,TmdbRequestGate } from './tmdb-request-gate';

describe('TMDB conservative request backpressure',()=>{
  it('honors seconds and HTTP date without shortening long wait instructions',()=>{
    const now=Date.parse('2026-01-01T00:00:00Z');
    expect(retryDeadline('120',now)).toBe(now+120000);
    expect(retryDeadline('Thu, 01 Jan 2026 01:00:00 GMT',now)).toBe(now+3600000);
    expect(retryDeadline(null,now)).toBe(now+60000);
    expect(retryDeadline('invalid',now)).toBe(now+60000);
  });
  it('does not request upstream during a cooldown, then permits ordinary requests after expiry',async()=>{
    vi.useFakeTimers();
    try{
      const gate=new TmdbRequestGate('native');
      const send=vi.fn(async()=>new Response('{}',{status:429,headers:{'Retry-After':'90'}}));
      expect((await gate.request(send)).status).toBe(429);
      expect((await gate.request(send)).headers.get('retry-after')).toBe('90');
      expect(send).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(90001);
      const recover=vi.fn(async()=>new Response('{}',{status:200}));
      expect((await gate.request(recover)).status).toBe(200);
      expect(recover).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it('returns the actual default cooldown on the first 429 with no upstream header',async()=>{
    vi.useFakeTimers();
    try{
      const gate=new TmdbRequestGate('bridge');
      const send=vi.fn(async()=>new Response('{}',{status:429}));
      expect((await gate.request(send)).headers.get('retry-after')).toBe('60');
      expect((await gate.request(send)).headers.get('retry-after')).toBe('60');
      expect(send).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers();}
  });
  it('bounds concurrent starts and frees the slot on failure',async()=>{
    const gate=new TmdbRequestGate('bridge',1);
    let reject!:(error:Error)=>void;
    const first=gate.request(()=>new Promise<Response>((_,r)=>{reject=r;}));
    const send=vi.fn(async()=>new Response('{}',{status:200}));
    expect((await gate.request(send)).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    reject(new Error('offline'));
    await expect(first).rejects.toThrow('offline');
    expect((await gate.request(send)).status).toBe(200);
  });
});
