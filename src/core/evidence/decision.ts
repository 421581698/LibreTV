import { assessIpadMovieIdentity, type IpadCandidateIdentity, type IpadMovieIdentity, type IpadIdentityAssessment } from '@/core/identity/assess-media';
/** Catalogue title match != independent confirmation of the bytes in a media stream. */
export type PlaybackEvidence =
  | { kind: 'catalogue'; expected: IpadMovieIdentity; candidate: IpadCandidateIdentity }
  | { kind: 'immutable-asset'; resourceId: string; assetId: string; verified: boolean; playerConfirmed: boolean; boundToCurrentEpisode: boolean };
export interface EvidenceDecision {
  identity: 'verified' | 'uncertain' | 'rejected';
  playableByIdentityPolicy: boolean;
  mediaContentVerified: boolean;
  reasons: readonly string[];
}
export function decideEvidence(evidence: PlaybackEvidence[]): EvidenceDecision {
  const catalogue = evidence.filter((entry): entry is Extract<PlaybackEvidence,{kind:'catalogue'}>=>entry.kind==='catalogue');
  if (catalogue.length !== 1) return {identity:'uncertain',playableByIdentityPolicy:false,mediaContentVerified:false,reasons:['missing-single-catalogue-identity']};
  const verdict: IpadIdentityAssessment = assessIpadMovieIdentity(catalogue[0].expected,catalogue[0].candidate);
  const verifiedAsset = evidence.some(item=>item.kind==='immutable-asset' &&
    Boolean(item.resourceId && item.assetId && item.verified && item.playerConfirmed && item.boundToCurrentEpisode));
  return {identity:verdict.status,playableByIdentityPolicy:verdict.status==='verified',
    mediaContentVerified:verdict.status==='verified' && verifiedAsset,
    reasons:verdict.reasons};
}
