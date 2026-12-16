'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { DoubanItem } from '@/lib/types';
import { buildPosterDetailParams, type PosterOrigin } from '@/lib/ipad-edition/detail-route-identity';

/**
 * Poster taps are navigation-only. They must never query CMS playback sources;
 * source discovery belongs exclusively to the explicit Start Playback action
 * on the destination detail page.
 */
export function useIpadEditionPosterNavigation() {
  const router = useRouter();
  const [error, setError] = useState('');

  const openPoster = useCallback((movie: DoubanItem, origin?: PosterOrigin) => {
    setError('');
    const params = buildPosterDetailParams(movie, origin);
    if (!params) {
      setError('无法识别这张海报的资料编号，请稍后重试。');
      return;
    }

    router.push('/ipad-edition/detail?' + params.toString());
  }, [router]);

  return { openPoster, pendingTitle: '', error, clearError: () => setError('') };
}
