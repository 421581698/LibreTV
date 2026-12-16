'use client';

import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { parseDetailIdentity } from '@/lib/ipad-edition/detail-route-identity';
import './detail.css';
import { MovieDetailPage } from '@/components/movie-detail-page';
import { TmdbMovieDetailPage } from '@/components/ipad-edition/tmdb-movie-detail-page';
import { BangumiSubjectDetailPage } from '@/components/ipad-edition/BangumiSubjectDetailPage';

function DetailContent() {
  const params = useSearchParams();
  const router = useRouter();
  const identity = parseDetailIdentity(params);
  if (identity.kind === 'invalid') return <main className="ipad-detail-state"><button type="button" onClick={() => router.back()}>‹ 返回</button><p role="alert">影视来源或资料编号不明确，请从原影片入口重新打开。</p></main>;

  if (identity.kind === 'bangumi') {
    const bangumiId = identity.id;
    return (
      <BangumiSubjectDetailPage
        key={bangumiId}
        id={bangumiId}
        titleFallback={params.get('title') || '未知新番'}
        posterFallback={params.get('pic') || ''}
      />
    );
  }

  if (identity.kind === 'tmdb') {
    const { id: tmdbId, type: tmdbType } = identity;
    return (
      <TmdbMovieDetailPage
        key={`${tmdbType}:${tmdbId}`}
        id={tmdbId}
        type={tmdbType}
        titleFallback={params.get('title') || '未知影片'}
        posterFallback={params.get('pic') || ''}
        backdropFallback={params.get('backdrop') || ''}
        ratingFallback={params.get('rating') || ''}
      />
    );
  }

  return <MovieDetailPage watchPath="/ipad-edition/watch" />;
}

export default function IpadEditionDetailPage() {
  return (
    <div>
      <div data-ipad-detail="true">
        <Suspense fallback={<main className="ipad-edition__rail-message">正在加载影片详情…</main>}>
          <DetailContent />
        </Suspense>
      </div>
    </div>
  );
}
