import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const home = readFileSync(resolve(process.cwd(), 'src/components/ipad-edition/IpadEditionHome.tsx'), 'utf8');
const search = readFileSync(resolve(process.cwd(), 'src/app/ipad-edition/search/page.tsx'), 'utf8');
const trending = readFileSync(resolve(process.cwd(), 'src/lib/ipad-edition/home-trending-query.ts'), 'utf8');
const image = readFileSync(resolve(process.cwd(), 'src/components/smart-image.tsx'), 'utf8');
const shell = readFileSync(resolve(process.cwd(), 'src/components/ipad-edition/IpadEditionShell.tsx'), 'utf8');
const optics = readFileSync(resolve(process.cwd(), 'src/components/friday/FridayNativeOptics.tsx'), 'utf8');

describe('P5 iPad homepage and Friday no-regression contracts', () => {
  it('keeps the current trending query primary and stages non-critical content, without changing visible labels', () => {
    expect(home).toContain('...homeTrendingQueryOptions()');
    expect(search).toContain('...homeTrendingQueryOptions()');
    expect(search).toContain('enabled: phone === false && browsingCategories');
    expect(search).not.toContain("fetch('/api/ipad-edition/trending'");
    expect(trending).toContain("queryKey: ['ipad-edition-home-trending']");
    expect(trending).toContain("staleTime: 15 * 60_000");
    const page = readFileSync(resolve(process.cwd(), 'src/app/ipad-edition/page.tsx'), 'utf8');
    expect(page).toContain("process.env.PUBLIC_BROWSE_MODE === 'true'");
    expect(page).toContain('export const revalidate = 900');
    expect(page).toContain('initialTrending={initialTrending}');
    expect(home).toContain('initialDataUpdatedAt:Date.parse(initialTrending.updatedAt)');
    expect(image).toContain('seededArtworkReady === false || !src');
    expect(page).toContain('rel="preload" as="fetch" href="/api/ipad-edition/trending" crossOrigin="anonymous"');
    expect(trending).toContain("process.env.PUBLIC_BROWSE_MODE === 'true' ? 'default' : 'no-cache'");
    expect(home).toContain("queryKey: ['ipad-edition-home-featured', 'GLOBAL']");
    expect(home).not.toContain('fetchRegionalMovieSearch');
    expect(home).toContain('enabled: secondaryVisible');
    expect(home).toContain('enabled: releasesVisible');
    // The live US and CN regional rails replace four hard-coded title queries.
    expect((home.match(/enabled: releasesVisible/g) ?? []).length).toBe(2);
    expect(home).toContain("renderRail('ipad-popular-movies', '今日热门'");
    expect(home).toContain("renderRail('ipad-popular-series', '热门剧集'");
    expect(home).toContain("renderRail('ipad-new-releases', '美国 · 中国最新上映'");
    expect(home).toContain('rootMargin: SECONDARY_RAIL_ROOT_MARGIN');
    expect(home).toContain("if (typeof IntersectionObserver === 'undefined')");
    expect(home).toContain('observer.disconnect()');
    expect(home).toContain('observer.observe(root)');
  });
  it('retains original HDR/SDR source and fallback semantics with shared listeners', () => {
    expect(image).toContain('useSyncExternalStore(subscribeHdr, hdrSnapshot, hdrServerSnapshot)');
    expect(image).toContain("hdrQuery = window.matchMedia('(dynamic-range: high)')");
    expect(image).toContain('if (hdrListeners.size === 0)');
    expect(image).toContain('hdrQuery?.removeEventListener?.');
    expect(image).toContain("fetchPriority={fetchPriority ?? (loading === 'eager' ? 'high' : 'auto')}");
    const renderer = readFileSync(resolve(process.cwd(), 'src/components/ipad-edition/PosterRenderer.tsx'), 'utf8');
    expect(renderer).toContain("fetchPriority={variant === 'poster' ? 'auto' : undefined}");
    expect(renderer).toContain('loading={loading}');
    // The critical hero keeps the original eager/high default; the ordinary
    // rail override only changes scheduling, never source, geometry or decode.
    expect(image).toContain('decoding="async"');
    expect(image).toContain('preferOriginalCinemaImage(buildImageCandidates(hdrUrl');
    expect(image).toContain("!manuallySelected && mode !== 'custom'");
    expect(image).toContain('activeCandidates[idx]');
    expect(image).toContain('referrerPolicy="no-referrer"');
    expect(image).toContain('expectedOrientation');
    expect(image).toContain('minimumWidth');
  });
  it('avoids allocating GPU probe contexts in the shell and frees glass frames on pagehide', () => {
    expect(shell).toContain('selectRenderPolicy(detectLightweightRenderCapabilities())');
    expect(shell).not.toContain('selectRenderPolicy(detectRenderCapabilities())');
    expect(shell).toContain('delete root.dataset.renderDisplacement;');
    const provider = readFileSync(resolve(process.cwd(), 'src/components/friday/FridayGlassProvider.tsx'), 'utf8');
    expect(provider).toContain('(!capabilities.optical && !capabilities.webkit)');
    expect(optics).toContain("window.addEventListener('pagehide', onPageHide)");
    expect(optics).toContain("window.removeEventListener('pagehide', onPageHide)");
    expect(optics).toContain('handle.destroy()');
  });
});
