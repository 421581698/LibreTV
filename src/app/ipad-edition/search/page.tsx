'use client';

import './search.css';
import { useQuery } from '@tanstack/react-query';
import { homeTrendingQueryOptions } from '@/lib/ipad-edition/home-trending-query';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PosterRenderer } from '@/components/ipad-edition/PosterRenderer';
import { useFridayGlass } from '@/components/friday/FridayGlassProvider';
import { api } from '@/lib/client-api';
import { resolveSource, useAppStore } from '@/lib/store';
import { validateSourceUrl } from '@/lib/utils';
import { useIpadEditionPosterNavigation } from '@/components/ipad-edition/useIpadEditionPosterNavigation';
import type { DoubanItem, SearchResultItem } from '@/lib/types';
import { fromCmsSearchResult, fromTmdbItem } from '@/lib/poster';
import { appendIpadIdentityParams } from '@/core/playback/route-identity';

const phoneGenres = [['动作',28],['剧情',18],['儿童与家庭',10751],['喜剧',35],['爱情',10749],['科幻',878],['动画',16],['悬疑惊悚',53],['纪录片',99],['冒险',12],['奇幻',14],['恐怖',27]] as const;

function IpadSearchContent() {
  const { preferences } = useFridayGlass();
  const params = useSearchParams();
  const router = useRouter();
  const initial = params.get('q') ?? '';
  const [query, setQuery] = useState(initial);
  const [phone, setPhone] = useState<boolean | null>(null);
  const browsingCategories = !query.trim();
  const [scrolled, setScrolled] = useState(false);
  const composing = useRef(false);
  const [genreItems, setGenreItems] = useState<Record<number, DoubanItem[]>>({});
  const trending = useQuery({
    ...homeTrendingQueryOptions(),
    enabled: phone === false && browsingCategories,
  });
  const popular = (trending.data?.movies ?? []).filter(item => item.cover).slice(0, 8);
  const [genre, setGenre] = useState<number | null>(null);
  const [genreLoading, setGenreLoading] = useState(false);
  const [genreNear,setGenreNear]=useState(false);
  const desktopGenreRoot=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const root=desktopGenreRoot.current;
    if(phone!==false||!browsingCategories||!root)return;
    if(typeof IntersectionObserver==='undefined'){setGenreNear(true);return;}
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){setGenreNear(true);observer.disconnect();}},{rootMargin:'120px 0px'});
    observer.observe(root);
    return()=>observer.disconnect();
  },[phone,browsingCategories]);
  const { openPoster, error: posterError } = useIpadEditionPosterNavigation();
  const loadedGenres = useRef(new Set<number>());
  useEffect(() => {
    // Do not let hidden category artwork compete with a real keyword search.
    if (phone === null || !browsingCategories || (phone===false&&!genreNear)) {
      setGenreLoading(false);
      return;
    }
    const desktopGenres = new Set([28, 18, 35, 878, 53, 10749, 16, 99]);
    const visibleGenres = phoneGenres.filter(([, id]) => (phone || desktopGenres.has(id)) && !loadedGenres.current.has(id));
    const controller = new AbortController();
    setGenreLoading(true);
    void (async () => {
      for (let i = 0; i < visibleGenres.length; i += 3) {
        if (controller.signal.aborted) return;
        await Promise.all(visibleGenres.slice(i, i + 3).map(async ([, id]) => {
          try {
            const response = await fetch('/api/tmdb/discover?type=movie&region=GLOBAL&genre=' + id, { signal: controller.signal });
            if (!response.ok) return;
            const data = await response.json() as { items?: DoubanItem[] };
            if (!controller.signal.aborted && Array.isArray(data.items)) {
              loadedGenres.current.add(id);
              setGenreItems(prev => ({ ...prev, [id]: data.items! }));
            }
          } catch { /* Missing artwork remains a labeled fallback. */ }
        }));
      }
      if (!controller.signal.aborted) setGenreLoading(false);
    })();
    return () => controller.abort();
  }, [phone, browsingCategories,genreNear]);
  useEffect(() => {
    setPhone(/iPhone|iPod|Android.*Mobile/i.test(navigator.userAgent));
    const update = () => setScrolled(window.scrollY > 48 || (document.scrollingElement?.scrollTop ?? 0) > 48);
    window.addEventListener('scroll', update, true);
    update();
    return () => window.removeEventListener('scroll', update, true);
  }, []);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [catalogueResults,setCatalogueResults]=useState<DoubanItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [hasSearched, setHasSearched] = useState(false);
  const activeController = useRef<AbortController | null>(null);
  const requestId = useRef(0);
  const ownUrlUpdate = useRef<string | null>(null);
  const customAPIs = useAppStore((s) => s.customAPIs);
  const envSources = useAppStore((s) => s.envSources);
  const selectedKeys = useAppStore((s) => s.selectedKeys);
  const yellowFilter = useAppStore((s) => s.yellowFilter);
  const imageProxyMode = useAppStore((s) => s.imageProxyMode);
  const customImageProxy = useAppStore((s) => s.customImageProxy);
  const sources = useMemo(() => {
    const seen = new Set<string>();
    return selectedKeys.map((key) => resolveSource({ customAPIs, envSources }, key)).filter((source): source is NonNullable<typeof source> => {
      if (!source || !validateSourceUrl(source.url) || seen.has(source.key)) return false;
      seen.add(source.key);
      return true;
    });
  }, [selectedKeys, customAPIs, envSources]);
  const sourceSignature = sources.map((source) => source.key + ':' + source.url).join('|');
  const lastSourceSignature = useRef<string | null>(null);

  const runSearch = async (term: string) => {
    const value = term.trim().slice(0, 50);
    setQuery(value);
    setGenre(null);
    activeController.current?.abort();
    const currentRequest = ++requestId.current;
    activeController.current = null;
    if (!value) {
      setResults([]); setCatalogueResults([]);
      setError(''); setWarning('');
      setHasSearched(false);
      setLoading(false);
      return;
    }
    setHasSearched(true);
    setResults([]); setCatalogueResults([]);
    setError(''); setWarning('');
    if (value !== initial) {
      ownUrlUpdate.current = value;
      router.replace('/ipad-edition/search?' + new URLSearchParams({ q: value }).toString(), { scroll: false });
    }
    const controller = new AbortController();
    activeController.current = controller;
    setLoading(true);
    if(!sources.length){
      try{
        const response=await fetch('/api/tmdb/search?'+new URLSearchParams({mode:'catalogue',query:value}),{signal:controller.signal});
        const payload=await response.json() as {mode?:string;items?:DoubanItem[];error?:string};
        if(!response.ok||payload.mode!=='catalogue'||!Array.isArray(payload.items))throw Error(payload.error||'影视目录暂不可用');
        if(!controller.signal.aborted&&currentRequest===requestId.current)setCatalogueResults(payload.items.filter(item=>item.provider==='tmdb'&&typeof item.isTv==='boolean'));
      }catch(reason){
        if(!controller.signal.aborted&&currentRequest===requestId.current)setError(reason instanceof Error?reason.message:'影视目录检索失败');
      }finally{
        if(currentRequest===requestId.current){activeController.current=null;setLoading(false);}
      }
      return;
    }
    const partial = new Map<string, SearchResultItem>();
    try {
      const response = await api.search(value, sources, yellowFilter, {
        signal: controller.signal,
        requireComplete: true,
        onSource: (outcome) => {
          if (controller.signal.aborted || currentRequest !== requestId.current || !outcome.ok) return;
          for (const item of outcome.list) {
            if (!item.sourceKey || !item.vodId) continue;
            const key = JSON.stringify([item.sourceKey, item.vodId]);
            if (!partial.has(key)) partial.set(key, item);
          }
          setResults(Array.from(partial.values()));
        },
      });
      if (controller.signal.aborted || currentRequest !== requestId.current) return;
      setResults(response.list ?? []);
      const failures = response.failures ?? [];
      if (failures.length && !response.list?.length) setError('部分或全部资源源请求失败，无法确认是否存在匹配内容，请重试。');
      else if (failures.length) setWarning(`${failures.length} 个资源源请求失败，结果可能不完整。`);
    } catch (reason) {
      if (controller.signal.aborted || currentRequest !== requestId.current) return;
      if (partial.size) {
        setWarning('搜索连接提前中断，已显示真实返回的结果，结果可能不完整。');
      } else {
        setResults([]); setCatalogueResults([]);
        setError(reason instanceof Error ? reason.message : '搜索失败，请稍后重试。');
      }
    } finally {
      if (currentRequest === requestId.current) {
        activeController.current = null;
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    // Keep search state synchronized with browser Back/Forward navigation.
    if (ownUrlUpdate.current === initial) {
      ownUrlUpdate.current = null;
      return;
    }
    ownUrlUpdate.current = null;
    if (initial.trim()) {
      void runSearch(initial);
    } else {
      activeController.current?.abort();
      activeController.current = null;
      requestId.current += 1;
      setQuery('');
      setResults([]); setCatalogueResults([]);
      setError(''); setWarning('');
      setHasSearched(false);
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  // Enabled sources can change without a route change. Re-run the visible
  // query instead of continuing to show results from a stale source set.
  useEffect(() => {
    const signature = sourceSignature + ':' + yellowFilter;
    if (lastSourceSignature.current === null) {
      lastSourceSignature.current = signature;
      return;
    }
    if (lastSourceSignature.current === signature) return;
    lastSourceSignature.current = signature;
    if (initial.trim() && hasSearched) void runSearch(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceSignature, yellowFilter]);

  useEffect(() => () => activeController.current?.abort(), []);

  // Poster selection is navigation-only. Resource details and playback must
  // remain behind the explicit Start Playback action on the detail page.
  const openPlayback = (item: SearchResultItem) => {
    const next = new URLSearchParams({
      source: item.sourceKey,
      id: item.vodId,
      title: item.name,
      sourceName: item.sourceName || item.sourceKey,
    });
    if (item.pic) next.set('pic', item.pic);
    if (item.sourceUrl) next.set('sourceUrl', item.sourceUrl);
    const category = item.typeName || '';
    const type = /电视剧|電視劇|连续剧|連續劇|影集|剧集|劇集|短剧|短劇|tv|series/i.test(category)
      ? 'tv' : /电影|電影|movie|film/i.test(category) ? 'movie' : undefined;
    appendIpadIdentityParams(next, {
      titles: [item.name], year: item.year?.match(/(?:19|20)\d{2}/)?.[0], type,
    });
    router.push('/ipad-edition/detail?' + next.toString());
  };

  const categories = [
    ['动作', '动作电影', 28], ['剧情', '剧情电影', 18], ['喜剧', '喜剧电影', 35], ['科幻', '科幻电影', 878],
    ['悬疑', '悬疑电影', 53], ['爱情', '爱情电影', 10749], ['动画', '动画电影', 16], ['纪录片', '纪录片', 99],
  ] as const;

  return (
    <div className="ipad-edition__page ipad-edition__search-page" data-phone-search={phone ? "true" : undefined} data-search-scrolled={scrolled ? "true" : "false"}>
      <header className="ipad-edition__page-heading">
        <p className="ipad-edition__eyebrow">DISCOVER SOMETHING NEW</p>
        <h1>搜索</h1>
        <p>{sources.length?'跨已启用的点播源搜索电影、剧集与动画。':'搜索真实影视目录；播放需自行配置点播源。'}</p>
      </header>
      <form className="ipad-edition__search-form" data-friday-material={preferences.material} onSubmit={(event) => { event.preventDefault(); if (!composing.current) { void runSearch(query); if (phone && document.activeElement instanceof HTMLElement) document.activeElement.blur(); } }}>
        <span aria-hidden="true">
          <svg viewBox="0 0 24 24">
            <circle cx="10.8" cy="10.8" r="6.7" />
            <path d="m15.8 15.8 4.2 4.2" />
          </svg>
        </span>
        <input value={query} maxLength={50} onChange={(event) => { activeController.current?.abort(); activeController.current = null; requestId.current += 1; setLoading(false); setQuery(event.target.value); if (phone) setGenre(null); setHasSearched(false); setResults([]); setCatalogueResults([]); setError(''); setWarning(''); if (!event.target.value.trim() && initial) { ownUrlUpdate.current = ''; router.replace('/ipad-edition/search', { scroll: false }); } }} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} enterKeyHint="search" placeholder={phone ? "节目、电影等" : "搜索片名、演员或关键词…"} aria-label="搜索影视内容" />
        {query ? <button type="button" onClick={() => { activeController.current?.abort(); activeController.current = null; requestId.current += 1; setLoading(false); setQuery(''); setResults([]); setCatalogueResults([]); setError(''); setWarning(''); setHasSearched(false); router.replace('/ipad-edition/search'); }} aria-label="清空搜索">{phone ? "×" : "清空"}</button> : null}
        <button type="submit" className="ipad-search-submit" disabled={loading || !query.trim()}>{loading ? '搜索中…' : '搜索'}</button>
      </form>
      {!query.trim() && phone ? (
        <section className="phone-genre-area" aria-label="影视分类">
          {genre === null ? <div className="phone-genre-grid">{phoneGenres.map(([label, id]) => <button key={id} type="button" onClick={() => setGenre(id)}>{genreItems[id]?.[0]?.cover && <PosterRenderer variant="poster" url={genreItems[id][0].cover} mode={imageProxyMode} customProxy={customImageProxy} alt="" />}<strong>{label}</strong></button>)}</div> : <><button type="button" className="phone-genre-back" onClick={() => setGenre(null)}>‹ 全部分类</button><h2>{phoneGenres.find(([, id]) => id === genre)?.[0]}</h2><div className="phone-genre-grid">{(genreItems[genre] ?? []).map(item => <button type="button" key={item.id} onClick={() => openPoster(item, { provider: 'tmdb', type: 'movie' })} aria-label={item.title}><PosterRenderer variant="poster" url={item.cover} mode={imageProxyMode} customProxy={customImageProxy} alt={item.title} /><strong>{item.title}</strong></button>)}</div>{!genreItems[genre]?.length && <p role="status">{genreLoading ? '加载中…' : '分类暂不可用，请稍后刷新重试。'}</p>}{posterError && <p role="alert">{posterError}</p>}</>}
        </section>
      ) : !query.trim() ? (
        <section className="ipad-edition__category-area">
          {popular.length > 0 && <><h2>热门影片</h2><div className="desktop-search-popular">{popular.map(item => <button type="button" key={item.id} aria-label={item.title} onClick={() => void openPoster(item, { provider: 'tmdb', type: 'movie' })}><PosterRenderer variant="poster" url={item.cover} mode={imageProxyMode} customProxy={customImageProxy} alt={item.title}/><strong>{item.title}</strong></button>)}</div></>}
          <h2>浏览分类</h2>
          <div className="desktop-search-genres" ref={desktopGenreRoot}>{categories.map(([label, term, id]) => <button key={label} type="button" onClick={() => void runSearch(term)}>{genreItems[id]?.[0]?.cover && <PosterRenderer variant="poster" url={genreItems[id][0].cover} mode={imageProxyMode} customProxy={customImageProxy} alt=""/>}<strong>{label}</strong></button>)}</div>
          {posterError && <p role="alert">{posterError}</p>}
        </section>
      ) : null}
      {error ? (
        <div className="ipad-edition__rail-message" role="alert">
          <p>{error}</p>
          <button type="button" onClick={() => void runSearch(query)}>重试搜索</button>
          {!sources.length?<a href="/ipad-edition/settings">前往设置资源源</a>:null}
        </div>
      ) : null}
      {warning ? <div role="status" className="ipad-edition__rail-message">{warning}</div> : null}
      {loading ? <div className="ipad-edition__rail-message" role="status">{sources.length?'正在检索已启用的资源源…':'正在检索影视目录…'}</div> : null}
      {!loading && !error && hasSearched && query.trim() && results.length === 0 && catalogueResults.length===0 ? <div className="ipad-edition__rail-message">没有找到匹配内容，试试更短的片名或其他关键词。</div> : null}
      {catalogueResults.length ? <section className="ipad-edition__search-results" aria-label="搜索结果"><div className="ipad-edition__section-heading"><div><p className="ipad-edition__eyebrow">RESULTS</p><h2>搜索结果 <small>({catalogueResults.length})</small></h2></div></div><div className="ipad-edition__result-grid">{catalogueResults.map(item=><button className="ipad-edition__result-card" type="button" data-catalogue-result="tmdb" key={(item.isTv?'tv:':'movie:')+item.id} onClick={()=>openPoster(item,{provider:'tmdb',type:item.isTv?'tv':'movie'})}><PosterRenderer variant="result" frameClassName="ipad-edition__result-poster" asset={fromTmdbItem(item)} url={item.cover} mode={imageProxyMode} customProxy={customImageProxy} alt={item.title}/><strong>{item.title}</strong><small>{item.isTv?'电视剧':'电影'} · TMDB</small></button>)}</div></section>:null}
      {results.length ? (
        <section className="ipad-edition__search-results" aria-label="搜索结果">
          <div className="ipad-edition__section-heading"><div><p className="ipad-edition__eyebrow">RESULTS</p><h2>搜索结果 <small>({results.length})</small></h2></div></div>
          <div className="ipad-edition__result-grid">
            {results.map((item, index) => <button className="ipad-edition__result-card" type="button" key={item.sourceKey + ':' + item.vodId + ':' + index} onClick={() => openPlayback(item)}>
              <PosterRenderer variant="result" frameClassName="ipad-edition__result-poster" asset={fromCmsSearchResult(item)} url={item.pic} mode={imageProxyMode} customProxy={customImageProxy} alt={item.name} />
              <strong>{item.name}</strong><small>{[item.year, item.typeName, item.remarks, item.sourceName].filter(Boolean).join(' · ')}</small>
            </button>)}
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function IpadEditionSearchPage() {
  return <Suspense fallback={<div className="ipad-edition__rail-message">正在打开搜索…</div>}><IpadSearchContent /></Suspense>;
}
