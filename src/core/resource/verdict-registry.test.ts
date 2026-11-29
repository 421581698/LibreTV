import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRejectedIpadResourceKeys, recordIpadResourceVerdict } from './verdict-registry';
afterEach(() => vi.unstubAllGlobals());
describe('iPad verdicts are isolated per catalogue work', () => {
  it('does not poison a different movie with the same CMS resource ID', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {sessionStorage: {
      getItem: (key: string) => data.get(key) || null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    }});
    recordIpadResourceVerdict({
      sourceKey:'cms',vodId:'42',verdict:'rejected',reasons:['different-title'],
    },'work-A');
    expect(getRejectedIpadResourceKeys('work-A').has('cms:42')).toBe(true);
    expect(getRejectedIpadResourceKeys('work-B').has('cms:42')).toBe(false);
  });
  it('does not blacklist uncertain CMS metadata or offline sources', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {sessionStorage: {
      getItem: (key: string) => data.get(key) || null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    }});
    recordIpadResourceVerdict({
      sourceKey:'cms',vodId:'42',verdict:'uncertain',reasons:['different-original-title'],
    },'same-work');
    recordIpadResourceVerdict({sourceKey:'cms',vodId:'43',verdict:'rejected',reasons:['different-media-type']},'same-work');
    recordIpadResourceVerdict({sourceKey:'cms',vodId:'44',verdict:'verified',reasons:['different-year']},'same-work');
    recordIpadResourceVerdict({sourceKey:'cms',vodId:'45',verdict:'unavailable',reasons:['playback-probe-definitive-failure']},'same-work');
    data.set('libretv:ipad:resource-verdicts:v2', JSON.stringify([{sourceKey:'cms',vodId:'46',target:'same-work',verdict:'rejected',reasons:['different-title'],at:Date.now()}]));
    expect(getRejectedIpadResourceKeys('same-work').size).toBe(0);
  });
});
