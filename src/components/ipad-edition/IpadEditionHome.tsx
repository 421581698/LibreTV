'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { homeTrendingQueryOptions, type HomeTrendingResponse } from '@/lib/ipad-edition/home-trending-query';
import { SeededArtworkReadyContext } from '@/components/ipad-edition/SeededArtworkReadyContext';
import { registerPopularPosterPlan } from '@/lib/poster/image-registry';
import { IpadEditionHero } from '@/components/ipad-edition/IpadEditionHero';
import { PosterRenderer } from '@/components/ipad-edition/PosterRenderer';
import { useAppStore } from '@/lib/store';
import { api } from '@/lib/client-api';
import type { DoubanItem } from '@/lib/types';
import { fromBangumiItem, fromTmdbItem } from '@/lib/poster';
import { IpadEditionContinueWatching } from '@/components/ipad-edition/IpadEditionContinueWatching';
import { useIpadEditionPosterNavigation } from '@/components/ipad-edition/useIpadEditionPosterNavigation';

const RAIL_SIZE = 10;
const HERO_SIZE = 5;
const LATEST_RELEASE_RAIL_SIZE = 30;
const SECONDARY_RAIL_ROOT_MARGIN = '220px 0px';

function mergeLatestRegionalReleases(usItems: DoubanItem[], cnItems: DoubanItem[]): DoubanItem[] {
  const byId = new Map<string, DoubanItem>();
  for (const item of [...usItems, ...cnItems]) {
    if (!item.id || !item.title?.trim() || !item.cover?.trim() || !item.releaseDate) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
    } else {
      // The same movie can have different US/CN release dates. Do not
      // mislabel the later date as if it were identical in both countries.
      const preferred = item.releaseDate > (existing.releaseDate ?? '') ? item : existing;
      const combinedRegion = existing.releaseRegion === item.releaseRegion || existing.releaseDate !== item.releaseDate
        ? preferred.releaseRegion
        : 'BOTH';
      byId.set(item.id, { ...preferred, releaseRegion: combinedRegion });
    }
  }
  return [...byId.values()].sort((a, b) =>
    (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '') ||
    a.title.localeCompare(b.title, 'zh-CN'),
  );
}

