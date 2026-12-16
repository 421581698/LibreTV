#!/usr/bin/env node
/**
 * PR99 P5.9 isolated Preview measurements, not a physical iPad benchmark.
 * Real Chromium, real browser layout / navigation / resource timing.
 * Never captures URLs containing user tokens or private metadata in artifacts.
 */
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';

const require = createRequire(
  (process.env.RUNNER_TEMP || process.cwd()) + '/ipad-audit/package.json'
);
const { chromium } = require('playwright');
const base = (process.env.IPAD_P5_PREVIEW_URL || 'https://libretv-ipad-edition-preview.bggdbh.workers.dev').replace(/\/$/, '');
const output = 'artifacts/ipad-visual-audit/phase5-performance.json';
const now = () => Date.now();
let browser;
const report = {
  status: 'FAIL', head: process.env.GITHUB_SHA || null,
  environment: 'GitHub Ubuntu Chromium simulated iPad viewport; no iPad Safari, real CPU/GPU, device RSS or battery measurements',
  navigation: {}, paint: {}, requests: {}, animation: {}, memory: {},
  metricsMissing: [], errors: [],
};
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1194, height: 834 },
    deviceScaleFactor: 2, reducedMotion: 'no-preference' });
  const requests = { featured: 0, secondary: 0, trending: 0, image: 0, script: 0, stylesheet: 0 };
  const images = new Map();
  page.on('request', request => {
    // Only count; never serialize full paths/query strings or external identifiers.
    let path;
    try { path = new URL(request.url()).pathname; } catch { return; }
    if (path === '/api/ipad-edition/trending') requests.trending++;
    if (request.resourceType() === 'script') requests.script++;
    if (request.resourceType() === 'stylesheet') requests.stylesheet++;
    if (path.startsWith('/api/tmdb/') || path.startsWith('/api/bangumi/')) {
      if (path.includes('discover')) requests.featured++;
      else requests.secondary++;
    }
    if (request.resourceType() === 'image') {
      requests.image++;
      images.set(request.url(), (images.get(request.url()) || 0) + 1);
    }
  });
  page.on('pageerror', err => report.errors.push(err.name || 'PageError'));
  await page.addInitScript(() => {
    const stats = { longTaskMs: 0, longTaskCount: 0, lcpMs: null };
    Object.defineProperty(window, '__p5Perf', { value: stats });
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            stats.longTaskMs += entry.duration;
            stats.longTaskCount++;
          }
        }).observe({ type: 'longtask', buffered: true });
      } catch { /* unsupported browser metric, report as unavailable */ }
      try {
        new PerformanceObserver(list => {
          const entries = list.getEntries();
          const last = entries[entries.length - 1];
          if (last) stats.lcpMs = Math.round(last.startTime);
        }).observe({ type: 'largest-contentful-paint', buffered: true });
      } catch { /* unsupported */ }
    }
  });
  const begin = now();
  await page.goto(base + '/ipad-edition', { waitUntil: 'domcontentloaded', timeout: 40000 });
  await page.locator('.ipad-edition__cinema-hero').waitFor({ state: 'visible', timeout: 20000 });
  // Layout visibility is not real catalogue or artwork readiness.
  report.navigation.domHeroVisibleMs = now() - begin;
  report.navigation.heroAndFirstPosterReadyMs = null;
  try {
    const ready = await page.waitForFunction(() => {
      const hero = document.querySelector('.ipad-edition__cinema-hero:not(.ipad-edition__cinema-hero--empty)');
      const poster = document.querySelector('#ipad-popular-movies .ipad-edition__poster-card img');
      const artwork = hero?.querySelector('.ipad-edition__cinema-hero-media img');
      const decoded = img => img instanceof HTMLImageElement && img.complete &&
        img.naturalWidth > 0 && img.dataset.cinemaImageTier !== 'placeholder';
      return decoded(artwork) && decoded(poster) ? Math.round(performance.now()) : false;
    }, undefined, { timeout: 20000 });
    report.navigation.heroAndFirstPosterReadyMs = await ready.jsonValue();
    await ready.dispose();
  } catch {
    report.metricsMissing.push('heroAndFirstPosterReadyMs');
  }
  await page.waitForTimeout(1200);
  const first = await page.evaluate(() => {
    const paints = performance.getEntriesByType('paint');
    const fcp = paints.find(entry => entry.name === 'first-contentful-paint');
    const main = document.querySelector('.ipad-edition__cinema-hero');
    return {
      fcpMs: fcp ? Math.round(fcp.startTime) : null,
      lcpMs: window.__p5Perf?.lcpMs ?? null,
      longTaskCount: window.__p5Perf?.longTaskCount ?? null,
      longTaskMs: window.__p5Perf?.longTaskMs ?? null,
      heroWidth: Math.round(main?.getBoundingClientRect().width || 0),
      homeContent: !!document.querySelector('#ipad-popular-movies'),
      secondaryTriggered: !!document.querySelector('[data-ipad-rail-priority="deferred"]'),
      releasesTriggered: !!document.querySelector('[data-ipad-rail-priority="releases"]'),
      memoryBytes: typeof performance.memory?.usedJSHeapSize === 'number'
        ? performance.memory.usedJSHeapSize : null,
    };
  });
  if (!first.homeContent || first.heroWidth < 200 || !first.secondaryTriggered || !first.releasesTriggered)
    throw new Error('Home layout or deferred anchor missing');
  report.paint = first;
  report.requests.beforeScroll = { ...requests };
  // Browser transfer bytes for same-origin resources only; cross-origin timing
  // can be unavailable without Timing-Allow-Origin. Never expose asset URLs.
  report.requests.sameOriginAssetsBeforeScroll = await page.evaluate(() => {
    const totals = { js: { count: 0, transferBytes: 0, encodedBodyBytes: 0 }, css: { count: 0, transferBytes: 0, encodedBodyBytes: 0 } };
    for (const entry of performance.getEntriesByType('resource')) {
      const url = new URL(entry.name, location.href);
      if (url.origin !== location.origin) continue;
      const bucket = url.pathname.endsWith('.js') ? totals.js : url.pathname.endsWith('.css') ? totals.css : null;
      if (!bucket) continue;
      bucket.count++;
      bucket.transferBytes += entry.transferSize;
      bucket.encodedBodyBytes += entry.encodedBodySize;
    }
    return totals;
  });
  await page.locator('#ipad-new-releases').scrollIntoViewIfNeeded();
  await page.waitForTimeout(1400);
  report.requests.afterScroll = { ...requests };
  report.requests.duplicateImageUrls = [...images.values()].filter(count => count > 1).length;
  report.animation = await page.evaluate(() => new Promise(resolve => {
    let frames = 0;
    const start = performance.now();
    const frame = () => {
      frames++;
      const elapsed = performance.now() - start;
      if (elapsed >= 1400) resolve({ sampledFrames: frames, sampleMs: Math.round(elapsed),
        fpsEstimate: Math.round(frames * 1000 / elapsed) });
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));
  if (report.animation.sampledFrames < 3) throw new Error('No visible RAF progress');
  const startRoute = now();
  await page.locator('.ipad-nav__topbar a[href="/ipad-edition/search"]').click({ timeout: 12000 });
  await page.waitForURL(/\/ipad-edition\/search(?:\?|$)/, { timeout: 20000 });
  report.navigation.homeToSearchMs = now() - startRoute;
  const back = now();
  await page.locator('.ipad-nav__topbar a[href="/ipad-edition"]').click({ timeout: 12000 });
  await page.waitForURL(url => url.pathname === '/ipad-edition', { timeout: 20000 });
  report.navigation.searchToHomeMs = now() - back;
  report.memory.afterNavigationBytes = await page.evaluate(() =>
    typeof performance.memory?.usedJSHeapSize === 'number'
      ? performance.memory.usedJSHeapSize : null
  );
  for (const [name, value] of Object.entries({
    fcpMs: first.fcpMs, lcpMs: first.lcpMs,
    heap: first.memoryBytes,
  })) if (value === null) report.metricsMissing.push(name);
  report.status = 'PASS';
} catch (err) {
  report.errors.push(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
} finally {
  await mkdir('artifacts/ipad-visual-audit', { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2));
  console.log('P5 Preview performance audit:', JSON.stringify({
    status: report.status, paint: report.paint, requests: report.requests,
    navigation: report.navigation, animation: report.animation, metricsMissing: report.metricsMissing,
    errors: report.errors,
  }));
  await browser?.close();
}
