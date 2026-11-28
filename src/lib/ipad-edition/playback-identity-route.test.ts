import { describe, expect, it } from 'vitest';
import { appendIpadIdentityParams, readIpadIdentityParams } from './playback-identity-route';
describe('single iPad playback route identity contract', () => {
  it('keeps original and multiple catalogue translations across entrypoints', () => {
    const p = new URLSearchParams('index=3&position=75');
    appendIpadIdentityParams(p,{titles:['沙丘','Dune','デューン 砂の惑星'],year:'2021',type:'movie'},'2021年');
    expect(readIpadIdentityParams(p,'沙丘')).toEqual({
      titles:['沙丘','Dune','デューン 砂の惑星'],year:'2021',type:'movie',
    });
    expect(p.get('identitySearchYear')).toBe('2021年');
    expect(p.get('position')).toBe('75');
  });
  it('handles legacy continue-watching URLs without aliases', () => {
    expect(readIpadIdentityParams(new URLSearchParams('identityYear=2023&identityType=tv'),'动画'))
      .toEqual({titles:['动画'],year:'2023',type:'tv'});
  });
  it('does not leak earlier film aliases after switching expected titles', () => {
    const params=new URLSearchParams('identityOriginalTitle=old&identityAlias=old2');
    appendIpadIdentityParams(params,{titles:['新片','New Film'],type:'movie'});
    expect(params.getAll('identityAlias')).toEqual([]);
    expect(params.get('identityOriginalTitle')).toBe('New Film');
  });
});
