import { matchesMovieTitle, normalizeMovieTitle } from '@/lib/movie-title-match';

export interface IpadMovieIdentity {
  /** Names belonging to ONE catalogue work, never a fuzzy global synonym list. */
  titles: readonly string[];
  year?: string;
  type?: 'movie' | 'tv';
}
export interface IpadCandidateIdentity {
  title: string;
  originalTitle?: string;
  /** Provider detail first, search-list year second. */
  years?: readonly (string | undefined)[];
  typeNames?: readonly (string | undefined)[];
}
export type IpadIdentityStatus = 'verified' | 'uncertain' | 'rejected';
export type IpadIdentityReason = 'missing-title' | 'different-title' | 'different-original-title'
  | 'different-year' | 'conflicting-year-metadata' | 'different-media-type' | 'missing-corroboration';
export interface IpadIdentityAssessment { status: IpadIdentityStatus; reasons: IpadIdentityReason[]; }

const yearOf = (value?: string): string | undefined => value?.match(/(?:19|20)\d{2}/)?.[0];

function incompatibleType(expected: IpadMovieIdentity['type'], typeNames: readonly (string | undefined)[]): boolean {
  if (!expected) return false;
  // Detail category takes precedence over a stale search-list category.
  const known = typeNames.filter((value): value is string => Boolean(value?.trim())).slice(0, 1);
  if (expected === 'movie') return known.some((name) =>
    /电视剧|電視劇|连续剧|連續劇|国产剧|美剧|韩剧|日剧|劇集|剧集|影集|短剧|短劇|\b(?:tv\s*(?:series|show|drama)|series|short drama)\b/i.test(name));
  return known.some((name) => /^(?:电影|電影|movie|film)$/i.test(name.trim()));
}

/** Stable per-work key prevents one title's failed CMS result poisoning another. */
export function ipadIdentityKey(expected: IpadMovieIdentity): string {
  return JSON.stringify([
    [...new Set(expected.titles.map(normalizeMovieTitle).filter(Boolean))].sort(),
    yearOf(expected.year) || '',
    expected.type || '',
  ]);
}

/**
 * Catalogue names are supplied by TMDB/Bangumi/owned history metadata.
 * CMS fields are advisory: contradictory original names/years are uncertain,
 * not proof of an unrelated asset; no movie-specific exceptions are allowed.
 */
export function assessIpadMovieIdentity(
  expected: IpadMovieIdentity,
  actual: IpadCandidateIdentity,
): IpadIdentityAssessment {
  const titles = expected.titles.map((title) => title.trim()).filter(Boolean);
  if (!titles.length || !actual.title.trim()) return { status: 'rejected', reasons: ['missing-title'] };
  if (!titles.some((title) => matchesMovieTitle(title, actual.title))) {
    return { status: 'rejected', reasons: ['different-title'] };
  }
  if (incompatibleType(expected.type, actual.typeNames ?? [])) {
    return { status: 'rejected', reasons: ['different-media-type'] };
  }
  const expectedYear = yearOf(expected.year);
  const detailYear = yearOf(actual.years?.[0]);
  const searchYear = yearOf(actual.years?.[1]);
  if (expectedYear && ((detailYear && detailYear !== expectedYear) ||
    (!detailYear && searchYear && searchYear !== expectedYear))) {
    return { status: 'uncertain', reasons: ['different-year'] };
  }
  const reasons: IpadIdentityReason[] = [];
  if (expectedYear && detailYear === expectedYear && searchYear && searchYear !== expectedYear) {
    reasons.push('conflicting-year-metadata');
  }
  if (actual.originalTitle?.trim() && !titles.some((title) => matchesMovieTitle(title, actual.originalTitle!))) {
    // A same-year CMS claim must not override an incompatible original title.
    // Ask the shared coordinator for another provider instead of guessing.
    return { status: 'uncertain', reasons: ['different-original-title', 'missing-corroboration'] };
  }
  return { status: 'verified', reasons };
}

export function matchesIpadMovieIdentity(expected: IpadMovieIdentity, actual: IpadCandidateIdentity): boolean {
  return assessIpadMovieIdentity(expected, actual).status === 'verified';
}

/** Explain the actual evidence rather than presenting uncertainty as a wrong title. */
export function explainIpadIdentity(assessment: IpadIdentityAssessment): string {
  const labels: Record<IpadIdentityReason, string> = {
    'missing-title': '资源缺少片名', 'different-title': '片名或目录别名不同',
    'different-original-title': '原始片名未能与目录别名对应',
    'different-year': '发行年份存在冲突', 'conflicting-year-metadata': '搜索与详情年份不同',
    'different-media-type': '影视类型不同', 'missing-corroboration': '缺少独立核验依据',
  };
  return assessment.reasons.map(reason => labels[reason]).join('；');
}
