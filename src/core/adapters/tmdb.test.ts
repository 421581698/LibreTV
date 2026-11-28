import { describe,expect,it } from 'vitest';
import { fromTmdbMedia } from './tmdb';

describe('Core catalogue aliases',()=>{
  it('keeps original and same-work translated names without hardcoded movie rules',()=>{
    const media=fromTmdbMedia({ title:'沙丘', original_title:'Dune',
      translations:{ translations:[{iso_639_1:'ja',iso_3166_1:'JP',data:{title:'デューン 砂の惑星'}}] } },
      'movie','438631');
    expect(media.aliases).toEqual(['沙丘','Dune','デューン 砂の惑星']);
  });
  it('filters working titles and limits alias fanout',()=>{
    const media=fromTmdbMedia({title:'Example',
      alternative_titles:{titles:Array.from({length:25},(_,i)=>({title:'Alt-'+i,type:i===0?'Working Title':''}))}},
      'movie','20');
    expect(media.aliases).not.toContain('Alt-0');
    expect(media.aliases.length).toBeLessThanOrEqual(12);
  });
  it('does not invent translations from a bare provider title',()=>{
    const media=fromTmdbMedia({title:'Example'},'movie','20');
    expect(media.aliases).toEqual(['Example']);
    expect(media.titles).toEqual([]);
  });
});
