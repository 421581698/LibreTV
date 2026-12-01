import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/client-api';
import { findVerifiedIpadResource, hasDefinitivePlaybackFailure } from './coordinator';

const sources = [
  { key: 'bad', name: 'Bad', url: 'https://bad.example/api.php' },
  { key: 'good', name: 'Good', url: 'https://good.example/api.php' },
];

const expected = { titles: ['蜘蛛侠：英雄远征', 'Spider-Man: Far From Home'],
  year: '2019', type: 'movie' as const };

const list = [
  { sourceKey: 'bad', sourceName: 'Bad', vodId: '1', name: '蜘蛛侠：英雄远征', year: '2019' },
  { sourceKey: 'good', sourceName: 'Good', vodId: '2', name: 'Spider-Man: Far From Home', year: '2019' },
];

const mockSearch = () => vi.spyOn(api, 'search').mockResolvedValue({ list, failures: [] } as never);

beforeEach(() => {
  vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
    results: urls.map((url) => ({ url, ok: true, status: 206, level: 'segment' as const })),
  }));
});

afterEach(() => vi.restoreAllMocks());

describe('iPad automatic playback coordinator', () => {

  it('fastStart selects a streaming verified source before a slow provider completes', async () => {
    const initial = [{ sourceKey: 'good', sourceName: 'Good', vodId: 'fast',
      name: 'Spider-Man: Far From Home', year: '2019' }];
    let slowFinished = false;
    let releaseSlow!: () => void;
    const slow = new Promise<void>((resolve) => { releaseSlow = resolve; });
    vi.spyOn(api, 'search').mockImplementation(async (_term, _sources, _adult, opts) => {
      opts?.onSource?.({ sourceKey: 'good', ok: true, list: initial });
      await slow;
      slowFinished = true;
      return { list: [], failures: [] } as never;
    });
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: 'Spider-Man: Far From Home', year: '2019' },
      episodes: ['https://video.example/fast.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      fastStart: true,
    });
    expect(result?.item.vodId).toBe('fast');
    // Discovery is stopped after the first playable identity, not awaited to
    // complete each search term/provider.
    expect(slowFinished).toBe(false);
    releaseSlow();
  });


  it('fastStart switches past a definitively broken stream without showing a source picker', async () => {
    vi.spyOn(api, 'search').mockResolvedValue({ list, failures: [] } as never);
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    let attempts = 0;
    vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
      results: [{ url: urls[0], ok: ++attempts > 1,
        status: attempts === 1 ? 404 : 206,
        level: attempts === 1 ? undefined : 'segment' as const }],
    }));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      fastStart: true,
    });
    expect(result?.source.key).toBe('good');
    expect(attempts).toBe(2);
  });

  it('fastStart does not wait for a stalled detail when another provider verifies', async () => {
    vi.spyOn(api, 'search').mockResolvedValue({ list, failures: [] } as never);
    let firstReleased = false;
    let releaseFirst!: () => void;
    const slow = new Promise<void>((resolve) => { releaseFirst = () => { firstReleased = true; resolve(); }; });
    vi.spyOn(api, 'detail').mockImplementation(async (id) => {
      if (id === '1') await slow;
      return { videoInfo: { title: expected.titles[0] },
        episodes: ['https://video.example/film.mp4'] } as never;
    });
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal, fastStart: true,
    });
    expect(result?.item.vodId).toBe('2');
    expect(firstReleased).toBe(false);
    releaseFirst();
  });

  it('fastStart never promotes a mismatched-title detail', async () => {
    const candidate = [{ sourceKey: 'good', sourceName: 'Good', vodId: 'wrong',
      name: 'Spider-Man: Far From Home' }];
    vi.spyOn(api, 'search').mockResolvedValue({ list: candidate, failures: [] } as never);
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: 'Spider-Man: Homecoming' },
      episodes: ['https://video.example/wrong.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      fastStart: true,
    });
    expect(result).toBeUndefined();
    expect(api.liveProbe).not.toHaveBeenCalled();
  });
  it('skips a differently identified first provider and selects the verified backup', async () => {
    mockSearch();
    const detail = vi.spyOn(api, 'detail').mockImplementation(async (id) => ({
      videoInfo: { title: id === '1' ? 'Spider-Man: Brand New Day' : 'Spider-Man: Far From Home',
        year: id === '1' ? '2026' : '2019', sourceKey: 'unused', sourceName: 'unused' },
      episodes: ['https://video.example/film.mp4'],
    } as never));
    const records: string[] = [];
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      onDiagnostic: (record) => records.push(record.verdict),
    });
    expect(result?.source.key).toBe('good');
    expect(detail).toHaveBeenCalledTimes(2);
    expect(records).toEqual(['rejected', 'verified']);
  });

  it('never selects a wrong-title search result', async () => {
    vi.spyOn(api, 'search').mockResolvedValue({
      list: [{ sourceKey: 'good', sourceName: 'Good', vodId: '3',
        name: '蜘蛛侠：英雄归来', year: '2017' }], failures: [],
    } as never);
    const detail = vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: '蜘蛛侠：英雄归来', year: '2017' },
      episodes: ['https://video.example/wrong.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result).toBeUndefined();
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it('recovers a noncanonical search label when authoritative detail matches', async () => {
    vi.spyOn(api, 'search').mockResolvedValue({
      list: [{ ...list[1], name: '供应商自定义显示名称' }], failures: [],
    } as never);
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result?.source.key).toBe('good');
  });

  it('does not reuse excluded resources when recovering', async () => {
    mockSearch();
    const detail = vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: 'Spider-Man: Far From Home', year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      excluded: new Set(['bad:1']),
    });
    expect(result?.item.vodId).toBe('2');
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it('requires a compatible episode index before switching sources', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: 'Spider-Man: Far From Home', year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      requiredEpisodeCount: 4,
    });
    expect(result).toBeUndefined();
  });

  it('searches trusted aliases beyond the previous six-term limit', async () => {
    const titles = Array.from({ length: 12 }, (_, i) => 'Catalogue alias ' + i);
    const search = vi.spyOn(api, 'search').mockImplementation(async (term) => ({
      list: term === titles[11] ? [{ sourceKey: 'good', sourceName: 'Good',
        vodId: 'alias-12', name: titles[11], year: '2020' }] : [],
      failures: [],
    } as never));
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: titles[11], year: '2020' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected: { titles, year: '2020', type: 'movie' }, sources,
      yellowFilter: false, signal: new AbortController().signal,
    });
    expect(search).toHaveBeenCalledTimes(12);
    expect(result?.item.vodId).toBe('alias-12');
  });

  it('skips an identity-matched resource with an invalid episode URL', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockImplementation(async (id) => ({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: [id === '1' ? 'invalid-url' : 'https://video.example/film.mp4'],
    } as never));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result?.source.key).toBe('good');
  });

  it('skips a provider that repeats the first episode URL at the requested index', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockImplementation(async (id) => ({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/first.mp4', id === '1'
        ? 'https://video.example/first.mp4' : 'https://video.example/second.mp4'],
    } as never));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      requiredEpisodeCount: 2,
    });
    expect(result?.source.key).toBe('good');
  });

  it('preserves primary alias priority when a secondary alias responds first', async () => {
    let releasePrimary!: () => void;
    const primaryGate = new Promise<void>((resolve) => { releasePrimary = resolve; });
    vi.spyOn(api, 'search').mockImplementation(async (term) => {
      if (term === expected.titles[0]) {
        await primaryGate;
        return { list: [list[0]], failures: [] } as never;
      }
      releasePrimary();
      return { list: [list[1]], failures: [] } as never;
    });
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result?.source.key).toBe('bad');
  });

  it('skips a verified candidate when the requested episode stream returns HTTP 404', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    const probe = vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
      results: [{ url: urls[0], ok: false, status: 404, error: '入口响应 404' }],
    }));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result).toBeUndefined();
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('does not mistake server timeouts or 403 for definitive stream failures', () => {
    expect(hasDefinitivePlaybackFailure({
      url: 'https://video.example/film.mp4', ok: false, timedOut: true,
      status: 404, error: '探测超时',
    })).toBe(false);
    expect(hasDefinitivePlaybackFailure({
      url: 'https://video.example/film.mp4', ok: false, status: 403, error: '入口响应 403',
    })).toBe(false);
    expect(hasDefinitivePlaybackFailure({
      url: 'https://video.example/film.m3u8', ok: false, status: 200,
      error: '返回内容不是有效的 m3u8',
    })).toBe(true);
  });

  it('probes exactly the requested episode rather than another episode', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/first.mp4', 'https://video.example/second.mp4'],
    } as never);
    const probe = vi.spyOn(api, 'liveProbe');
    await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      requiredEpisodeCount: 2,
    });
    expect(probe).toHaveBeenCalledWith(['https://video.example/second.mp4'], expect.any(AbortSignal));
  });

  it('recovers the exact numbered episode when another provider reorders its list', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/two.mp4', 'https://video.example/one.mp4'],
      episodeItems: [
        { title: 'EP02', url: 'https://video.example/two.mp4' },
        { title: 'EP01', url: 'https://video.example/one.mp4' },
      ],
    } as never);
    const probe = vi.spyOn(api, 'liveProbe');
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      requiredEpisodeCount: 2, requiredEpisodeLabel: '第02集',
    });
    expect(result?.episodeIndex).toBe(0);
    expect(probe).toHaveBeenCalledWith(['https://video.example/two.mp4'], expect.any(AbortSignal));
  });

  it('refuses a source whose numbered episode labels contradict the target', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/one.mp4'],
      episodeItems: [{ title: 'EP01', url: 'https://video.example/one.mp4' }],
    } as never);
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
      requiredEpisodeCount: 2, requiredEpisodeLabel: '第02集',
    });
    expect(result).toBeUndefined();
  });

  it('prefers a segment-confirmed backup over an inconclusive primary probe', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    let calls = 0;
    vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
      results: [++calls === 1
        ? { url: urls[0], ok: false, timedOut: true, error: '探测超时' }
        : { url: urls[0], ok: true, level: 'segment' as const, status: 206 }],
    }));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result?.source.key).toBe('good');
    expect(calls).toBe(2);
  });

  it('retains the reachable fallback if both probes remain inconclusive', async () => {
    mockSearch();
    vi.spyOn(api, 'detail').mockResolvedValue({
      videoInfo: { title: expected.titles[0], year: '2019' },
      episodes: ['https://video.example/film.mp4'],
    } as never);
    let calls = 0;
    vi.spyOn(api, 'liveProbe').mockImplementation(async (urls) => ({
      results: [++calls === 1
        ? { url: urls[0], ok: true, level: 'head' as const, status: 200 }
        : { url: urls[0], ok: false, timedOut: true, error: '探测超时' }],
    }));
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: new AbortController().signal,
    });
    expect(result?.source.key).toBe('bad');
    expect(calls).toBe(2);
  });

  it('strict autonomous failover rejects a same-title provider with conflicting year evidence', async () => {
    const candidate = [{ sourceKey:'good',sourceName:'Good',vodId:'strict-conflict',
      name:'Unique Recovery Film',year:'2026' }];
    vi.spyOn(api,'search').mockResolvedValue({list:candidate,failures:[]} as never);
    vi.spyOn(api,'detail').mockResolvedValue({
      videoInfo:{title:'Unique Recovery Film',year:'2025',typeName:'电影'},
      episodes:['https://video.example/unique.mp4'],
    } as never);
    const result=await findVerifiedIpadResource({
      expected:{titles:['Unique Recovery Film'],year:'2026',type:'movie'},
      sources,yellowFilter:false,signal:new AbortController().signal,
      strictIdentity:true,
    });
    expect(result).toBeUndefined();
    expect(api.liveProbe).not.toHaveBeenCalled();
  });
  it('stops immediately on cancelled playback', async () => {
    const search = vi.spyOn(api, 'search');
    const controller = new AbortController();
    controller.abort();
    const result = await findVerifiedIpadResource({
      expected, sources, yellowFilter: false, signal: controller.signal,
    });
    expect(result).toBeUndefined();
    expect(search).not.toHaveBeenCalled();
  });
});
