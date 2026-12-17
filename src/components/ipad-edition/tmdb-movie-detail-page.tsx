'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { db, addFavorite, removeFavorite } from '@/lib/db';
import { favoriteIdFor } from '@/lib/favorite-id';
import { useLiveQuery } from 'dexie-react-hooks';
import { api } from '@/lib/client-api';
import { SmartImage } from '@/components/smart-image';
import { IpadCinemaDetailLayout } from '@/components/ipad-edition/IpadCinemaDetailLayout';
import { selectCinemaTitleLogo } from '@/lib/ipad-edition/cinema-artwork-policy';
import { IpadCinemaCastRow } from '@/components/ipad-edition/IpadCinemaCastRow';
import { resolveSource, useAppStore, isInDisabledSubscription, isSourceDisabled } from '@/lib/store';
import { buildWatchUrl, validateSourceUrl } from '@/lib/utils';
import { fromTmdbMedia, type TmdbCatalogue } from '@/core/adapters/tmdb';
import { resolveMedia } from '@/core/media/resolve-media';
import { syncCatalogueFavoriteTitle } from '@/core/state/refresh-favorite-title';
import { findMediaRouteDecision, appendMediaIdentityParams } from '@/core/playback/verified-media';
import type { IpadRankedResource } from '@/core/resource/coordinator';
import { resolveIpadEpisodeUrl } from '@/core/playback/episode-navigation';
import { warmIpadMedia, warmIpadHlsManifest, releaseIpadHlsWarmOnDetailLeave, beginIpadWarmPlayback, armIpadWarmHandoff, releaseIpadWarmMediaOnDetailLeave } from '@/core/playback/instant-session';
import { startIpadStartupChannel, armIpadStartupChannelHandoff, releaseIpadStartupChannelOnDetailLeave, registerIpadStandby } from '@/core/playback/startup-channel-manager';
import { markIpadPlayClick } from '@/core/playback/startup-metrics';
import { rankMovieCandidatesByQuality } from '@/lib/playback-telemetry';
import type { SourceConfig, VideoDetail } from '@/lib/types';

type TmdbPerson = { id: number; name: string; character?: string; profile_path?: string | null; job?: string };
type TmdbTitle = TmdbCatalogue & {
  id: number; original_language?: string; title?: string; name?: string; original_title?: string; original_name?: string;
  overview?: string; poster_path?: string | null; backdrop_path?: string | null; vote_average?: number;
  images?: { logos?: { file_path?: string | null; iso_639_1?: string | null; width?: number; height?: number; vote_average?: number }[]; backdrops?: { file_path?: string | null; iso_639_1?: string | null; width?: number; height?: number; vote_average?: number }[] };
  videos?: { results?: { key?: string; site?: string; type?: string; official?: boolean; name?: string }[] };
  release_date?: string; first_air_date?: string; runtime?: number; episode_run_time?: number[];
  genres?: { id: number; name: string }[];
  production_countries?: { name: string }[];
  credits?: { cast?: TmdbPerson[]; crew?: TmdbPerson[] };
};
type TmdbCredit = { id: number; title?: string; name?: string; poster_path?: string | null };
type TmdbPersonDetails = { id: number; name: string; biography?: string; profile_path?: string | null; birthday?: string; place_of_birth?: string; known_for_department?: string; movie_credits?: { cast?: TmdbCredit[] }; tv_credits?: { cast?: TmdbCredit[] } };

const imageUrl = (path?: string | null, size = 'w780') => path
  ? path.startsWith('https://') || path.startsWith('http://') ? path : `https://image.tmdb.org/t/p/${size}${path}`
  : '';

