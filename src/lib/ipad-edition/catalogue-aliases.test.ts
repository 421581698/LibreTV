import { describe, expect, it } from 'vitest';
import { catalogueTitleAliases } from './catalogue-aliases';
describe('catalogue-aliases — all genres and languages', () => {
  it('accepts a runtime TMDB translation without hardcoding the film name', () => {
    expect(catalogueTitleAliases({title:'沙丘',original_title:'Dune',translations:{
      translations:[{data:{title:'デューン 砂の惑星'}}],
    }})).toEqual(['沙丘','Dune','デューン 砂の惑星']);
  });
  it('accepts Bangumi original and Chinese names', () => {
    expect(catalogueTitleAliases({name:'Frieren: Beyond Journey’s End',original_name:'葬送的芙莉莲'}))
      .toEqual(['Frieren: Beyond Journey’s End','葬送的芙莉莲']);
  });
  it('does not silently manufacture translations', () => {
    expect(catalogueTitleAliases({title:'沙丘'})).toEqual(['沙丘']);
  });
  it('filters working titles and caps alias count', () => {
    const aliases = catalogueTitleAliases({title:'Test',
      alternative_titles:{ titles:Array.from({length:25},(_,i)=>({title:'Alt-'+i,type:i===0?'Working Title':''})) },
    });
    expect(aliases).not.toContain('Alt-0');
    expect(aliases.length).toBeLessThanOrEqual(12);
  });
});