export function IpadEditionHome({initialTrending}: {initialTrending?:HomeTrendingResponse} = {}) {
  const [seedReady,setSeedReady]=useState(!initialTrending);
  useEffect(()=>{
    if(!initialTrending)return;
    const ready=()=>{
      // Don't present a stale snapshot as a currently warmed cohort.
      registerPopularPosterPlan(Date.now()-Date.parse(initialTrending.updatedAt)<15*60_000?initialTrending:null);
      setSeedReady(true);
    };
    const unsubscribe=useAppStore.persist.onFinishHydration(ready);
    if(useAppStore.persist.hasHydrated())ready();
    // Inaccessible browser storage must not leave every image blank.
    // The automatic selector still requires successful store hydration.
    const fallback=window.setTimeout(()=>setSeedReady(true),1500);
    return ()=>{window.clearTimeout(fallback);unsubscribe();};
  },[initialTrending]);
  const [activeHero, setActiveHero] = useState(0);
  // The first featured query is critical. Defer below-fold requests until the
  // lower rails approach the viewport, keeping their DOM skeletons in place.
  const [secondaryVisible, setSecondaryVisible] = useState(false);
  const [releasesVisible, setReleasesVisible] = useState(false);
  const [calendarVisible, setCalendarVisible] = useState(false);
  const secondaryRoot = useRef<HTMLDivElement>(null);
  const releasesRoot = useRef<HTMLDivElement>(null);
  const calendarRoot = useRef<HTMLElement>(null);
  useEffect(() => {
    // Independently gate near-term series content and the later release
    // discovery fan-out. A missing IntersectionObserver must never hide data.
    if (typeof IntersectionObserver === 'undefined') {
      setSecondaryVisible(true);
      setReleasesVisible(true);
      setCalendarVisible(true);
      return;
    }
    const targets: Array<{ root: HTMLElement | null; enable: (value: boolean) => void }> = [
      { root: secondaryRoot.current, enable: setSecondaryVisible },
      { root: releasesRoot.current, enable: setReleasesVisible },
      { root: calendarRoot.current, enable: setCalendarVisible },
    ];
    const observers: IntersectionObserver[] = [];
    for (const { root, enable } of targets) {
      if (!root) { enable(true); continue; }
      const observer = new IntersectionObserver((entries) => {
        if (entries.some(entry => entry.isIntersecting)) {
          enable(true);
          observer.disconnect();
        }
      }, { rootMargin: SECONDARY_RAIL_ROOT_MARGIN });
      observer.observe(root);
      observers.push(observer);
    }
    return () => observers.forEach(observer => observer.disconnect());
  }, []);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const { openPoster, pendingTitle, error } = useIpadEditionPosterNavigation();

  // Automatic background polling: keep previously fetched posters visible
  // while refreshing the rankings. TMDB remains the poster/metadata provider.
  const trending = useQuery({
    ...homeTrendingQueryOptions(),
    ...(initialTrending?{initialData:initialTrending,initialDataUpdatedAt:Date.parse(initialTrending.updatedAt)}:{}),
    refetchInterval: 15 * 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (previous) => previous,
  });

  // Existing TMDB discovery remains a fallback for failed or empty ranking
  // categories; it is not presented as a verified Douban ranking.
  const featured = useQuery({
    queryKey: ['ipad-edition-home-featured', 'GLOBAL'],
    queryFn: ({ signal }) => api.tmdbDiscover('movie', '热门', 1, signal, 'GLOBAL'),
    staleTime: 5 * 60_000,
    enabled: trending.isError || Boolean(trending.data && !trending.data.movies.length),
  });

  const series = useQuery({
    queryKey: ['ipad-edition-series', 'GLOBAL'],
    queryFn: ({ signal }) => api.tmdbDiscover('tv', '热门', 1, signal, 'GLOBAL'),
    staleTime: 5 * 60_000,
    enabled: secondaryVisible && (trending.isError || Boolean(trending.data && !trending.data.series.length)),
  });

  const latestCN = useQuery({
    queryKey: ['ipad-edition-latest-releases', 'CN'],
    queryFn: ({ signal }) => api.tmdbDiscover('movie', '最新', 1, signal, 'CN'),
    staleTime: 15 * 60_000,
    enabled: releasesVisible,
  });

  const latestUS = useQuery({
    queryKey: ['ipad-edition-latest-releases', 'US'],
    queryFn: ({ signal }) => api.tmdbDiscover('movie', '最新', 1, signal, 'US'),
    staleTime: 15 * 60_000,
    enabled: releasesVisible,
  });

  const calendar = useQuery({
    queryKey: ['ipad-edition-bangumi-calendar'],
    queryFn: ({ signal }) => api.bangumiCalendar(signal),
    staleTime: 30 * 60_000,
    enabled: calendarVisible,
  });

  const movieItems = useMemo(() => {
    const seen = new Set<string>();
    return (trending.data?.movies.length ? trending.data.movies : (featured.data?.items ?? [])).filter((item) => {
      const key = item.id || item.title;
      if (!item.title?.trim() || !item.cover?.trim() || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [trending.data, featured.data]);

  const latestItems = useMemo(
    () => mergeLatestRegionalReleases(latestUS.data?.items ?? [], latestCN.data?.items ?? []),
    [latestUS.data, latestCN.data],
  );

  const heroItems = useMemo(() => movieItems.slice(0, HERO_SIZE), [movieItems]);
  const hero = heroItems.length ? heroItems[activeHero % heroItems.length] : undefined;
  const today = ((new Date().getDay() + 6) % 7) + 1;
  const todayItems = useMemo(
    () => calendar.data?.days.find((day) => day.weekday === today)?.items ?? [],
    [calendar.data, today],
  );

  const renderRail = (
    id: string,
    title: string,
    items: DoubanItem[],
    loading: boolean,
    hasError: boolean,
    retry: () => Promise<unknown>,
    showReleaseMeta = false,
    maxItems = RAIL_SIZE,
  ) => (
    <section className="ipad-edition__rail-section" id={id} aria-labelledby={id + '-title'}>
      <div className="ipad-edition__section-heading ipad-edition__gallery-heading">
        <div>
          <p className="ipad-edition__eyebrow">LIBRETV · COLLECTION</p>
          <h2 id={id + '-title'}>{title}</h2>
        </div>
        {items.length > 5 ? (
          <div className="ipad-edition__gallery-controls" role="group" aria-label={title + '画廊导航'}>
            <button type="button" aria-label={'向左浏览' + title} onClick={() => document.getElementById(id + '-track')?.scrollBy({ left: -Math.max(320, window.innerWidth * 0.62), behavior: 'smooth' })}>‹</button>
            <button type="button" aria-label={'向右浏览' + title} onClick={() => document.getElementById(id + '-track')?.scrollBy({ left: Math.max(320, window.innerWidth * 0.62), behavior: 'smooth' })}>›</button>
          </div>
        ) : null}
      </div>
      {loading && !items.length ? (
        <div id={id + '-track'} className="ipad-edition__poster-grid" aria-label={title + '加载中'} aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="ipad-edition__poster-skeleton" key={index} />
          ))}
        </div>
      ) : hasError && !items.length ? (
        <div className="ipad-edition__rail-message" role="alert">
          <span>暂时无法获取{title}。</span>
          <button type="button" onClick={() => void retry()}>重新加载</button>
        </div>
      ) : items.length ? (
        <div id={id + '-track'} className="ipad-edition__poster-grid" aria-label={title} role="region" tabIndex={0}>
          {items.slice(0, maxItems).map((item, index) => (
            <button type="button" className="ipad-edition__poster-card appearance-none border-0 bg-transparent p-0 text-left font-[inherit] text-inherit" data-ipad-poster-slot={id === 'ipad-popular-series' ? 'series' : id === 'ipad-new-releases' ? 'new-release' : 'movie'} data-poster-url={item.cover ?? ''} aria-label={'查看 ' + item.title + ' 的详情'} aria-busy={pendingTitle === item.title} disabled={Boolean(pendingTitle)} onClick={() => void openPoster(item, { provider: 'tmdb', type: id === 'ipad-popular-series' ? 'tv' : 'movie' })} key={item.id || item.title}>
              <PosterRenderer variant="poster" frameClassName="ipad-edition__poster-art" asset={fromTmdbItem(item)} url={item.cover} hdrUrl={item.coverHdr} mode={imageProxyMode} customProxy={customImageProxy} alt={item.title} loading={id === 'ipad-popular-movies' && index < 2 ? 'eager' : 'lazy'}>
                <span className="ipad-edition__poster-rank">{index + 1}</span>
              </PosterRenderer>
              <strong title={item.title}>{item.title}</strong>
              {showReleaseMeta ? (
                <small>{item.releaseDate} · {item.releaseRegion === 'BOTH' ? '美国／中国上映' : item.releaseRegion === 'US' ? '美国上映' : '中国上映'}</small>
              ) : null}
            </button>
          ))}
        </div>
      ) : (
        <div className="ipad-edition__rail-message">
          <span>当前没有可展示的真实内容。</span>
          <button type="button" onClick={() => void retry()}>重新加载</button>
        </div>
      )}
    </section>
  );

  return (
    <SeededArtworkReadyContext.Provider value={initialTrending?seedReady:undefined}>
    <div className="ipad-edition__home" data-server-catalogue={initialTrending?'true':undefined}>
      {hero ? (
        <IpadEditionHero items={heroItems} activeIndex={activeHero % heroItems.length} onSelect={setActiveHero} onOpen={(item) => openPoster(item, { provider: 'tmdb', type: 'movie' })} pendingTitle={pendingTitle} />
      ) : (
        <section className="ipad-edition__cinema-hero ipad-edition__cinema-hero--empty" aria-label="精选影片">
          <div className="ipad-edition__cinema-hero-copy" role="status">
            <p className="ipad-edition__cinema-hero-kicker">LIBRETV · 精选推荐</p>
            <h1>{trending.isLoading || featured.isLoading ? '正在为你准备影院' : '精选内容暂不可用'}</h1>
            <p>{trending.isLoading || featured.isLoading ? '正在获取近期热门影视…' : '热门推荐暂时不可用，请稍后重试。'}</p>
            {!trending.isLoading && !featured.isLoading ? (
              <button type="button" onClick={() => { void trending.refetch(); void featured.refetch(); }}>重新加载</button>
            ) : null}
          </div>
        </section>
      )}

      {error ? <p className="ipad-edition__rail-message" role="alert">{error}</p> : null}

      {renderRail('ipad-popular-movies', '今日热门', movieItems, trending.isLoading || featured.isLoading, trending.isError && featured.isError, async () => { await Promise.all([trending.refetch(), featured.refetch()]); })}

      <IpadEditionContinueWatching />

      <div ref={secondaryRoot} data-ipad-rail-priority="deferred" />
      {renderRail('ipad-popular-series', '热门剧集', (trending.data?.series.length ? trending.data.series : (series.data?.items ?? [])).filter((item, index, list) => Boolean(item.id && item.title?.trim() && item.cover?.trim()) && list.findIndex((candidate) => candidate.id === item.id) === index), (!secondaryVisible || trending.isLoading || series.isLoading), trending.isError && series.isError, async () => { await Promise.all([trending.refetch(), series.refetch()]); })}
      <div ref={releasesRoot} data-ipad-rail-priority="releases" />
      {renderRail('ipad-new-releases', '美国 · 中国最新上映', latestItems, !releasesVisible || latestUS.isLoading || latestCN.isLoading, latestUS.isError && latestCN.isError, async () => { await Promise.all([latestUS.refetch(), latestCN.refetch()]); }, true, LATEST_RELEASE_RAIL_SIZE)}

      <section ref={calendarRoot} className="ipad-edition__rail-section" id="ipad-anime-calendar" aria-labelledby="ipad-anime-title">
        <div className="ipad-edition__section-heading">
          <h2 id="ipad-anime-title">今日新番</h2>
        </div>
        {!calendarVisible || calendar.isLoading ? (
          <div className="ipad-edition__rail-message" role="status">正在读取每日放送…</div>
        ) : calendar.isError ? (
          <div className="ipad-edition__rail-message" role="status">新番日历暂时不可用。<button type="button" onClick={() => void calendar.refetch()}>重新加载</button></div>
        ) : todayItems.length ? (
          <div className="ipad-edition__anime-grid">
            {todayItems.slice(0, 5).map((item) => (
              <button type="button" className="ipad-edition__anime-card appearance-none border-0 bg-transparent p-0 text-left font-[inherit] text-inherit" data-ipad-poster-slot="anime" data-poster-url={item.cover ?? ''} aria-label={'查看 ' + item.title + ' 的详情'} aria-busy={pendingTitle === item.title} disabled={Boolean(pendingTitle)} onClick={() => void openPoster(item, { provider: 'bangumi' })} key={item.id}>
                <PosterRenderer variant="anime" asset={fromBangumiItem(item)} url={item.cover} hdrUrl={item.coverHdr} mode={imageProxyMode} customProxy={customImageProxy} alt={item.title} />
                <strong>{item.title}</strong>
              </button>
            ))}
          </div>
        ) : (
          <div className="ipad-edition__rail-message">今天暂无可展示的新番条目。</div>
        )}
      </section>
    </div>
    </SeededArtworkReadyContext.Provider>
  );
}
