#!/usr/bin/env node
/**
 * Preview Cinema + real public HLS media smoke. Do not call this a film
 * identity proof, copyrighted-catalogue playback check, or physical iPad test.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
const require = createRequire(process.env.RUNNER_TEMP + '/ipad-audit/package.json');
const { chromium } = require('playwright');
const base = process.env.IPAD_PREVIEW_URL || 'https://libretv-ipad-edition-preview.bggdbh.workers.dev';
const provider = 'https://preview.invalid/api.php/provide/vod';
const sources = [
  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
  'https://test-streams.mux.dev/dai-discontinuity-deltatre/manifest.m3u8',
];
const title = 'Cinema 公开 HLS 播放验收';
// Big Buck Bunny (c) 2008 Blender Foundation, CC BY 3.0, https://peach.blender.org/about/
const licensedOpenFilm = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
const page = await browser.newPage({viewport:{width:1194,height:834},deviceScaleFactor:2,isMobile:true,hasTouch:true});
const fetched = new Set();
const network = [];
const failures = [];
const safeOrigin = raw => {
  try { return new URL(raw).origin; } catch { return 'invalid-url'; }
};
const sanitize = value => String(value || '')
  .replace(/https?:\/\/[^\s"'<>]+/g, match => safeOrigin(match) + '/[redacted]')
  .slice(0, 300);
const observeRequest = request => {
  const origin = safeOrigin(request.url());
  const isMedia = [new URL(sources[0]).origin, new URL(sources[1]).origin,
    new URL(licensedOpenFilm).origin].includes(origin);
  const isProxy = request.url().startsWith(base + '/api/proxy');
  return isMedia || isProxy;
};
page.on('request', request => {
  if (observeRequest(request)) fetched.add(safeOrigin(request.url()));
});
page.on('requestfailed', request => {
  if (observeRequest(request)) network.push({
    type: 'requestfailed', origin: safeOrigin(request.url()),
    resourceType: request.resourceType(), reason: sanitize(request.failure()?.errorText),
  });
});
page.on('response', response => {
  const request = response.request();
  if (observeRequest(request) && response.status() >= 400) network.push({
    type: 'http-error', origin: safeOrigin(request.url()),
    resourceType: request.resourceType(), status: response.status(),
  });
});
page.on('pageerror', error => failures.push(sanitize(error.message)));
page.setDefaultTimeout(90000);
try {
  const codecSupport = await page.evaluate(() => ({
    mse: typeof MediaSource !== 'undefined',
    h264: typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('video/mp4; codecs="avc1.64001e"'),
    aac: typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'),
  }));
  console.log('Preview Chrome MSE codec support:', JSON.stringify(codecSupport));
  if (!codecSupport.h264 || !codecSupport.aac) throw new Error('Preview Chrome lacks required H.264/AAC MSE support');
  await page.route('**/api/status', route=>route.fulfill({
    status:200,contentType:'application/json',
    body:JSON.stringify({passwordRequired:false,verified:true,version:'real-hls-preview-test',
      defaultSources:[],defaultLiveSources:[],defaultSubscriptions:[],
      defaultRecommendSource:null,defaultImageMode:'direct'}),
  }));
  await page.route('**/api/detail?*',route=>{
    const isOpenFilm = new URL(route.request().url()).searchParams.get('id') === 'licensed-open-film-bbb';
    const playable = isOpenFilm ? [licensedOpenFilm] : sources;
    const workTitle = isOpenFilm ? 'Big Buck Bunny' : title;
    return route.fulfill({
      status:200,contentType:'application/json',
      body:JSON.stringify({
        episodes:playable,
        episodeItems:playable.map((url,i)=>({title:isOpenFilm ? workTitle : '公开媒体样本 '+(i+1),url,duration:'10:00'})),
        videoInfo:{title:workTitle,typeName:'电影',sourceKey:'friday-cms',sourceName:'Open media fixture',sourceUrl:provider},
      }),
    });
  });
  await page.route('**/api/dolby-vision/cms-binding?*',route=>route.fulfill({
    status:404,contentType:'application/json',body:'{"error":"unbound"}',
  }));
  const params = new URLSearchParams({__perf_audit:'1',source:'friday-cms',id:'public-hls-smoke',
    index:'0',title,sourceUrl:provider});
  const response = await page.goto(base+'/ipad-edition/watch?'+params.toString(),{
    waitUntil:'domcontentloaded',timeout:60000});
  if(!response?.ok()) throw new Error('Preview Cinema HTTP '+response?.status());
  const video = page.locator('.netflix-player-frame video');
  await video.waitFor({state:'attached',timeout:45000});
  // Record measured Preview browser evidence; no raw media URLs or identifying data.
  async function beginAudit(label) {
    // Playwright Locator.evaluate passes the element as its FIRST parameter.
    // Explicitly use the second parameter for a stable, reportable scenario label.
    await video.evaluate((node, name) => {
      if (!node) throw new Error('No playback element for performance audit');
      const started = performance.now();
      const metrics = { label: name, firstFrameMs: null, stalls: 0, totalStallMs: 0,
        waitingAt: null, hits: 0, misses: 0, peakHeapBytes: null, initialHeapBytes: null,
        lastHeapBytes: null, frameCountAtStart: node.getVideoPlaybackQuality?.().totalVideoFrames ?? null };
      const sample = () => {
        const heap = performance.memory?.usedJSHeapSize;
        if (typeof heap === 'number' && Number.isFinite(heap)) {
          if (metrics.initialHeapBytes === null) metrics.initialHeapBytes = heap;
          metrics.lastHeapBytes = heap;
          metrics.peakHeapBytes = Math.max(metrics.peakHeapBytes ?? 0, heap);
        }
      };
      const waiting = () => { if (!node.paused && metrics.waitingAt === null) {
        metrics.stalls += 1; metrics.waitingAt = performance.now();
      }};
      const resumed = () => { if (metrics.waitingAt !== null) {
        metrics.totalStallMs += performance.now() - metrics.waitingAt; metrics.waitingAt = null;
      }};
      const probe = (event) => { if (event.detail?.hit === true) metrics.hits++;
        else if (event.detail?.hit === false) metrics.misses++;
      };
      const frameId = typeof node.requestVideoFrameCallback === 'function'
        ? node.requestVideoFrameCallback(() => { metrics.firstFrameMs = Math.round(performance.now() - started); })
        : undefined;
      node.addEventListener('waiting', waiting);
      node.addEventListener('playing', resumed);
      window.addEventListener('libretv:ipad-cache-probe', probe);
      sample();
      const interval = setInterval(sample, 1000);
      window.__ipadPerfAudit = () => {
        clearInterval(interval);
        node.removeEventListener('waiting', waiting);
        node.removeEventListener('playing', resumed);
        window.removeEventListener('libretv:ipad-cache-probe', probe);
        if (frameId !== undefined && metrics.firstFrameMs === null)
          node.cancelVideoFrameCallback?.(frameId);
        resumed();
        sample();
        const seconds = Math.max((performance.now() - started) / 1000, 0.001);
        const frames = node.getVideoPlaybackQuality?.().totalVideoFrames ?? null;
        return { ...metrics, waitingAt: undefined,
          measuredSeconds: Number(seconds.toFixed(3)),
          stallsPerHour: Number((metrics.stalls * 3600 / seconds).toFixed(3)),
          decodedFrameDelta: frames === null || metrics.frameCountAtStart === null
            ? null : Math.max(0, frames - metrics.frameCountAtStart),
          cacheHitRate: metrics.hits + metrics.misses > 0
            ? Number((metrics.hits / (metrics.hits + metrics.misses)).toFixed(4)) : null,
          cacheProbeCount: metrics.hits + metrics.misses,
          heapDeltaBytes: metrics.initialHeapBytes === null || metrics.lastHeapBytes === null
            ? null : metrics.lastHeapBytes - metrics.initialHeapBytes,
          memoryKind: metrics.initialHeapBytes === null ? 'unavailable' : 'Chrome JS heap estimate',
        };
      };
    }, label);
  }
  async function endAudit() {
    return page.evaluate(() => window.__ipadPerfAudit?.() ?? null);
  }
  const performanceBaseline = [];
  async function verifyPlaying(label){
    // Trigger muted user-gesture-free playback before waiting for readiness.
    // Waiting for readyState first can deadlock players that defer media loading
    // until play() is requested. It is still mandatory to decode real frames.
    await video.evaluate(node => {
      node.muted = true;
      node.preload = 'auto';
      if (node.paused) void node.play().catch(() => {});
    });
    await page.waitForFunction(()=>{
      const node=document.querySelector('.netflix-player-frame video');
      if (!node) return false;
      node.muted=true;
      if (node.paused && node.readyState >= 2) void node.play().catch(()=>{});
      return !node.paused && node.readyState >= 2 &&
        node.videoWidth > 0 && node.videoHeight > 0 &&
        Number.isFinite(node.currentTime);
    },undefined,{timeout:90000,polling:250});
    const baseline=await video.evaluate(node=>node.currentTime);
    await page.waitForFunction((start)=>{
      const node=document.querySelector('.netflix-player-frame video');
      return Boolean(node && !node.paused && node.readyState>=2 &&
        node.videoWidth>0 && Number.isFinite(node.currentTime) &&
        node.currentTime >= start + 1.25);
    },baseline,{timeout:90000,polling:250});
    const state = await video.evaluate(node=>({
      currentTime:node.currentTime,width:node.videoWidth,height:node.videoHeight,readyState:node.readyState,
      paused:node.paused,error:node.error?.message || null,
    }));
    console.log('PASS '+label+' '+JSON.stringify(state));
    return state;
  }
  await beginAudit('Apple fMP4 Preview Chrome');
  const first = await verifyPlaying('Cinema real public fMP4 HLS decode');
  performanceBaseline.push(await endAudit());
  await page.getByRole('button',{name:'选集',exact:true}).click();
  await page.locator('.cinema-episode-grid .cinema-episode-tile').nth(1).click();
  await page.waitForFunction(()=>new URLSearchParams(location.search).get('index')==='1');
  await beginAudit('Mux AES-128 Preview Chrome');
  const second = await verifyPlaying('Cinema real public AES-128 HLS decode after episode switch');
  performanceBaseline.push(await endAudit());
  // A legally reusable real animated short is tested as its own film identity,
  // never disguised as a new episode of an unrelated catalogue title.
  const openFilmParams = new URLSearchParams({__perf_audit:'1',source:'friday-cms',id:'licensed-open-film-bbb',
    index:'0',title:'Big Buck Bunny',sourceUrl:provider});
  const filmResponse = await page.goto(base+'/ipad-edition/watch?'+openFilmParams.toString(),{
    waitUntil:'domcontentloaded',timeout:60000});
  if(!filmResponse?.ok()) throw new Error('Open-film Cinema route HTTP '+filmResponse?.status());
  await video.waitFor({state:'attached',timeout:45000});
  await beginAudit('Big Buck Bunny Preview Chrome');
  const openFilm = await verifyPlaying('Cinema licensed open short film Big Buck Bunny decode');
  performanceBaseline.push(await endAudit());
  // A running clock can advance on audio alone. Require a browser-confirmed
  // decoded video frame for each public HLS scenario, not merely 'playing'.
  const frameSamples = performanceBaseline.map(metric => metric?.firstFrameMs);
  if (frameSamples.some(ms => !Number.isFinite(ms) || ms < 0))
    throw new Error('Missing real decoded first-frame evidence in public HLS playback');
  const playbackKpi = {
    decodedFirstFrameMs: frameSamples,
    maxDecodedFirstFrameMs: Math.max(...frameSamples),
    observedStalls: performanceBaseline.reduce((total, metric) => total + (metric?.stalls ?? 0), 0),
    observedRebufferMs: performanceBaseline.reduce((total, metric) => total + (metric?.totalStallMs ?? 0), 0),
    actualDecodedFrames: performanceBaseline.map(metric => metric?.decodedFrameDelta ?? null),
    testScope: 'three real public HLS media in Preview Chromium; not iPad Safari',
  };
  if (playbackKpi.actualDecodedFrames.some(frames => frames !== null && frames <= 0))
    throw new Error('Actual decoded video frame count did not advance');
  if (failures.length) throw new Error('Preview browser page errors: '+failures.join('; '));
  // Some legal-source requests may be mediated by the application's same-origin proxy;
  // successful decoded frames and an advancing timeline, not direct CDN URLs,
  // are the mandatory success criteria.
  await fs.mkdir('artifacts/ipad-visual-audit/real-media',{recursive:true});
  await page.screenshot({path:'artifacts/ipad-visual-audit/real-media/chromium-real-hls.png'});
  const result = {result:'PASS',mode:'Preview Chromium real public HLS playback',
    streamKinds:['Apple fMP4','Mux AES-128','Blender Big Buck Bunny CC BY 3.0'],first,second,openFilm,requestedOrigins:[...fetched],
    performanceBaseline, playbackKpi, measurementLimits: 'Preview Chrome, optional JS heap and cache probes; not physical iPad or long soak',
    cmsFilmIdentityVerified:false,licensedOpenFilmPlayback:true,commercialCmsFilmPlayback:false,physicalIpadSafari:false};
  await fs.writeFile('artifacts/ipad-visual-audit/real-media/report.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
} catch (error) {
  const diagnostic = await page.evaluate(() => {
    const video = document.querySelector('.netflix-player-frame video');
    const currentSrc = video?.currentSrc || video?.src || '';
    let srcOrigin = '';
    try { srcOrigin = currentSrc ? new URL(currentSrc).origin : ''; } catch { srcOrigin = 'invalid-url'; }
    const locationParams = new URLSearchParams(location.search);
    return {
      route: location.pathname,
      source: locationParams.get('source'),
      index: locationParams.get('index'),
      video: video ? {
        readyState: video.readyState, networkState: video.networkState,
        width: video.videoWidth, height: video.videoHeight,
        currentTime: Number.isFinite(video.currentTime) ? video.currentTime : null,
        paused: video.paused, ended: video.ended, seeking: video.seeking,
        errorCode: video.error?.code ?? null, srcOrigin,
      } : null,
      videoElementCount: document.querySelectorAll('.netflix-player-frame video').length,
    };
  }).catch(() => ({ diagnosticUnavailable: true }));
  await fs.mkdir('artifacts/ipad-visual-audit/real-media', {recursive:true});
  await page.screenshot({
    path: 'artifacts/ipad-visual-audit/real-media/failure.png',
    animations: 'disabled',
  }).catch(() => {});
  const report = {
    result: 'FAIL', mode: 'Preview Chromium real public HLS playback',
    failure: sanitize(error instanceof Error ? error.message : error),
    diagnostic, network: network.slice(-60),
    browserErrors: failures.slice(-20), requestedOrigins: [...fetched],
    cmsFilmIdentityVerified: false, licensedOpenFilmPlayback: false,
    commercialCmsFilmPlayback: false, physicalIpadSafari: false,
  };
  await fs.writeFile('artifacts/ipad-visual-audit/real-media/report.json',
    JSON.stringify(report,null,2));
  console.error('FAIL Preview real HLS smoke:', JSON.stringify(report));
  process.exitCode=1;
} finally {
  await browser.close();
}
