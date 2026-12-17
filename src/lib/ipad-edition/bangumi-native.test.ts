import {describe,expect,it} from 'vitest';
import {normalizeBangumiPart,nativeVoiceCast} from './bangumi-native';
describe('native Bangumi identity',()=>{
  it('retains real voice actor roles and merges the same actor without TMDB inference',()=>{
    const c=normalizeBangumiPart([{id:10,name:'角色甲',actors:[{id:23,name:'配音员'}]},{id:11,name:'角色乙',actors:[{id:23,name:'配音员'}]}],'characters',42);
    expect(nativeVoiceCast(c.items)).toEqual([{id:23,name:'配音员',imageUrl:undefined,role:'角色甲、角色乙'}]);
    expect(c.subjectId).toBe(42);
  });
  it('rejects unrelated episodes and non-video relations',()=>{
    expect(normalizeBangumiPart({total:2,data:[{id:1,type:0,name:'第一集',subject_id:42,sort:1},{id:2,type:0,name:'错误作品',subject_id:43}]},'episodes',42).items.map(x=>x.id)).toEqual([1]);
    expect(normalizeBangumiPart([{id:42,type:2,name:'自身'},{id:43,type:2,name:'续集'},{id:44,type:1,name:'书'}],'relations',42).items.map(x=>x.id)).toEqual([43]);
    expect(()=>normalizeBangumiPart({error:'bad'},'characters',42)).toThrow('BANGUMI_INVALID_PAYLOAD');
  });
});

it('paginates beyond 100 using upstream offsets and stops at total',()=>{
 const data=Array.from({length:100},(_,i)=>({id:i+1,type:0,name:'episode',subject_id:42}));
 expect(normalizeBangumiPart({total:201,data},'episodes',42).nextOffset).toBe(100);
 expect(normalizeBangumiPart({total:201,data},'episodes',42,100).nextOffset).toBe(200);
 expect(normalizeBangumiPart({total:201,data:data.slice(0,1)},'episodes',42,200).nextOffset).toBeUndefined();
});

it('keeps the next raw offset when every projected row was filtered',()=>{
 const data=Array.from({length:100},(_,i)=>({id:i+1,type:0,name:'wrong subject',subject_id:43}));
 const first=normalizeBangumiPart({total:101,data},'episodes',42);
 expect(first.items).toHaveLength(0);
 expect(first.nextOffset).toBe(100);
 expect(normalizeBangumiPart({total:101,data:[{id:101,type:0,name:'last',subject_id:42}]},'episodes',42,100).items[0].id).toBe(101);
});
