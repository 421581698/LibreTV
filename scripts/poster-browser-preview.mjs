import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { officialImage } from '../src/lib/poster/popular-image-plan.mjs';
import { cacheLayerState } from './poster-distribution-preview.mjs';

const out='artifacts/china-preview-performance';
const report={status:'INCOMPLETE',scope:'actual post-warm Chromium images, operator unverified; no forced cold CDN or physical screen measurement',pages:[],requests:[],head:process.env.GITHUB_SHA};
const keyFor=url=>createHash('sha256').update(url).digest('hex');
const identify=(url,origin)=>{
  try{
    const u=new URL(url);
    const direct=officialImage(url);
    if(direct)return {key:keyFor(direct),route:'direct',rendition:new URL(direct).pathname.split('/')[3]};
    if(u.origin!==origin||u.pathname!=='/api/media-proxy'||u.searchParams.size!==1)return null;
    const target=officialImage(u.searchParams.get('url'));
    return target?{key:keyFor(target),route:'proxy',rendition:new URL(target).pathname.split('/')[3]}:null;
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
  const phases=new Map(),pending=new Set();
  page.on('request',request=>{if(request.resourceType()==='image')phases.set(request,phase);});
  page.on('requestfailed',request=>{
    const identity=identify(request.url(),origin);
    if(identity&&request.resourceType()==='image')report.requests.push({...identity,phase:phases.get(request),ok:false,error:request.failure()?.errorText?.slice(0,80)});
    phases.delete(request);
  });
  page.on('requestfinished',request=>{
    const identity=identify(request.url(),origin);
    const label=phases.get(request);phases.delete(request);
    if(!identity||request.resourceType()!=='image'||report.requests.length>=200)return;
    const task=(async()=>{
      try{
        const response=await request.response();
        if(!response)return;
        const headers=await response.allHeaders();
        const timing=request.timing();
        const cacheStatus=headers['cache-status']??null;
        const length=Number(headers['content-length']);
        const entry={...identity,phase:label,ok:response.ok(),status:response.status(),cacheState:cacheLayerState(cacheStatus,'edge'),durableState:cacheLayerState(cacheStatus,'durable'),cacheStatus,totalMs:timing.responseEnd>=0?Math.round(timing.responseEnd):null,downloadMs:timing.responseStart>=0&&timing.responseEnd>=timing.responseStart?Math.round(timing.responseEnd-timing.responseStart):null,prewarmVerified:known.has(identity.key),byteIdentical:null};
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
    }catch{record.reason='real visible artwork unavailable or decode timeout';}
    report.pages.push(record);
  }
  await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
  await measure('home','.ipad-edition__cinema-hero-media img,#ipad-popular-movies .ipad-edition__poster-card img');
  const first=page.locator('#ipad-popular-movies .ipad-edition__poster-card').first();
  const title=(await first.locator('strong').textContent({timeout:6000}))?.trim();
  await measure('series','#ipad-popular-series .ipad-edition__poster-card img',true);
  phase='detail';
  await first.click({timeout:12000});
  await page.waitForURL('**/ipad-edition/detail?**',{timeout:15000});
  await measure('detail','.ipad-cinema-hero__poster,.ipad-cinema-hero__image');
  phase='search-popular';
  await page.goto(origin+'/ipad-edition/search',{waitUntil:'domcontentloaded',timeout:25000});
  await measure('search-popular','.desktop-search-popular img');
  if(title){
    phase='search-results';
    await page.getByRole('textbox',{name:'搜索影视内容'}).fill(title);
    await page.locator('.ipad-search-submit').click();
    await measure('search-results','.ipad-edition__result-card img');
  }
  await Promise.allSettled([...pending]);
  await context.close();
  const proven=report.requests.filter(r=>r.prewarmVerified&&r.route==='proxy');
  const hits=proven.filter(r=>r.ok&&(r.cacheState==='hit'||r.durableState==='hit'));
  const counts=new Map();
  for(const r of report.requests){const k=r.phase+':'+r.key;const item=counts.get(k)??{requests:0,routes:new Set()};item.requests++;item.routes.add(r.route);counts.set(k,item);}
  report.summary={requests:report.requests.length,successful:report.requests.filter(r=>r.ok).length,verifiedPrewarmProxyRequests:proven.length,verifiedPrewarmCdnHits:hits.length,verifiedPrewarmCdnHitRate:proven.length?hits.length/proven.length:null,byteMatches:proven.filter(r=>r.byteIdentical===true).length,byteMismatches:proven.filter(r=>r.byteIdentical===false).length,duplicateIdentityGroups:[...counts.values()].filter(x=>x.requests>1).length,multipleRouteIdentityGroups:[...counts.values()].filter(x=>x.routes.size>1).length};
  report.status=report.pages.length>=5&&report.pages.every(x=>x.ready)&&hits.length>0&&report.summary.byteMatches>0&&report.summary.byteMismatches===0?'MEASURED':'INCOMPLETE';
}catch{report.error='actual browser navigation or measurement incomplete';}
finally{
  await browser?.close();
  await writeFile(join(out,'poster-browser-paths.json'),JSON.stringify(report,null,2));
  console.log('Poster browser path evidence:',JSON.stringify({status:report.status,pages:report.pages.map(p=>({page:p.page,ready:p.ready,count:p.images.length,paintOpportunityMs:p.paintOpportunityMs,proxy:p.images.filter(x=>x.route==='proxy').length,direct:p.images.filter(x=>x.route==='direct').length})),summary:report.summary,error:report.error}));
}
