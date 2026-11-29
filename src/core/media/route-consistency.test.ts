import { describe, expect, it } from 'vitest';
import { fromTmdbMedia } from '@/core/adapters/tmdb';
import { resolveMedia } from '@/core/media/resolve-media';
import { appendMediaIdentityParams } from '@/core/playback/verified-media';
import { buildCoreContinueWatchingUrl } from '@/core/state/saved-media';
import { readIpadIdentityParams } from '@/core/playback/route-identity';

describe('same-work iPad title and resume route consistency',()=>{
  it('keeps one canonical title from catalogue detail through watch and continue watching',()=>{
    const work=fromTmdbMedia({
      title:'鋼鐵人',original_title:'Iron Man',release_date:'2008-04-30',
      translations:{translations:[
        {iso_639_1:'zh',iso_3166_1:'TW',data:{title:'鋼鐵人'}},
        {iso_639_1:'zh',iso_3166_1:'CN',data:{title:'钢铁侠'}},
      ]},
    },'movie','1726','钢铁侠');
    const resolved=resolveMedia(work,'钢铁侠');
    const watch=new URLSearchParams({title:resolved.title,source:'cms',id:'item-2',index:'1'});
    appendMediaIdentityParams(watch,work,'2008');
    expect(watch.get('title')).toBe('钢铁侠');
    expect(watch.get('mediaId')).toBe('tmdb:movie:1726');
    expect(readIpadIdentityParams(watch,'钢铁侠').titles).toContain('Iron Man');
    const resumed=new URL(buildCoreContinueWatchingUrl({
      sourceKey:'cms',vodId:'item-2',title:resolved.title,mediaId:work.id,
      episodeIndex:1,playbackPosition:77,year:'2008',typeName:'电影',
      identityTitles: [...readIpadIdentityParams(watch,'钢铁侠').titles],
    }),'https://preview.invalid');
    expect(resumed.searchParams.get('title')).toBe('钢铁侠');
    expect(resumed.searchParams.get('mediaId')).toBe('tmdb:movie:1726');
    expect(resumed.searchParams.get('position')).toBe('77');
    expect(readIpadIdentityParams(resumed.searchParams,'钢铁侠').titles).toContain('Iron Man');
  });
});
