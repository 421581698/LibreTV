import { describe,expect,it } from 'vitest';
import { fromTmdbMedia } from '../adapters/tmdb';
import { fromBangumiMedia } from '../adapters/bangumi';
import { resolveMedia } from './resolve-media';
describe('Universal Media Core identity and localization', () => {
  it('uses verified mainland translation even if TMDB detail returns Taiwanese title',()=>{
    const media=fromTmdbMedia({title:'钢铁人',original_title:'Iron Man',translations:{translations:[
      {iso_639_1:'zh',iso_3166_1:'TW',data:{title:'鋼鐵人'}},
      {iso_639_1:'zh',iso_3166_1:'CN',data:{title:'钢铁侠'}},
    ]}},'movie','1726','钢铁侠');
    expect(media.id).toBe('tmdb:movie:1726');
    expect(resolveMedia(media).title).toBe('钢铁侠');
    expect(resolveMedia(media).titles).toContain('Iron Man');
  });
  it('preserves a same-ID poster title when detail metadata lacks regional translations',()=>{
    const media=fromTmdbMedia({title:'鋼鐵人',original_title:'Iron Man'},'movie','1726');
    expect(resolveMedia(media,'钢铁侠').title).toBe('钢铁侠');
  });
  it('does not invent an unverified mainland translation',()=>{
    const media=fromTmdbMedia({title:'鋼鐵人',original_title:'Iron Man'},'movie','1726');
    expect(resolveMedia(media).title).toBe('Iron Man');
  });
  it('preserves Bangumi as an independent provider identity',()=>{
    const media=fromBangumiMedia({name:'Example',name_cn:'示例'},'1726','tv');
    expect(resolveMedia(media).title).toBe('示例');
    expect(media.id).toBe('bangumi:1726');
  });
});
