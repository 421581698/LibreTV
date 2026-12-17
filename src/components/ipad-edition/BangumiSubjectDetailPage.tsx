'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { officialImage } from '@/lib/poster/popular-image-plan.mjs';
import { nativeVoiceCast, type BangumiPart, type NativePart } from '@/lib/ipad-edition/bangumi-native';
import { buildWatchUrl, validateSourceUrl } from '@/lib/utils';
import { fromBangumiMedia } from '@/core/adapters/bangumi';
import { resolveMedia } from '@/core/media/resolve-media';
import { findMediaRouteDecision, appendMediaIdentityParams } from '@/core/playback/verified-media';
import { IpadCinemaDetailLayout } from '@/components/ipad-edition/IpadCinemaDetailLayout';
import { IpadCinemaCastRow } from '@/components/ipad-edition/IpadCinemaCastRow';
import { rankMovieCandidatesByQuality } from '@/lib/playback-telemetry';
import { resolveSource, useAppStore, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import type { SourceConfig } from '@/lib/types';

type BangumiSubject = {
  id: number;
  name?: string;
  name_cn?: string;
  summary?: string;
  date?: string;
  platform?: string;
  total_episodes?: number;
  images?: { large?: string; common?: string; medium?: string };
  rating?: { score?: number; total?: number };
  tags?: { name?: string; count?: number }[];
  infobox?: { key?: string; value?: unknown }[];
};

class BangumiRequestError extends Error {
  constructor(public readonly status:number, public readonly retryAfterMs:number, message:string) { super(message); }
}
async function requireBangumiResponse(response:Response) {
  if(response.ok)return response;
  const after=response.headers.get('Retry-After');
  const ms=after&&/^\d+$/.test(after)?Number(after)*1000:after?Math.max(1000,Date.parse(after)-Date.now()):response.status===503?1000:60000;
  throw new BangumiRequestError(response.status,Number.isFinite(ms)?ms:60000,'Bangumi 资料暂不可用');
}
const bangumiRetry = (count:number,error:Error) => count<1 && error instanceof BangumiRequestError &&
  (error.status===429||error.status===503) && error.retryAfterMs<=3000;
const bangumiRetryDelay = (_count:number,error:Error) => error instanceof BangumiRequestError?error.retryAfterMs:1000;

function useBangumiPart(id:string,part:BangumiPart,enabled:boolean){
  return useQuery({queryKey:['bangumi-subject-part',id,part],enabled,staleTime:60*60_000,retry:bangumiRetry,retryDelay:bangumiRetryDelay,queryFn:async({signal})=>{
    const response=await fetch('/api/bangumi/subject?'+new URLSearchParams({id,part}),{signal});
    await requireBangumiResponse(response);
    const value=await response.json() as NativePart;
    if(value.subjectId!==Number(id)||value.part!==part||!Array.isArray(value.items))throw Error('Bangumi 辅助资料身份不一致');
    return value;
  }});
}

export function BangumiSubjectDetailPage({ id, titleFallback, posterFallback }: {
  id: string;
  titleFallback: string;
  posterFallback: string;
}) {
  const router = useRouter();
  const selectedKeys = useAppStore((state) => state.selectedKeys);
  const customAPIs = useAppStore((state) => state.customAPIs);
  const envSources = useAppStore((state) => state.envSources);
  const sourceHealth = useAppStore((state) => state.sourceHealth);
  const subscriptions = useAppStore((state) => state.subscriptions);
  const yellowFilter = useAppStore((state) => state.yellowFilter);
  const playbackHealth = useAppStore((state) => state.playbackHealth);
  const playbackResourceHealth = useAppStore((state) => state.playbackResourceHealth);
  const imageProxyMode = useAppStore((state) => state.imageProxyMode);
  const customImageProxy = useAppStore((state) => state.customImageProxy);
  const qualityMap = useAppStore((state) => state.qualityMap);
  const nativeEnabled=/^[1-9]\d{0,11}$/.test(id);
  const core = useQuery({
    queryKey:['bangumi-subject',id], enabled:nativeEnabled, staleTime:60*60_000,
    retry:bangumiRetry,retryDelay:bangumiRetryDelay,
    queryFn:async({signal})=>{
      const response=await fetch('/api/bangumi/subject?' + new URLSearchParams({ id }), {signal});
      await requireBangumiResponse(response);
      const value=await response.json() as BangumiSubject;
      if(value.id!==Number(id)||!(value.name||value.name_cn))throw Error('Bangumi 作品资料身份不一致');
      return value;
    },
  });
  const subject=core.data?.id===Number(id)?core.data:null;
  const characters=useBangumiPart(id,'characters',nativeEnabled);
  const persons=useBangumiPart(id,'persons',nativeEnabled);
  const relations=useBangumiPart(id,'relations',nativeEnabled);
  const episodes=useInfiniteQuery({
    queryKey:['bangumi-subject-part',id,'episodes'],enabled:nativeEnabled,initialPageParam:0,staleTime:60*60_000,retry:bangumiRetry,retryDelay:bangumiRetryDelay,
    queryFn:async({signal,pageParam})=>{
      const response=await fetch('/api/bangumi/subject?'+new URLSearchParams({id,part:'episodes',offset:String(pageParam)}),{signal});
      await requireBangumiResponse(response);
      const value=await response.json() as NativePart;
      if(value.subjectId!==Number(id)||value.part!=='episodes'||!Array.isArray(value.items))throw Error('剧集身份不一致');
      return value;
    },
    getNextPageParam:(last)=>last.nextOffset,
  });
  const episodeItems=useMemo(()=>Array.from(new Map(episodes.data?.pages.flatMap(page=>page.items).map(item=>[item.id,item])??[]).values()),[episodes.data]);
  const episodeTotal=episodes.data?.pages[0]?.total;
  const voiceCast=useMemo(()=>nativeVoiceCast(characters.data?.items??[]),[characters.data]);
  const coreType = /剧场版|电影|movie|film/i.test(subject?.platform || '') ? 'movie' : 'tv';
  const coreMedia = useMemo(() => subject ? fromBangumiMedia(subject,id,coreType) : null, [subject,id,coreType]);
  const coreDisplay = useMemo(() => coreMedia ? resolveMedia(coreMedia,titleFallback) : null, [coreMedia,titleFallback]);
  const [starting, setStarting] = useState(false);
  const [status, setStatus] = useState('');
  const playbackRequest = useRef<AbortController | null>(null);
  const routeScan = useRef<{ mediaId: string; sources: SourceConfig[]; yellowFilter: boolean;
    controller: AbortController; promise: ReturnType<typeof findMediaRouteDecision> } | null>(null);
  useEffect(() => () => playbackRequest.current?.abort(), []);
  const [matchedArtwork, setTmdbArtwork] = useState<{
    subjectId:number;
    id: number;
    poster: string;
    backdrop: string;
    cast: { id: number; name: string; character?: string; profile_path?: string | null }[];
  } | null>(null);

  const tmdbArtwork=matchedArtwork?.subjectId===Number(id)?matchedArtwork:null;

  const sources = useMemo(() => selectedKeys
    .map((key) => resolveSource({ customAPIs, envSources }, key))
    .filter((source): source is SourceConfig => Boolean(source && validateSourceUrl(source.url)
      && !isSourceDisabled({ sourceHealth }, source.key)
      && !isInDisabledSubscription({ subscriptions }, source.key))),
  [selectedKeys, customAPIs, envSources, sourceHealth, subscriptions]);

  // The subject identity must arrive before searching (movie vs series matters).
  // Search runs during detail browsing; selection completes before any preload.
  useEffect(() => {
    if (!coreMedia?.aliases.length || !sources.length) return;
    const controller = new AbortController();
    const promise = findMediaRouteDecision(coreMedia, {
      sources, yellowFilter, signal: controller.signal, budgetMs: 17_000,
      routeEvidence: { sourceHealth: playbackHealth, resourceHealth: playbackResourceHealth, qualityMap },
      rank: items => rankMovieCandidatesByQuality(items, qualityMap, playbackHealth,
        Date.now(), playbackResourceHealth),
    });
    const entry = { mediaId: coreMedia.id, sources, yellowFilter, controller, promise };
    routeScan.current = entry;
    return () => {
      controller.abort();
      if (routeScan.current === entry) routeScan.current = null;
    };
  }, [coreMedia, sources, yellowFilter, qualityMap, playbackHealth, playbackResourceHealth]);

  // Bangumi subject ID remains the authoritative anime identity. TMDB is only
  // used as a high-resolution artwork enhancement after an exact title/year match.
  useEffect(() => {
    if (!subject) return;
    const matchTitle = subject.name_cn?.trim() || subject.name?.trim() || titleFallback.trim();
    if (!matchTitle) return;
    const controller = new AbortController();
    setTmdbArtwork(null);
    const mediaType = /剧场版|电影|movie|film/i.test(subject.platform || '') ? 'movie' : 'tv';
    const params = new URLSearchParams({ title: matchTitle, type: mediaType });
    if (subject.name && subject.name !== matchTitle) params.set('alternateTitle', subject.name);
    const year = subject.date?.slice(0, 4);
    if (year && /^\d{4}$/.test(year)) params.set('year', year);
    fetch('/api/tmdb/match?' + params.toString(), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('TMDB artwork match unavailable');
        return response.json() as Promise<{ match: { id: number; posterUrl?: string; backdropUrl?: string } | null }>;
      })
      .then(async ({ match }) => {
        if (!match || !Number.isInteger(match.id) || match.id <= 0) return;
        const original=(url?:string)=>{const valid=officialImage(url);return valid&&new URL(valid).pathname.startsWith('/t/p/original/')?valid:'';};
        const poster=original(match.posterUrl),backdrop=original(match.backdropUrl);
        if (!controller.signal.aborted) setTmdbArtwork({subjectId:subject.id,id:match.id,poster,backdrop,cast:[]});
        const response = await fetch('/api/tmdb/details?' + new URLSearchParams({ id: String(match.id), type: mediaType }), { signal: controller.signal });
        if (!response.ok) throw new Error('TMDB artwork details unavailable');
        const metadata = await response.json() as {
          poster_path?: string | null;
          backdrop_path?: string | null;
          credits?: { cast?: { id: number; name: string; character?: string; profile_path?: string | null }[] };
        };
        if (controller.signal.aborted) return;
        setTmdbArtwork({
          subjectId:subject.id,
          id: match.id,
          poster: poster || (metadata.poster_path ? original('https://image.tmdb.org/t/p/original' + metadata.poster_path) : ''),
          backdrop: backdrop || (metadata.backdrop_path ? original('https://image.tmdb.org/t/p/original' + metadata.backdrop_path) : ''),
          cast: (metadata.credits?.cast || []).slice(0, 18),
        });
      })
      .catch(() => { /* Bangumi artwork remains the safe fallback. */ });
    return () => controller.abort();
  }, [subject, titleFallback]);

  const startPlayback = async () => {
    if (starting) return;
    if (!sources.length) {
      setStatus('尚未启用可用点播源，请先在设置中启用点播源。');
      return;
    }
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    playbackRequest.current?.abort();
    playbackRequest.current = controller;
    setStarting(true);
    setStatus('正在查找资源并评估历史播放流畅度…');
    try {
      // Bangumi names belong to the same subject ID; no guessed title aliases.
      if (!coreMedia) throw new Error('影视档案尚未加载完成');
      const title = coreDisplay?.title || titleFallback;
      const warm = routeScan.current;
      const prepared = warm && warm.mediaId === coreMedia.id && warm.sources === sources &&
        warm.yellowFilter === yellowFilter && !warm.controller.signal.aborted
        ? await warm.promise : undefined;
      const decision = prepared ?? await findMediaRouteDecision(coreMedia, {
        sources, yellowFilter, signal: controller.signal, budgetMs: 17_000,
        routeEvidence: { sourceHealth: playbackHealth, resourceHealth: playbackResourceHealth, qualityMap },
        rank: items => rankMovieCandidatesByQuality(items, qualityMap, playbackHealth,
          Date.now(), playbackResourceHealth),
      });
      const match = decision.primary;
      if (controller.signal.aborted) return;
      if (!match) {
        setStatus('未找到通过身份核验且包含可播放分集的资源，请稍后重试。');
        return;
      }
      const url = buildWatchUrl({
        sourceKey: match.source.key, vodId: match.item.vodId, index: 0,
        title, sourceUrl: match.item.sourceUrl || match.source.url,
      }).replace('/watch?', '/ipad-edition/watch?');
      const params = new URLSearchParams(url.split('?')[1] || '');
      appendMediaIdentityParams(params, coreMedia, match.item.year);
      router.push('/ipad-edition/watch?' + params.toString());
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof Error ? error.message : '播放资源查询失败，请稍后重试。');
    } finally {
      window.clearTimeout(timeout);
      if (timedOut && playbackRequest.current === controller) {
        setStatus('自动资源核验超时；请稍后重新点击播放。');
        setStarting(false);
      } else if (!controller.signal.aborted) {
        setStarting(false);
      }
    }
  };

  const title = coreDisplay?.title || titleFallback;
  const directors=(persons.data?.items??[]).filter(person=>/^(导演|監督|监督|Director)$/i.test(person.role??'')).map(person=>person.name);
  const poster = tmdbArtwork?.poster || subject?.images?.large || subject?.images?.common || subject?.images?.medium || posterFallback;
  const year = subject?.date?.slice(0, 4) || '';
  const tags = (subject?.tags || []).slice(0, 16).map((tag) => tag.name).filter((tag): tag is string => Boolean(tag));

  if (nativeEnabled && core.isPending) return <main className="ipad-detail-state">正在加载新番资料…</main>;
  if (!subject) return <main className="ipad-detail-state"><button onClick={() => router.back()}>‹ 返回</button><p className="mt-8">{core.error?.message || '新番资料暂时不可用'}</p><button type="button" onClick={() => void core.refetch()}>重试</button></main>;

  return (
    <IpadCinemaDetailLayout
      title={title}
      eyebrow="ANIME · BANGUMI"
      backdropUrl={tmdbArtwork?.backdrop || undefined}
      posterUrl={poster || undefined}
      imageMode={imageProxyMode}
      customImageProxy={customImageProxy}
      originalTitle={subject.name && subject.name !== title ? subject.name : undefined}
      metadata={
        <>
          {year && <span>{year}</span>}
          <span>{subject.total_episodes ? subject.total_episodes + ' 集' : '集数待定'}</span>
          <span className="ipad-cinema-rating">★ {(subject.rating?.score || 0).toFixed(1)}</span>
        </>
      }
      overview={subject.summary || undefined}
      credits={directors.length?<p><span>导演</span>{directors.join('、')}</p>:undefined}
      actions={
        <>
          <button type="button" onClick={() => void startPlayback()} disabled={starting} className="ipad-cinema-play">
            {starting ? '正在查找资源…' : '▶ 开始播放'}
          </button>
          {status ? <span className="ipad-cinema-status" role="status" aria-live="polite">{status}</span> : null}
        </>
      }
      onBack={() => router.back()}
    >
      <section className="ipad-cinema-info" aria-label="作品资料">
        <dl>
          <div><dt>年份</dt><dd>{year || '暂无数据'}</dd></div>
          <div><dt>集数</dt><dd>{subject.total_episodes || '待定'}</dd></div>
          <div><dt>放送平台</dt><dd>{subject.platform || '暂无数据'}</dd></div>
          <div><dt>评分</dt><dd>{(subject.rating?.score || 0).toFixed(1)}</dd></div>
        </dl>
      </section>
      <IpadCinemaCastRow
        actors={voiceCast.length?voiceCast:(tmdbArtwork?.cast || []).map((actor) => ({
          id: actor.id,
          name: actor.name,
          role: actor.character,
          imageUrl: actor.profile_path ? 'https://image.tmdb.org/t/p/w342' + actor.profile_path : '',
        }))}
        imageMode={imageProxyMode}
        customImageProxy={customImageProxy}
      />
      <IpadCinemaCastRow heading="动漫角色" actors={characters.data?.items??[]} imageMode={imageProxyMode} customImageProxy={customImageProxy} />
      <IpadCinemaCastRow heading="制作人员" actors={persons.data?.items??[]} imageMode={imageProxyMode} customImageProxy={customImageProxy} />
      <IpadCinemaCastRow heading="关联作品" actors={relations.data?.items??[]} imageMode={imageProxyMode} customImageProxy={customImageProxy} onSelect={(relatedId)=>{
        const work=relations.data?.items.find(item=>item.id===relatedId);
        if(work)router.push('/ipad-edition/detail?'+new URLSearchParams({bangumiId:String(work.id),title:work.name,...(work.imageUrl?{pic:work.imageUrl}:{})}).toString());
      }} />
      {episodeItems.length || episodes.hasNextPage || episodes.isError ? <section className="ipad-cinema-info" aria-label="剧集资料"><h2>剧集资料</h2><dl>{episodeItems.map(episode=><div key={episode.id}><dt>{episode.sort!==undefined?'第 '+episode.sort+' 集':'剧集'}{episode.airdate?' · '+episode.airdate:''}</dt><dd>{episode.name||'暂无标题'}</dd></div>)}</dl>{typeof episodeTotal==='number'&&episodeTotal>episodeItems.length?<p>已展示 {episodeItems.length} / {episodeTotal} 集资料</p>:null}{episodes.isError&&!episodes.hasNextPage?<button type="button" onClick={()=>void episodes.refetch()}>重试剧集资料</button>:null}{episodes.hasNextPage?<button type="button" disabled={episodes.isFetchingNextPage} onClick={()=>void episodes.fetchNextPage()}>{episodes.isFetchingNextPage?'加载中…':episodes.isFetchNextPageError?'重试加载更多剧集':'加载更多剧集'}</button>:null}</section>:null}
      {[{query:characters,label:'角色与配音'},{query:persons,label:'制作人员'},{query:relations,label:'关联作品'}].filter(({query})=>query.isError).map(({query,label})=><p key={label} className="ipad-cinema-status" role="status">{label}暂不可用 <button type="button" onClick={()=>void query.refetch()}>重试</button></p>)}
      {tags.length ? (
        <section className="ipad-cinema-tags ipad-cinema-section">
          <h2>作品标签</h2>
          <div className="flex flex-wrap gap-2">{tags.map((tag) => <span key={tag} className="rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm text-white/75">{tag}</span>)}</div>
        </section>
      ) : null}
    </IpadCinemaDetailLayout>
  );
}
