import { describe,expect,it } from 'vitest';
import { decideEvidence, type PlaybackEvidence } from './decision';
const expected={titles:['沙丘','Dune'],year:'2021',type:'movie' as const};
const catalogue: PlaybackEvidence={kind:'catalogue',expected,candidate:{title:'Dune',years:['2021']}};
describe('Evidence Core fail-closed boundary',()=>{
  it('a matching CMS title does not imply media bytes were independently verified',()=>{
    expect(decideEvidence([catalogue])).toMatchObject({
      identity:'verified',playableByIdentityPolicy:true,mediaContentVerified:false,
    });
  });
  it('requires exact immutable asset episode binding for evidence verification',()=>{
    const weak:PlaybackEvidence={kind:'immutable-asset',resourceId:'resource-1',assetId:'asset-1',
      verified:true,playerConfirmed:true,boundToCurrentEpisode:false};
    expect(decideEvidence([catalogue,weak]).mediaContentVerified).toBe(false);
    expect(decideEvidence([catalogue,{...weak,boundToCurrentEpisode:true}]).mediaContentVerified).toBe(true);
  });
  it('rejects conflicting title despite apparently verified asset',()=>{
    const asset:PlaybackEvidence={kind:'immutable-asset',resourceId:'resource-1',assetId:'asset-1',
      verified:true,playerConfirmed:true,boundToCurrentEpisode:true};
    expect(decideEvidence([{kind:'catalogue',expected,candidate:{title:'沙丘2'}},asset])).toMatchObject({
      identity:'rejected',playableByIdentityPolicy:false,mediaContentVerified:false,
    });
  });
  it('will not accept duplicate catalogue identities as corroboration',()=>{
    expect(decideEvidence([catalogue,catalogue]).mediaContentVerified).toBe(false);
  });
});
