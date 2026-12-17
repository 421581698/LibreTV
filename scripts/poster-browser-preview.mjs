import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { officialImage } from '../src/lib/poster/popular-image-plan.mjs';
import { cacheLayerState } from './poster-distribution-preview.mjs';

const out='artifacts/china-preview-performance';
const report={status:'INCOMPLETE',manualSettings:[],apiOutcomes:[],scope:'actual post-warm Chromium images, operator unverified; no forced cold CDN or physical screen measurement',favoriteRoundTrip:{status:'INCOMPLETE'},pages:[],requests:[],head:process.env.GITHUB_SHA};
const keyFor=url=>createHash('sha256').update(url).digest('hex');
const identifyBangumi=(url)=>{
  try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['lain.bgm.tv','lain.bangumi.tv','lain.chii.in'].includes(u.hostname)?u.href:null;}catch{return null;}
};
const identify=(url,origin)=>{
  try{
    const u=new URL(url);
    const direct=officialImage(url);
    if(direct)return {key:keyFor(direct),provider:'tmdb',route:'direct',rendition:new URL(direct).pathname.split('/')[3]};
    const bangumi=identifyBangumi(url);
    if(bangumi)return {key:keyFor(bangumi),provider:'bangumi',route:'direct',rendition:'provider-original'};
    if(u.origin!==origin||u.pathname!=='/api/media-proxy'||u.searchParams.size!==1)return null;
    const target=officialImage(u.searchParams.get('url'));
    if(target)return {key:keyFor(target),provider:'tmdb',route:'proxy',rendition:new URL(target).pathname.split('/')[3]};
    const b=identifyBangumi(u.searchParams.get('url'));
    return b?{key:keyFor(b),provider:'bangumi',route:'proxy',rendition:'provider-original'}:null;
  }catch{return null;}
};
let browser;
try{
  const evidence=JSON.parse(await readFile(join(out,'report.json'),'utf8'));
  const warm=JSON.parse(await readFile(join(out,'poster-prewarm.json'),'utf8'));
  const candidate=evidence.versions?.candidate;
  if(process.env.GITHUB_REPOSITORY!=='421581698/LibreTV'||process.env.GITHUB_REF_NAME!=='feature/libretv-ipad-edition-product'||candidate?.sha!==report.head||warm.head!==report.head||!/^https:\/\/[a-f0-9]{24}--libretv-ujes\.netlify\.app$/.test(candidate.origin))throw Error('exact preview required');
  const origin=candidate.origin;
  const known=new Map(warm.assets.filter(a=>a.byteIdentical&&(a.verification?.cacheState==='hit'||a.verification?.durableState==='hit')).map(a=>[a.key,a.verification.digest]));
  const require=createRequire(join(process.env.CHINA_PERF_TOOLS,'package.json'));
  const {chromium}=require('playwright');
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  const context=await browser.newContext({viewport:{width:1194,height:834},deviceScaleFactor:2});
  const page=await context.newPage();
  let phase='home',bodyBudget=8*1024*1024;
  // Observe only the application's own relevant API response status, never
  // persist titles, user sources, credentials, query strings or response bodies.
  page.on('response',response=>{
    try{
      const u=new URL(response.url());
      if(u.origin===origin&&/^\/api\/(tmdb\/details|tmdb\/search|bangumi\/subject|search|status)(\/|$)/.test(u.pathname))
        report.apiOutcomes.push({phase,path:u.pathname,status:response.status(),retryAfter:response.headers()['retry-after']??null,metadataTransport:response.headers()['x-libretv-metadata-transport']??null,localBackpressure:response.headers()['x-libretv-metadata-backpressure']??null,stale:response.headers()['x-libretv-metadata-stale']==='true',partial:response.headers()['x-libretv-metadata-partial']==='true'});
    }catch{}
  });
  const phases=new Map(),pending=new Set();
  page.on('request',request=>{if(request.resourceType()==='image')phases.set(request,{phase,started:performance.now()});});
  page.on('requestfailed',request=>{
    const identity=identify(request.url(),origin);
    if(identity&&request.resourceType()==='image'){
      const meta=phases.get(request);
      report.requests.push({...identity,phase:meta?.phase,endedPhase:phase,totalMs:meta?Math.round(performance.now()-meta.started):null,ok:false,error:request.failure()?.errorText?.slice(0,80)});
    }
    phases.delete(request);
  });
  page.on('requestfinished',request=>{
    const identity=identify(request.url(),origin);
    const label=phases.get(request)?.phase;phases.delete(request);
    if(!identity||request.resourceType()!=='image')return;
    const task=(async()=>{
      try{
        const response=await request.response();
        if(!response){report.requests.push({...identity,phase:label,ok:false,error:'no response'});return;}
        const headers=await response.allHeaders();
        const timing=request.timing();
        const cacheStatus=headers['cache-status']??null;
        const length=Number(headers['content-length']);
        const entry={...identity,phase:label,ok:response.ok(),status:response.status(),cacheState:cacheLayerState(cacheStatus,'edge'),durableState:cacheLayerState(cacheStatus,'durable'),cacheStatus,serverTiming:headers['server-timing']??null,imageOriginResult:headers['x-libretv-image-origin-result']??null,ttfbMs:timing.responseStart>=0?Math.round(timing.responseStart):null,totalMs:timing.responseEnd>=0?Math.round(timing.responseEnd):null,downloadMs:timing.responseStart>=0&&timing.responseEnd>=timing.responseStart?Math.round(timing.responseEnd-timing.responseStart):null,prewarmVerified:known.has(identity.key),byteIdentical:null};
        if(entry.ok&&known.has(identity.key)&&identity.route==='proxy'&&Number.isSafeInteger(length)&&length>0&&length<=2*1024*1024&&length<=bodyBudget){
          bodyBudget-=length;
          try{const body=await response.body();entry.byteIdentical=createHash('sha256').update(body).digest('hex')===known.get(identity.key);}catch{/* unavailable browser body is unknown */}
        }
        report.requests.push(entry);
      }catch{report.requests.push({...identity,phase:label,ok:false,error:'browser response measurement unavailable'});}
    })();
    pending.add(task);void task.finally(()=>pending.delete(task));
  });
  async function measure(label,selector,scroll=false){
    phase=label;
    const record={page:label,ready:false,images:[]};
    try{
      if(scroll)await page.locator(selector).first().scrollIntoViewIfNeeded({timeout:12000});
      await page.waitForFunction(s=>{
        const images=[...document.querySelectorAll(s)].filter(el=>{const b=el.getBoundingClientRect();return b.width>0&&b.height>0&&b.top<innerHeight&&b.bottom>0&&b.right>0&&b.left<innerWidth;});
        return images.length>0&&images.every(el=>el.complete&&el.naturalWidth>0&&el.dataset.cinemaImageTier!=='placeholder');
      },selector,{timeout:15000});
      const data=await page.evaluate(async s=>{
        const visible=[...document.querySelectorAll(s)].filter(el=>{const b=el.getBoundingClientRect();return b.width>0&&b.height>0&&b.top<innerHeight&&b.bottom>0&&b.right>0&&b.left<innerWidth;});
        const entries=await Promise.all(visible.map(async el=>{
          const start=performance.now();
          let decoded=false;try{await el.decode();decoded=true;}catch{}
          return {url:el.currentSrc,decoded,width:el.naturalWidth,height:el.naturalHeight,decodeWaitMs:performance.now()-start};
        }));
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        return {entries,paintOpportunityMs:performance.now()};
      },selector);
      record.images=data.entries.map(({url,...rest})=>({...identify(url,origin),...rest}));
      record.ready=record.images.length>0&&record.images.every(x=>x.decoded);
      record.paintOpportunityMs=data.paintOpportunityMs;
    }catch{
      record.reason='real visible artwork unavailable or decode timeout';
      record.diagnostics=await page.evaluate(s=>{
        const nodes=[...document.querySelectorAll(s)];
        const detailState=document.querySelector('.ipad-detail-state');
        const searchError=document.querySelector('.ipad-edition__search-error,[role="alert"]');
        return {matchedImages:nodes.length,complete:nodes.filter(e=>e.complete).length,decoded:nodes.filter(e=>e.naturalWidth>0).length,detailStatePresent:Boolean(detailState),searchErrorPresent:Boolean(searchError),noSourcesMessage:document.body.innerText.includes('尚未启用可用的点播源')};
      },selector).catch(()=>null);
    }
    report.pages.push(record);
  }
  await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
  await measure('home','.ipad-edition__cinema-hero-media img,#ipad-popular-movies .ipad-edition__poster-card img');
  const first=page.locator('#ipad-popular-movies .ipad-edition__poster-card').first();
  const title=(await first.locator('strong').textContent({timeout:6000}))?.trim();
  await measure('series','#ipad-popular-series .ipad-edition__poster-card img',true);
  async function checkDetail(label,selector,provider,type){
    phase=label;
    try{
      const card=page.locator(selector).first();
      await card.scrollIntoViewIfNeeded({timeout:10000});
      const expectedTitle=(await card.locator('strong').textContent({timeout:5000}))?.trim();
      await card.click({timeout:10000});
      await page.waitForURL('**/ipad-edition/detail?**',{timeout:10000});
      const params=new URL(page.url()).searchParams;
      const identityOk=provider==='tmdb'?Boolean(params.get('tmdbId')&&params.get('tmdbType')===type&&!params.has('bangumiId')):Boolean(params.get('bangumiId')&&!params.has('tmdbId'));
      await measure(label,'.ipad-cinema-hero__poster,.ipad-cinema-hero__image');
      const item=report.pages.at(-1);
      if(provider==='bangumi'&&item.ready){
        // Auxiliary data is independent; do not turn a successful core
        // detail page into a false claim of complete credits.
        await page.waitForFunction(()=>document.querySelector('[aria-label="动漫角色"]')&&document.querySelector('[aria-label="关联作品"]'),undefined,{timeout:5000}).catch(()=>{});
      }
      item.identityOk=identityOk;
      item.metadata=await page.evaluate(()=>({nativeCharacters:Boolean(document.querySelector('[aria-label="动漫角色"]')),nativeRelations:Boolean(document.querySelector('[aria-label="关联作品"]')),nativeEpisodes:Boolean(document.querySelector('[aria-label="剧集资料"]')),detail:Boolean(document.querySelector('[data-ipad-detail-page="true"]')),info:Boolean(document.querySelector('.ipad-cinema-info')),overview:Boolean(document.querySelector('.ipad-cinema-overview')),cast:Boolean(document.querySelector('.ipad-cinema-hero-credits')),playButton:Boolean(document.querySelector('.ipad-cinema-play'))}));
      item.titleContextPresent=Boolean(expectedTitle&&params.get('title')===expectedTitle);
      item.ready=item.ready&&item.identityOk&&item.titleContextPresent&&item.metadata.detail&&item.metadata.info&&item.metadata.playButton;
    }catch{report.pages.push({page:label,ready:false,images:[],reason:'detail navigation or metadata unavailable'});}
  }
  await checkDetail('detail','#ipad-popular-movies .ipad-edition__poster-card','tmdb','movie');
  // A real favorite created through the existing UI in this disposable test
  // browser, not injected sample data or any change to the user's library.
  if(report.pages.at(-1)?.ready){
    phase='favorite';
    try{
      const id=new URL(page.url()).searchParams.get('tmdbId');
      const add=page.getByRole('button',{name:'加入片单',exact:true});
      await add.click({timeout:8000});
      await page.getByRole('button',{name:'从片单移除',exact:true}).waitFor({timeout:8000});
      await page.goto(origin+'/ipad-edition/library',{waitUntil:'domcontentloaded',timeout:25000});
      const favorite=page.locator('.ipad-edition__library-card a.ipad-edition__poster-card').first();
      await favorite.waitFor({timeout:8000});
      const link=new URL(await favorite.getAttribute('href'),origin);
      const identityOk=link.searchParams.get('tmdbId')===id&&link.searchParams.get('tmdbType')==='movie'&&!link.searchParams.has('bangumiId');
      await checkDetail('detail-favorite','.ipad-edition__library-card a.ipad-edition__poster-card','tmdb','movie');
      const restored=page.getByRole('button',{name:'从片单移除',exact:true});
      await restored.waitFor({timeout:8000});
      const restoredId=new URL(page.url()).searchParams.get('tmdbId')===id;
      await restored.click({timeout:8000});
      await page.getByRole('button',{name:'加入片单',exact:true}).waitFor({timeout:8000});
      report.favoriteRoundTrip={status:identityOk&&restoredId&&report.pages.at(-1)?.ready?'MEASURED':'INCOMPLETE',identityOk,restoredId,removed:true};
    }catch{report.favoriteRoundTrip={status:'INCOMPLETE',reason:'real favorite round trip unavailable'};}
  }
  phase='return-home';
  await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
  await checkDetail('detail-tv','#ipad-popular-series .ipad-edition__poster-card','tmdb','tv');
  phase='return-home';
  await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
  await page.locator('#ipad-anime-calendar').scrollIntoViewIfNeeded({timeout:12000});
  await checkDetail('detail-anime','#ipad-anime-calendar .ipad-edition__anime-card','bangumi','tv');
  phase='search-popular';
  await page.goto(origin+'/ipad-edition/search',{waitUntil:'domcontentloaded',timeout:25000});
  await measure('search-popular','.desktop-search-popular img');
  await checkDetail('detail-search-popular','.desktop-search-popular button','tmdb','movie');
  phase='search-popular';
  await page.goto(origin+'/ipad-edition/search',{waitUntil:'domcontentloaded',timeout:25000});
  if(title){
    phase='search-results';
    await page.getByRole('textbox',{name:'搜索影视内容'}).fill(title);
    const searchStart=Date.now();
    await page.locator('.ipad-search-submit').click();
    await measure('search-results','.ipad-edition__result-card img');
    report.platformSearch={elapsedMs:Date.now()-searchStart,ready:report.pages.at(-1)?.ready===true,catalogueResults:await page.locator('[data-catalogue-result="tmdb"]').count()};
    if(report.platformSearch.catalogueResults>0){
      const card=page.locator('[data-catalogue-result="tmdb"]').first();
      const expected=(await card.locator('small').textContent())?.includes('电视剧')?'tv':'movie';
      await checkDetail('detail-platform-search','[data-catalogue-result="tmdb"]','tmdb',expected);
    }
    report.thirdPartyPlayback={status:'NOT_REQUIRED_FOR_NETWORK_SCOPE',reason:'user-configured authorized source'};

  }
  phase='collection-movie';
  await page.goto(origin+'/ipad-edition/movies',{waitUntil:'domcontentloaded',timeout:25000});
  await checkDetail('detail-collection-movie','.ipad-edition__collection-grid .ipad-edition__poster-card','tmdb','movie');
  phase='collection-tv';
  await page.goto(origin+'/ipad-edition/series',{waitUntil:'domcontentloaded',timeout:25000});
  await checkDetail('detail-collection-tv','.ipad-edition__collection-grid .ipad-edition__poster-card','tmdb','tv');
  phase='collection-anime';
  await page.goto(origin+'/ipad-edition/anime',{waitUntil:'domcontentloaded',timeout:25000});
  await checkDetail('detail-collection-anime','.ipad-edition__collection-grid .ipad-edition__poster-card','bangumi','tv');
  await Promise.allSettled([...pending]);
  await context.close();
  await Promise.allSettled([...pending]);
  for(const [request,meta] of phases){
    const identity=identify(request.url(),origin);
    if(identity)report.requests.push({...identity,phase:meta.phase,endedPhase:phase,ok:false,error:'request still unresolved at context close'});
  }
  phases.clear();
  // Separate fresh contexts with real persisted settings as produced by the
  // existing app. These are browser compatibility tests, not edits to any
  // real user's account. No custom third-party endpoint is contacted.
  for(const mode of ['direct','proxy']){
    const manualContext=await browser.newContext({viewport:{width:1194,height:834},deviceScaleFactor:2});
    try{
      await manualContext.addInitScript(value=>{
        localStorage.setItem('libretv-settings',JSON.stringify({version:9,state:{imageProxyMode:value,imageProxyModeTouched:true,customImageProxy:''}}));
      },mode);
      const manualPage=await manualContext.newPage();
      const attempts=[];
      manualPage.on('request',request=>{const id=identify(request.url(),origin);if(id&&request.resourceType()==='image'&&known.has(id.key))attempts.push(id);});
      await manualPage.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
      await manualPage.waitForFunction(()=>{const img=document.querySelector('#ipad-popular-movies .ipad-edition__poster-card img');return img?.complete&&img.naturalWidth>0&&img.dataset.cinemaImageTier!=='placeholder';},undefined,{timeout:15000});
      const result=await manualPage.evaluate(()=>{
        const state=JSON.parse(localStorage.getItem('libretv-settings')||'{}').state;
        const hero=document.querySelector('.ipad-edition__cinema-hero-media img');
        const poster=document.querySelector('#ipad-popular-movies .ipad-edition__poster-card img');
        return {mode:state?.imageProxyMode,touched:state?.imageProxyModeTouched,heroPriority:hero?.fetchPriority,posterPriority:poster?.fetchPriority,hero:hero?.currentSrc,poster:poster?.currentSrc};
      });
      const firstRoutes=new Map();
      for(const a of attempts)if(!firstRoutes.has(a.key))firstRoutes.set(a.key,a.route);
      // iPad preferNativeImage intentionally preserves original direct-first
      // in both legacy explicit modes; the new automatic override must not run.
      const poster=identify(result.poster,origin);
      report.manualSettings.push({mode,storedMode:result.mode,touched:result.touched,heroPriority:result.heroPriority,posterPriority:result.posterPriority,firstRoutes:[...firstRoutes.values()],posterRoute:poster?.route,passed:result.mode===mode&&result.touched===true&&firstRoutes.size>0&&[...firstRoutes.values()].every(r=>r==='direct')&&result.posterPriority==='auto'});
    }catch{report.manualSettings.push({mode,passed:false,reason:'manual setting browser measurement incomplete'});}
    finally{await manualContext.close();}
  }
  const proven=report.requests.filter(r=>r.prewarmVerified&&r.route==='proxy');
  const hits=proven.filter(r=>r.ok&&(r.cacheState==='hit'||r.durableState==='hit'));
  const counts=new Map();
  for(const r of report.requests){const k=r.phase+':'+r.key;const item=counts.get(k)??{requests:0,routes:new Set()};item.requests++;item.routes.add(r.route);counts.set(k,item);}
  report.summary={requests:report.requests.length,successful:report.requests.filter(r=>r.ok).length,verifiedPrewarmProxyRequests:proven.length,verifiedPrewarmCdnHits:hits.length,verifiedPrewarmCdnHitRate:proven.length?hits.length/proven.length:null,byteMatches:proven.filter(r=>r.byteIdentical===true).length,byteMismatches:proven.filter(r=>r.byteIdentical===false).length,duplicateIdentityGroups:[...counts.values()].filter(x=>x.requests>1).length,multipleRouteIdentityGroups:[...counts.values()].filter(x=>x.routes.size>1).length};
  report.status=report.pages.length>=12&&report.pages.every(x=>x.ready)&&report.favoriteRoundTrip.status==='MEASURED'&&report.manualSettings.length===2&&report.manualSettings.every(x=>x.passed)&&hits.length>0&&report.summary.byteMatches>0&&report.summary.byteMismatches===0?'MEASURED':'INCOMPLETE';
}catch{report.error='actual browser navigation or measurement incomplete';}
finally{
  await browser?.close();
  await writeFile(join(out,'poster-browser-paths.json'),JSON.stringify(report,null,2));
  console.log('Poster browser path evidence:',JSON.stringify({status:report.status,pages:report.pages.map(p=>({page:p.page,ready:p.ready,count:p.images.length,paintOpportunityMs:p.paintOpportunityMs,proxy:p.images.filter(x=>x.route==='proxy').length,direct:p.images.filter(x=>x.route==='direct').length,identityOk:p.identityOk,metadata:p.metadata,diagnostics:p.diagnostics,reason:p.reason})),summary:report.summary,platformSearch:report.platformSearch,thirdPartyPlayback:report.thirdPartyPlayback,favoriteRoundTrip:report.favoriteRoundTrip,failedRequests:report.requests.filter(r=>!r.ok).map(r=>({key:r.key,provider:r.provider,phase:r.phase,endedPhase:r.endedPhase,totalMs:r.totalMs,route:r.route,status:r.status,error:r.error,rendition:r.rendition})),manualSettings:report.manualSettings,apiOutcomes:report.apiOutcomes,error:report.error}));
}
