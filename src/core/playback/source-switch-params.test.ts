import { describe, expect, it } from 'vitest';
import { appendIpadSourceSwitchMetadata } from './source-switch-params';

describe('manual cinema source switch metadata', () => {
  it('retains catalogue and identity hints while updating the selected search year', () => {
    const previous = new URLSearchParams([
      ['mediaId', 'tmdb:tv:125'], ['identityTitle', 'Series'],
      ['identityAlias', 'Alternate'], ['identityAlias', 'Original'],
      ['identityType', 'tv'], ['identitySearchYear', '2025'],
      ['failoverTried', '["source:12"]'],
    ]);
    const target = new URLSearchParams('source=backup&id=44');
    appendIpadSourceSwitchMetadata(target, previous, '2026');
    expect(target.get('mediaId')).toBe('tmdb:tv:125');
    expect(target.getAll('identityAlias')).toEqual(['Alternate', 'Original']);
    expect(target.get('identitySearchYear')).toBe('2026');
    expect(target.get('failoverTried')).toBeNull();
  });
  it('rejects forged catalogue hints and does not retain a stale source year', () => {
    const target = new URLSearchParams('source=backup');
    appendIpadSourceSwitchMetadata(target,
      new URLSearchParams('mediaId=tmdb:movie:0&identitySearchYear=2024&position=30'));
    expect(target.get('mediaId')).toBeNull();
    expect(target.get('identitySearchYear')).toBeNull();
    expect(target.get('position')).toBeNull();
  });
});