export function TmdbMovieDetailPage({ id, type, titleFallback, posterFallback, backdropFallback, ratingFallback }: {
  id: string; type: 'movie' | 'tv'; titleFallback: string; posterFallback: string; backdropFallback: string; ratingFallback: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const selectedKeys = useAppStore((state) => state.selectedKeys);
  const customAPIs = useAppStore((state) => state.customAPIs);
  const envSources = useAppStore((state) => state.envSources);
  const sourceHealth = useAppStore((state) => state.sourceHealth);
  const subscriptions = useAppStore((state) => state.subscriptions);
  const yellowFilter = useAppStore((state) => state.yellowFilter);
  const playbackHealth = useAppStore((state) => state.playbackHealth);
  const playbackResourceHealth = useAppStore((state) => state.playbackResourceHealth);
  const qualityMap = useAppStore((state) => state.qualityMap);
  const imageProxyMode = useAppStore((state) => state.imageProxyMode);
  const customImageProxy = useAppStore((state) => state.customImageProxy);
  const [movie, setMovie] = useState<TmdbTitle | null>(null);
  const [loading, setLoading] = useState(true);
  const [metadataError, setMetadataError] = useState('');
  const [startingPlayback, setStartingPlayback] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState('');
  const [person, setPerson] = useState<TmdbPersonDetails | null>(null);
  const [personLoading, setPersonLoading] = useState(false);
  const favoriteSource = `tmdb:${type}`;
  const media = useMemo(() => movie ? fromTmdbMedia(movie, type, id, titleFallback) : null, [movie,type,id,titleFallback]);
  // Start discovery from the poster title immediately; enrich identity only
  // if this early attempt fails, without cancelling and repeating successful work.
  const earlyMedia = useMemo(() => fromTmdbMedia({ title: titleFallback }, type, id, titleFallback),
    [type, id, titleFallback]);
  const mediaDisplay = useMemo(() => media ? resolveMedia(media,titleFallback) : null, [media,titleFallback]);
  const saved = useLiveQuery(async () => Boolean(await db.favorites.get(favoriteIdFor(favoriteSource, id))), [favoriteSource, id]);
  const [saving, setSaving] = useState(false);
  const personRequest = useRef<AbortController | null>(null);
  const playbackRequest = useRef<AbortController | null>(null);
  const preload = useRef<{ media: NonNullable<typeof media>; sources: SourceConfig[]; yellowFilter: typeof yellowFilter; controller: AbortController; promise: Promise<IpadRankedResource | undefined>; episodeUrl?: string; resourceKey?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => () => {
    personRequest.current?.abort();
    playbackRequest.current?.abort();
    releaseIpadWarmMediaOnDetailLeave();
    releaseIpadHlsWarmOnDetailLeave();
    releaseIpadStartupChannelOnDetailLeave();
  }, []);

  const sources = useMemo(() => selectedKeys.map((key) => resolveSource({ customAPIs, envSources }, key))
    .filter((source): source is SourceConfig => Boolean(source && validateSourceUrl(source.url)
      && !isSourceDisabled({ sourceHealth }, source.key)
      && !isInDisabledSubscription({ subscriptions }, source.key))),
  [selectedKeys, customAPIs, envSources, sourceHealth, subscriptions]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setMetadataError('');
    setMovie(null);
    const requestDetails=async()=>{
      const url='/api/tmdb/details?' + new URLSearchParams({ id, type });
      let response=await fetch(url,{signal:controller.signal});
      const retryAfter=response.headers.get('Retry-After');
      const waitMs=retryAfter&&/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:retryAfter?Date.parse(retryAfter)-Date.now():0;
      // Only retry a brief, explicit provider cooldown once. Long rate limits
      // remain visible and must not trigger repeated upstream requests.
      if((response.status===429||response.status===503)&&Number.isFinite(waitMs)&&waitMs>0&&waitMs<=3000){
        void response.body?.cancel().catch(()=>{});
        await new Promise<void>((resolve,reject)=>{
          const onAbort=()=>{window.clearTimeout(timer);reject(controller.signal.reason);};
          const timer=window.setTimeout(()=>{controller.signal.removeEventListener('abort',onAbort);resolve();},waitMs);
          controller.signal.addEventListener('abort',onAbort,{once:true});
          if(controller.signal.aborted)onAbort();
        });
        response=await fetch(url,{signal:controller.signal});
      }
      return response;
    };
    requestDetails()
      .then(async (response) => {
        if (!response.ok) {
          const body=await response.json().catch(()=>({}));
          const after=response.headers.get('Retry-After');
          throw new Error((body.error || '无法获取影片资料')+(after&&/^\d+$/.test(after)?'（请在 '+after+' 秒后重试）':''));
        }
        const value=await response.json() as TmdbTitle;
        if(value.id!==Number(id)||!(type==='movie'?(value.title||value.original_title):(value.name||value.original_name)))throw Error('TMDB 作品资料身份不一致');
        return value;
      })
      .then((value) => { if (!controller.signal.aborted) setMovie(value); })
      .catch((error) => { if (!controller.signal.aborted) setMetadataError(error instanceof Error ? error.message : '无法获取影片资料'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, type, retry]);

  useEffect(() => {
    if (!movie) return;
    const key = `libretv:watchlist:${type}:${id}`;
    void (async () => {
      try {
        if (localStorage.getItem(key) !== '1') return;
        await addFavorite({ sourceKey: favoriteSource, sourceName: 'TMDB', vodId: id, title: mediaDisplay?.title || titleFallback, pic: imageUrl(movie.poster_path) || posterFallback });
        localStorage.removeItem(key);
      } catch { setPlaybackStatus('旧片单迁移失败，请稍后重试。'); }
    })();
  }, [movie,mediaDisplay,favoriteSource,id,type,titleFallback,posterFallback]);

  // Existing favorite entries may still hold an older regional translation.
  // Correct only their display label after loading this exact TMDB work.
  useEffect(() => {
    if (!movie || saved !== true || !mediaDisplay?.title) return;
    void syncCatalogueFavoriteTitle(favoriteSource, id, mediaDisplay.title).catch(() => {});
  }, [movie, saved, mediaDisplay, favoriteSource, id]);

  // Resolve the resource while the viewer reads the detail page. Never navigate
  // or start audible playback until the viewer explicitly presses Play.
  useEffect(() => {
    if (!earlyMedia.aliases.length || !sources.length) return;
    router.prefetch('/ipad-edition/watch');
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    let resolveReady!: (match: IpadRankedResource | undefined) => void;
    const promise = new Promise<IpadRankedResource | undefined>(resolve => { resolveReady = resolve; });
    const entry: NonNullable<typeof preload.current> = { media: earlyMedia, sources, yellowFilter, controller, promise };
    preload.current = entry;
    let chosen: IpadRankedResource | undefined;
    const prepare = (match: IpadRankedResource) => {
      if (chosen || controller.signal.aborted) return;
      chosen = match;
      const source = { ...match.source, url: match.item.sourceUrl || match.source.url };
      const queryKey = ['detail', source.key, String(match.item.vodId), source.url];
      const warmEpisode = (detail?: VideoDetail) => {
        if (controller.signal.aborted) return;
        const episode = resolveIpadEpisodeUrl(detail?.episodes ?? [], match.episodeIndex);
        if (episode && validateSourceUrl(episode)) {
          entry.episodeUrl = episode;
          entry.resourceKey = match.source.key + ':' + match.item.vodId;
          if (!warmIpadMedia(episode) && !startIpadStartupChannel(episode)) warmIpadHlsManifest(episode);
        }
      };
      if (match.detail) {
        queryClient.setQueryData(queryKey, match.detail);
        warmEpisode(match.detail);
      } else {
        void queryClient.prefetchQuery({
          queryKey, queryFn: ({ signal }) => api.detail(String(match.item.vodId), source, signal),
          staleTime: 5 * 60_000,
        }).then(() => warmEpisode(queryClient.getQueryData<VideoDetail>(queryKey)));
      }
      resolveReady(match);
    };
    controller.signal.addEventListener('abort', () => resolveReady(undefined), { once: true });
    void findMediaRouteDecision(earlyMedia, {
      sources, yellowFilter, signal: controller.signal, budgetMs: 17_000,
      routeEvidence: { sourceHealth: playbackHealth, resourceHealth: playbackResourceHealth, qualityMap },
      rank: (items) => rankMovieCandidatesByQuality(items, qualityMap, playbackHealth,
        Date.now(), playbackResourceHealth),
      onReady: prepare,
    }).then((decision) => {
      if (decision.primary) prepare(decision.primary);
      const match = chosen;
      const backup = decision.ranked.find(candidate => match && candidate.source.key !== match.source.key && candidate.strictIdentityConfirmed);
      if (match && backup && !controller.signal.aborted && registerIpadStandby(earlyMedia.id,
          match.source.key + ':' + match.item.vodId, backup)) {
        const backupSource = { ...backup.source, url: backup.item.sourceUrl || backup.source.url };
        if (backup.detail) queryClient.setQueryData(
          ['detail', backupSource.key, String(backup.item.vodId), backupSource.url], backup.detail);
        const backupEpisode = resolveIpadEpisodeUrl(backup.detail?.episodes ?? [], backup.episodeIndex);
        if (backupEpisode) warmIpadHlsManifest(backupEpisode);
      }
    }).catch(() => {}).finally(() => {
      resolveReady(chosen);
      window.clearTimeout(timeout);
    });
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
      if (preload.current === entry) preload.current = null;
    };
  }, [earlyMedia, sources, yellowFilter, qualityMap, playbackHealth, playbackResourceHealth, queryClient, router]);

  const toggleSaved = async () => {
    if (saving || saved === undefined) return;
    setSaving(true);
    try {
      if (saved) await removeFavorite(favoriteSource, id);
      else await addFavorite({ sourceKey: favoriteSource, sourceName: 'TMDB', vodId: id, title: mediaDisplay?.title || titleFallback, pic: imageUrl(movie?.poster_path) || posterFallback });
    } catch { setPlaybackStatus('片单保存失败，请重试。'); }
    finally { setSaving(false); }
  };

  const startPlayback = async () => {
    if (startingPlayback) return;
    if (!sources.length) {
      setPlaybackStatus('尚未启用可用点播源。请先在设置中启用点播源，再点击开始播放。');
      return;
    }
    markIpadPlayClick();
    const playbackMedia = media ?? earlyMedia;
    const activeWarm = preload.current;
    if (activeWarm?.media.id === playbackMedia.id && activeWarm.episodeUrl &&
        activeWarm.sources === sources && !activeWarm.controller.signal.aborted) {
      beginIpadWarmPlayback(activeWarm.episodeUrl);
    }
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 20_000);
    playbackRequest.current?.abort();
    playbackRequest.current = controller;
    setStartingPlayback(true);
    setPlaybackStatus('正在查找资源并评估历史播放流畅度…');
    try {
      if (!playbackMedia.aliases.length) throw new Error('缺少影片名称，请稍后重试。');
      const primaryTitle = mediaDisplay?.title || titleFallback;
      const warm = preload.current;
      let match = warm && warm.media.id === playbackMedia.id && warm.sources === sources && warm.yellowFilter === yellowFilter && !warm.controller.signal.aborted
        ? await warm.promise : undefined;
      if (controller.signal.aborted) return;
      if (!match) match = (await findMediaRouteDecision(playbackMedia, {
        sources, yellowFilter, signal: controller.signal, budgetMs: 17_000,
        routeEvidence: { sourceHealth: playbackHealth, resourceHealth: playbackResourceHealth, qualityMap },
        rank: (items) => rankMovieCandidatesByQuality(items, qualityMap, playbackHealth,
          Date.now(), playbackResourceHealth),
      })).primary;
      if (controller.signal.aborted) return;
      if (!match) throw new Error('没有通过身份核验的播放资源；已自动排查可用来源。');
      setPlaybackStatus('已自动核验影片并选择可播放资源。');
      const watchUrl = buildWatchUrl({
        sourceKey: match.source.key, vodId: match.item.vodId, index: match.episodeIndex, title: primaryTitle,
        sourceUrl: match.item.sourceUrl || match.source.url,
      }).replace('/watch?', '/ipad-edition/watch?');
      const verifiedParams = new URLSearchParams(watchUrl.split('?')[1] || '');
      appendMediaIdentityParams(verifiedParams, playbackMedia, match.item.year);
      verifiedParams.set('fastStart', '1');
      if (warm?.resourceKey === match.source.key + ':' + match.item.vodId && warm.episodeUrl) {
        armIpadWarmHandoff(warm.episodeUrl);
        armIpadStartupChannelHandoff(warm.episodeUrl);
      }
      if (!controller.signal.aborted) router.push('/ipad-edition/watch?' + verifiedParams.toString());
    } catch (error) {
      if (!controller.signal.aborted) setPlaybackStatus(error instanceof Error ? error.message : '播放资源查询失败，请稍后重试。');
    } finally {
      window.clearTimeout(timeout);
      if (timedOut && playbackRequest.current === controller) {
        setPlaybackStatus('自动资源核验超时；请稍后重新点击播放。');
        setStartingPlayback(false);
      } else if (!controller.signal.aborted) {
        setStartingPlayback(false);
      }
    }
  };

  const closePerson = () => { personRequest.current?.abort(); setPerson(null); setPersonLoading(false); };
  const openPerson = async (personId: number) => {
    personRequest.current?.abort();
    const controller = new AbortController();
    personRequest.current = controller;
    setPersonLoading(true);
    setPerson(null);
    try {
      const response = await fetch('/api/tmdb/person?' + new URLSearchParams({ id: String(personId) }), { signal: controller.signal });
      if (!response.ok) throw new Error('人物资料暂时不可用');
      const value = await response.json() as TmdbPersonDetails;
      if (!controller.signal.aborted) setPerson(value);
    } catch {
      if (!controller.signal.aborted) setPerson({ id: personId, name: '人物资料暂时不可用' });
    } finally {
      if (!controller.signal.aborted) setPersonLoading(false);
    }
  };

  const title = mediaDisplay?.title || titleFallback;
  // Language-neutral artwork is a useful signal for text-free backdrops, not a guarantee.
  const neutralBackdrop = (movie?.images?.backdrops || [])
    .filter((item) => item.iso_639_1 === null &&
      typeof item.file_path === 'string' && /^\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(item.file_path) &&
      (item.width || 0) >= 1280 && (item.height || 0) >= 720 &&
      (item.width || 0) / (item.height || 1) >= 1.5)
    .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0) ||
      (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0]?.file_path;
  const backdrop = imageUrl(neutralBackdrop || movie?.backdrop_path || backdropFallback, 'original');
  const poster = imageUrl(movie?.poster_path, 'original') || posterFallback;
  const cast = movie?.credits?.cast?.slice(0, 18) || [];
  const director = movie?.credits?.crew?.find((member) => member.job === 'Director')?.name;
  const releaseYear = (movie?.release_date || movie?.first_air_date || '').slice(0, 4);
  const runtime = movie?.runtime || movie?.episode_run_time?.[0];
  const rating = movie?.vote_average || Number(ratingFallback) || 0;
  const logo = selectCinemaTitleLogo(movie?.images?.logos, movie?.original_language);
  const leadingCast = cast.slice(0, 3).map((member) => member.name).filter(Boolean).join('、');
  const trailers = movie?.videos?.results || [];
  const trailer = trailers.find((item) => item.site === 'YouTube' && item.type === 'Trailer' && item.official && /^[A-Za-z0-9_-]{11}$/.test(item.key || ''))
    || trailers.find((item) => item.site === 'YouTube' && item.type === 'Trailer' && /^[A-Za-z0-9_-]{11}$/.test(item.key || ''));
  const trailerUrl = trailer?.key ? `https://www.youtube.com/watch?v=${trailer.key}` : '';


  if (loading) return <main className="ipad-detail-state">正在加载电影资料…</main>;
  if (!movie) return <main className="ipad-detail-state"><button type="button" onClick={() => router.back()}>‹ 返回</button><p>{metadataError || '电影资料暂时不可用'}</p><button type="button" onClick={() => setRetry((n) => n + 1)}>重试</button></main>;

  return (
    <IpadCinemaDetailLayout
      title={title}
      eyebrow={type === 'tv' ? 'SERIES' : 'FEATURE FILM'}
      backdropUrl={backdrop}
      posterUrl={poster || undefined}
      backdropFallbackUrl={neutralBackdrop ? imageUrl(movie?.backdrop_path || backdropFallback, 'original') : movie?.backdrop_path ? backdropFallback : undefined}
      imageMode={imageProxyMode}
      customImageProxy={customImageProxy}
      originalTitle={movie.original_title || movie.original_name || undefined}
      titleLogoUrl={logo ? imageUrl(logo, 'w500') : undefined}
      credits={(leadingCast || director) ? <>
        {leadingCast ? <p><span>主演</span>{leadingCast}</p> : null}
        {director ? <p><span>导演</span>{director}</p> : null}
      </> : undefined}
      metadata={
        <>
          {movie.genres?.slice(0, 3).map((genre) => <span key={genre.id}>{genre.name}</span>)}
          {movie.genres?.length ? <i aria-hidden="true">·</i> : null}
          {rating > 0 && <span className="ipad-cinema-rating">★ {rating.toFixed(1)} / 10</span>}
          {releaseYear && <span>{releaseYear}</span>}
          {runtime && <span>{runtime} 分钟{type === 'tv' ? '/集' : ''}</span>}
        </>
      }
      overview={movie.overview || undefined}
      actions={
        <>
          <button type="button" onClick={() => void startPlayback()} disabled={startingPlayback} className="ipad-cinema-play" aria-label="▶ 开始播放">
            {startingPlayback ? '正在查找资源…' : '▶ 开始播放'}
          </button>
          <button type="button" onClick={() => void toggleSaved()} disabled={saving || saved === undefined} className="ipad-cinema-add" aria-label={saved ? '从片单移除' : '加入片单'} aria-pressed={saved}>
            {saved ? '✓' : '+'}
          </button>
          {playbackStatus ? <span className="ipad-cinema-status" role="status" aria-live="polite">{playbackStatus}</span> : null}
        </>
      }
      onBack={() => router.back()}
    >
      {trailerUrl ? (
        <section className="ipad-cinema-trailers ipad-cinema-section" aria-label="预告片">
          <h2>预告片</h2>
          <a className="ipad-cinema-trailer" href={trailerUrl} target="_blank" rel="noopener noreferrer" aria-label="在 YouTube 打开影片预告片">
            <SmartImage url={backdrop || poster || ''} mode={imageProxyMode} customProxy={customImageProxy} alt="预告片封面" loading="lazy" showDefaultFallback={false} />
            <span aria-hidden="true">▶</span>
            <strong>{trailer?.name || '观看预告片'}</strong>
          </a>
        </section>
      ) : null}
      <section className="ipad-cinema-info" aria-label="影片资料">
        <dl>
          <div><dt>年份</dt><dd>{releaseYear || '暂无数据'}</dd></div>
          <div><dt>类型</dt><dd>{movie.genres?.map((genre) => genre.name).join('、') || '暂无数据'}</dd></div>
          <div><dt>片长</dt><dd>{runtime ? `${runtime} 分钟${type === 'tv' ? '/集' : ''}` : '暂无数据'}</dd></div>
          <div><dt>国家/地区</dt><dd>{movie.production_countries?.map((country) => country.name).join('、') || '暂无数据'}</dd></div>
        </dl>
      </section>
      <IpadCinemaCastRow
        actors={cast.map((actor) => ({ id: actor.id, name: actor.name, role: actor.character, imageUrl: imageUrl(actor.profile_path, 'w342') }))}
        imageMode={imageProxyMode}
        customImageProxy={customImageProxy}
        onSelect={openPerson}
      />
      {(person || personLoading) && <div className="ipad-cinema-person-backdrop" onClick={closePerson}>
        <section className="ipad-cinema-person" onClick={(event) => event.stopPropagation()}>
          {personLoading ? <p>正在加载人物资料…</p> : person && <>
            <button type="button" className="ipad-cinema-person__close" onClick={closePerson}>关闭 ✕</button>
            <div className="ipad-cinema-person__heading"><SmartImage url={imageUrl(person.profile_path, 'w500') || '/placeholder.svg'} mode={imageProxyMode} customProxy={customImageProxy} alt={person.name} /><div><h2>{person.name}</h2><p>{person.known_for_department} · {person.birthday || ''} · {person.place_of_birth || ''}</p></div></div>
            <p className="ipad-cinema-person__bio">{person.biography || '暂无人物简介'}</p>
            <h3>代表作品</h3>
            <div className="ipad-cinema-person__works">{[...(person.movie_credits?.cast || []), ...(person.tv_credits?.cast || [])].slice(0, 20).map((work) => <div key={work.id + (work.title || work.name || '')}><SmartImage url={imageUrl(work.poster_path, 'w342') || '/placeholder.svg'} mode={imageProxyMode} customProxy={customImageProxy} alt={work.title || work.name || ''} /><p>{work.title || work.name}</p></div>)}</div>
          </>}
        </section>
      </div>}
    </IpadCinemaDetailLayout>
  );
}
