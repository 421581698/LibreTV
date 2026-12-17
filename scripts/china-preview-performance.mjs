#!/usr/bin/env node
// Real unauthenticated browser/HTTP measurements on exact Netlify Preview
// deploys. No cache purge, cache-busting URLs, private media or credentials.
import { createRequire } from 'node:module';
import { measurePosterDistribution } from './poster-distribution-preview.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const exec = promisify(execFile);
const tools = process.env.CHINA_PERF_TOOLS;
const sha = process.env.GITHUB_SHA;
if (!tools || !/^[a-f0-9]{40}$/.test(sha ?? '') ||
    process.env.GITHUB_REPOSITORY !== '421581698/LibreTV' ||
    process.env.GITHUB_REF_NAME !== 'feature/libretv-ipad-edition-product') {
  throw new Error('Exact Preview branch and measurement tools are required');
}
const require = createRequire(join(tools, 'package.json'));
const { chromium } = require('playwright');
const baseline = { sha: 'f652b1200794f9df225e8f26fea41868047de006', origin: 'https://6b228c5ef24ddeda689e5113--libretv-ujes.netlify.app' };
const out = 'artifacts/china-preview-performance';
await mkdir(out, { recursive: true });
const scratch = await mkdtemp(join(tmpdir(), 'libretv-perf-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const round = n => Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a,b) => a-b);
  const n = sorted.length;
  if (!n) return { n: 0, median: null, p95: null };
  return { n, median: round(n % 2 ? sorted[(n-1)/2] : (sorted[n/2-1]+sorted[n/2])/2), p95: round(sorted[Math.ceil(.95*n)-1]) };
}
async function resolveCandidate() {
  const url = 'https://api.github.com/repos/421581698/LibreTV/commits/' + sha + '/statuses?per_page=100';
  for (let attempt=0; attempt<60; attempt++) {
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + process.env.GH_TOKEN, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('GitHub status HTTP ' + res.status);
    const entries = (await res.json()).filter(s => s.context === 'netlify/libretv-ujes/deploy-preview');
    if (entries[0]?.state === 'failure' || entries[0]?.state === 'error') throw new Error('Netlify Preview did not build');
    if (entries[0]?.state === 'success') {
      const pending = entries.slice(1).find(s => s.state === 'pending');
      const match = /^https:\/\/app\.netlify\.com\/projects\/libretv-ujes\/deploys\/([a-f0-9]{24})\/?$/.exec(pending?.target_url ?? '');
      if (!match) throw new Error('Exact Netlify deploy ID unavailable; mutable PR alias is not accepted');
      return { sha, origin: 'https://' + match[1] + '--libretv-ujes.netlify.app' };
    }
    await sleep(10000);
  }
  throw new Error('Exact Netlify Preview status not ready');
}
async function httpSample(origin, path) {
  const headers = join(scratch, 'headers');
  const body = join(scratch, 'body');
  try {
    const { stdout } = await exec('curl', ['--silent','--show-error','--max-time','25','--dump-header',headers,'--output',body,'--write-out','%{json}',origin+path], { timeout: 30000 });
    const v = JSON.parse(stdout);
    const h = await readFile(headers, 'utf8');
    const get = name => h.split(/\r?\n/).filter(line => line.toLowerCase().startsWith(name+':')).at(-1)?.split(':').slice(1).join(':').trim() ?? null;
    const cache = get('cache-status');
    const edge = cache?.split(',').find(s => /netlify edge/i.test(s));
    const state = edge && /\bhit\b/i.test(edge) ? 'hit' : edge && /\bmiss\b/i.test(edge) ? 'miss' : 'unknown';
    const content = await readFile(body,'utf8');
    let valid = false;
    if (v.http_code === 200) {
      if (path === '/ipad-edition') valid = /<html\b/i.test(content);
      else {
        const data = JSON.parse(content);
        valid = Array.isArray(data.movies) && data.movies.some(item => typeof item.title === 'string' && item.title && typeof item.cover === 'string' && item.cover);
      }
    }
    return { status: v.http_code, valid, dnsMs: round(v.time_namelookup*1000), tcpMs: round((v.time_connect-v.time_namelookup)*1000), tlsMs: round((v.time_appconnect-v.time_connect)*1000), ttfbMs: round(v.time_starttransfer*1000), totalMs: round(v.time_total*1000), bytes: v.size_download, cacheState: state, age: get('age'), cacheStatus: cache, cacheControl: get('cache-control'), cdnCacheControl: get('cdn-cache-control'), vary: get('vary') };
  } catch { return { valid:false, error:'HTTP measurement failed' }; }
}
async function browserSample(page, origin) {
  const result = { valid:false };
  try {
    const response = await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:40000});
    if (!response?.ok() || new URL(page.url()).origin !== origin || new URL(page.url()).pathname.replace(/\/$/,'') !== '/ipad-edition') throw new Error('Wrong route');
    result.status = response.status();
    const html=await response.text();
    result.serverCatalogue=html.includes('data-server-catalogue="true"')&&html.includes('data-poster-url=');
    result.serverCataloguePosterCount=(html.match(/data-poster-url="/g)||[]).length;
    result.serverImageSrcCount=(html.match(/<img\b[^>]*\bsrc="(?:https:\/\/image\.tmdb\.org|\/api\/media-proxy\?)[^"]+"/gi)||[]).length;
    result.serverConditionalImagePreload=html.includes("l.as='image'")&&html.includes('/api/media-proxy?');
    result.serverHeroTitle=/<h1[^>]*>(?!正在为你准备影院|精选内容暂不可用)[^<]+<\/h1>/.test(html);
    try {
      const ready = await page.waitForFunction(() => {
        const hero = document.querySelector('.ipad-edition__cinema-hero:not(.ipad-edition__cinema-hero--empty)');
        const art = hero?.querySelector('.ipad-edition__cinema-hero-media img');
        const visible = e => { const b=e.getBoundingClientRect(); const s=getComputedStyle(e); return b.width>0 && b.height>0 && b.top<innerHeight && b.bottom>0 && b.left<innerWidth && b.right>0 && s.visibility!=='hidden' && s.display!=='none'; };
        const decoded = img => img instanceof HTMLImageElement && img.complete && img.naturalWidth>0 && img.dataset.cinemaImageTier!=='placeholder';
        const posters = [...document.querySelectorAll('#ipad-popular-movies .ipad-edition__poster-card img')].filter(visible);
        const visibleSkeleton = [...document.querySelectorAll('#ipad-popular-movies .ipad-edition__poster-skeleton')].some(visible);
        return decoded(art) && posters.length>0 && posters.every(decoded) && !visibleSkeleton ? Math.round(performance.now()) : false;
      },undefined,{timeout:30000});
      result.heroAndVisiblePopularPostersMs = await ready.jsonValue();
      await ready.dispose();
    } catch { result.heroAndVisiblePopularPostersMs = null; }
    const metrics = await page.evaluate(async () => {
      const targets=[...document.querySelectorAll('.ipad-edition__cinema-hero-media img,#ipad-popular-movies .ipad-edition__poster-card img')].filter(el=>{
        const b=el.getBoundingClientRect();
        return el instanceof HTMLImageElement&&el.complete&&el.naturalWidth>0&&el.dataset.cinemaImageTier!=='placeholder'&&b.top<innerHeight&&b.bottom>0&&b.right>0&&b.left<innerWidth;
      });
      const decoded=await Promise.all(targets.map(async el=>{
        const started=performance.now();
        try {await el.decode();return {kind:el.closest('.ipad-edition__cinema-hero-media')?'hero':'poster',decodeWaitMs:performance.now()-started,decodedAtMs:performance.now()};}
        catch{return null;}
      }));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const renderOpportunityMs=performance.now();
      const nav = performance.getEntriesByType('navigation')[0];
      const entries = performance.getEntriesByType('resource');
      const slowResources=entries.filter(e=>e.duration>=1000).sort((a,b)=>b.duration-a.duration).slice(0,25).map(e=>{
        const u=new URL(e.name,location.href);
        const path=u.origin===location.origin?u.pathname:u.hostname;
        return {path,initiator:e.initiatorType,startMs:Math.round(e.startTime),totalMs:Math.round(e.duration),dnsMs:e.domainLookupEnd-e.domainLookupStart,tlsMs:e.secureConnectionStart>0?e.connectEnd-e.secureConnectionStart:null,ttfbMs:e.responseStart>0?e.responseStart-e.requestStart:null,downloadMs:e.responseStart>0?e.responseEnd-e.responseStart:null};
      });
      const image = selector => {
        const el = document.querySelector(selector);
        if (!(el instanceof HTMLImageElement) || !el.complete || !el.naturalWidth || el.dataset.cinemaImageTier==='placeholder') return null;
        const entry = entries.filter(e=>e.name===el.currentSrc).at(-1);
        return { width:el.naturalWidth,height:el.naturalHeight,resourceMs:entry ? Math.round(entry.duration) : null,downloadMs:entry&&entry.responseStart>0?Math.round(entry.responseEnd-entry.responseStart):null,transferBytes:entry&&entry.responseStart>0?entry.transferSize:null,availableTiming:Boolean(entry) };
      };
      const assets = { js:{count:0,transferBytes:0,encodedBodyBytes:0},css:{count:0,transferBytes:0,encodedBodyBytes:0} };
      for (const e of entries) {
        const u=new URL(e.name,location.href);
        if (u.origin!==location.origin) continue;
        const k=u.pathname.endsWith('.js')?'js':u.pathname.endsWith('.css')?'css':null;
        if (k) { assets[k].count++; assets[k].transferBytes+=e.transferSize; assets[k].encodedBodyBytes+=e.encodedBodySize; }
      }
      return { slowResources,decoded:decoded.filter(Boolean),renderOpportunityMs,ttfbMs:nav?.responseStart??null, dnsMs:nav?nav.domainLookupEnd-nav.domainLookupStart:null, tlsMs:nav?.secureConnectionStart>0?nav.connectEnd-nav.secureConnectionStart:null, fcpMs:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null, hero:image('.ipad-edition__cinema-hero-media img'), poster:image('#ipad-popular-movies .ipad-edition__poster-card img'), trendingRequests:entries.filter(e=>new URL(e.name,location.href).pathname==='/api/ipad-edition/trending').length, assets };
    });
    Object.assign(result,metrics);
    result.valid = result.heroAndVisiblePopularPostersMs !== null;
    return result;
  } catch { return { ...result,error:'Browser navigation or measurement failed' }; }
}
async function lighthouseSample(origin,label) {
  const file=join(scratch,label+'.json');
  try {
    await exec(join(tools,'node_modules','.bin','lighthouse'),[origin+'/ipad-edition','--quiet','--only-categories=performance','--form-factor=mobile','--throttling-method=simulate','--chrome-flags=--headless --disable-dev-shm-usage','--output=json','--output-path='+file],{timeout:120000,maxBuffer:8*1024*1024});
    const r=JSON.parse(await readFile(file,'utf8'));
    const final=new URL(r.finalDisplayedUrl ?? r.finalUrl);
    if (r.runtimeError || final.origin!==origin || final.pathname.replace(/\/$/,'')!=='/ipad-edition' || !Number.isFinite(r.categories?.performance?.score)) throw new Error('Invalid Lighthouse result');
    const audits = Object.fromEntries(Object.entries(r.audits??{}).map(([id,a])=>[id,{score:a.score??null,numericValue:a.numericValue??null,numericUnit:a.numericUnit??null,displayValue:a.displayValue??null}]));
    return {valid:true,score:Math.round(r.categories.performance.score*100),version:r.lighthouseVersion,fetchTime:r.fetchTime,formFactor:r.configSettings?.formFactor,throttlingMethod:r.configSettings?.throttlingMethod,audits};
  } catch { return {valid:false,error:'Lighthouse did not return a valid iPad route report'}; }
  finally { await rm(file,{force:true}); }
}
function summarize(v) {
  const goodHttp = v.html.filter(x=>x.valid);
  const goodTrending = v.trending.filter(x=>x.valid);
  const edgeKnown = goodTrending.filter(x=>x.cacheState!=='unknown');
  const b = mode => v.browser.filter(x=>x.mode===mode);
  const browserSummary = mode => ({
    valid:b(mode).filter(x=>x.valid).length,
    firstViewportArtworkMs:stats(b(mode).map(x=>x.heroAndVisiblePopularPostersMs)),
    htmlTtfbMs:stats(b(mode).map(x=>x.ttfbMs)),
    heroResourceMs:stats(b(mode).map(x=>x.hero?.resourceMs)),
    posterResourceMs:stats(b(mode).map(x=>x.poster?.resourceMs)),
    decodeWaitMs:stats(b(mode).flatMap(x=>(x.decoded??[]).map(d=>d.decodeWaitMs))),
    renderOpportunityMs:stats(b(mode).map(x=>x.renderOpportunityMs)),
    heroDownloadMs:stats(b(mode).map(x=>x.hero?.downloadMs)),
    posterDownloadMs:stats(b(mode).map(x=>x.poster?.downloadMs)),
    jsTransferBytes:stats(b(mode).map(x=>x.assets?.js.transferBytes)),
    cssTransferBytes:stats(b(mode).map(x=>x.assets?.css.transferBytes)),
  });
  return { htmlTtfbMs:stats(goodHttp.map(x=>x.ttfbMs)), trendingTtfbMs:stats(goodTrending.map(x=>x.ttfbMs)), edgeHitTtfbMs:stats(edgeKnown.filter(x=>x.cacheState==='hit').map(x=>x.ttfbMs)), edgeMissTtfbMs:stats(edgeKnown.filter(x=>x.cacheState==='miss').map(x=>x.ttfbMs)), edgeKnownCount:edgeKnown.length, edgeHitRate:edgeKnown.length?edgeKnown.filter(x=>x.cacheState==='hit').length/edgeKnown.length:null, browserCold:browserSummary('fresh-context'),browserWarm:browserSummary('same-context-reload'),lighthouseScore:stats(v.lighthouse.filter(x=>x.valid).map(x=>x.score)), lighthouseLcpMs:stats(v.lighthouse.filter(x=>x.valid).map(x=>x.audits['largest-contentful-paint']?.numericValue)), lighthouseFcpMs:stats(v.lighthouse.filter(x=>x.valid).map(x=>x.audits['first-contentful-paint']?.numericValue)), lighthouseTbtMs:stats(v.lighthouse.filter(x=>x.valid).map(x=>x.audits['total-blocking-time']?.numericValue)), trendingRequestCount:stats(v.browser.filter(x=>x.mode==='fresh-context').map(x=>x.trendingRequests)), cacheHeaderSamples:v.trending.map(x=>({state:x.cacheState,cacheControl:x.cacheControl,cdnCacheControl:x.cdnCacheControl,vary:x.vary,cacheStatus:x.cacheStatus})) };
}
const report={status:'INCOMPLETE',head:sha,route:'/ipad-edition',environment:{runner:'GitHub-hosted Ubuntu, region/operator unverified; not mainland three-carrier evidence',browserViewport:{width:1194,height:834,deviceScaleFactor:2},lighthouse:'mobile, simulated throttling, fresh audits',sampleCounts:{http:5,browserPairs:5,lighthouse:3},cache:'fresh browser context vs same-context reload; CDN hit/miss only from explicit Netlify Edge header; no forced edge cold cache',baselineCaveat:'Historical Netlify deployment may share the current upstream metadata bridge; comparisons do not isolate upstream changes.',scope:'Hero and visible popular posters ready, not a claim of all-page or physical Safari acceptance. No search/media source supplied to this test.'},versions:{}};
let browser;
try {
  const candidate=await resolveCandidate();
  report.environment.chrome=(await exec(process.env.CHROME_PATH,['--version'])).stdout.trim();
  for (const [name,target] of Object.entries({baseline,candidate})) report.versions[name]={...target,html:[],trending:[],browser:[],lighthouse:[]};
  browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  for(let i=0;i<5;i++) {
    for(const v of Object.values(report.versions)) {
      v.html.push(await httpSample(v.origin,'/ipad-edition'));
      v.trending.push(await httpSample(v.origin,'/api/ipad-edition/trending'));
      const context=await browser.newContext({viewport:{width:1194,height:834},deviceScaleFactor:2});
      try {
        const page=await context.newPage();
        v.browser.push({mode:'fresh-context',...await browserSample(page,v.origin)});
        v.browser.push({mode:'same-context-reload',...await browserSample(page,v.origin)});
      } finally { await context.close(); }
    }
  }
  await browser.close(); browser=undefined;
  for(let i=0;i<3;i++) for(const [name,v] of Object.entries(report.versions)) v.lighthouse.push(await lighthouseSample(v.origin,name+'-'+i));
  for(const v of Object.values(report.versions)) v.summary=summarize(v);
  const complete=Object.values(report.versions).every(v=>v.html.every(x=>x.valid)&&v.trending.every(x=>x.valid)&&v.browser.every(x=>x.valid)&&v.lighthouse.every(x=>x.valid));
  report.status=complete?'MEASURED':'INCOMPLETE';
  // Keep the A01–A10 measurements intact even if a bounded poster sample fails.
  report.posterDistribution = await measurePosterDistribution({baseline,candidate});
  await writeFile(join(out,'poster-distribution.json'),JSON.stringify(report.posterDistribution,null,2));
  console.log('Poster distribution evidence:',JSON.stringify(report.posterDistribution));
  if(!complete) process.exitCode=1;
} catch (err) {
  report.error=err instanceof Error ? err.name : 'measurement error';
  process.exitCode=1;
} finally {
  for(const v of Object.values(report.versions)) v.summary=summarize(v);
  await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({status:report.status,head:sha,environment:report.environment,versions:Object.fromEntries(Object.entries(report.versions).map(([k,v])=>[k,{sha:v.sha,summary:v.summary}]))},null,2));
  await browser?.close();
  await rm(scratch,{recursive:true,force:true});
}
