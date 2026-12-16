import { describe, expect, it, vi } from 'vitest';
import { assertMetadataIdentity, loadDetail, MetadataHttpError } from './detail-cache';

describe('detail identity and bounded recovery',()=>{
  it('coalesces only exact identities, preserves good records during outages, refuses identity mismatch and 404',async()=>{
    vi.useFakeTimers();
    try{
      const load=vi.fn(async()=>({data:{id:123,title:'verified'}}));
      const key='detail-test:tmdb:movie:123';
      const results=await Promise.all([loadDetail(key,1000,load),loadDetail(key,1000,load)]);
      expect(load).toHaveBeenCalledTimes(1);
      expect(results[0].data).toEqual(results[1].data);
      await loadDetail('detail-test:bangumi:123',1000,load);
      await loadDetail('detail-test:tmdb:tv:123',1000,load);
      expect(load).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(1001);
      expect((await loadDetail(key,1000,async()=>{throw new MetadataHttpError(503,'TEMPORARY');})).stale).toBe(true);
      expect((await loadDetail(key,1000,async()=>({data:{id:123,title:'base'},partial:true}))).data.title).toBe('verified');
      await expect(loadDetail(key,1000,async()=>{throw new MetadataHttpError(404,'NOT_FOUND');})).rejects.toThrow('NOT_FOUND');
      await expect(loadDetail(key,1000,async()=>{assertMetadataIdentity({id:124,title:'wrong'},'123',['title']);return {data:{}};})).rejects.toThrow('METADATA_IDENTITY_MISMATCH');
    }finally{vi.useRealTimers();}
  });
});
