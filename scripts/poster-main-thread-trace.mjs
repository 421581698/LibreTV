// Single bounded real Chromium CPU/trace recording on the exact deployed candidate.
// Store a sanitized stack and event summary, not raw browser trace URLs or bodies.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
const out='artifacts/china-preview-performance';
const report={head:process.env.GITHUB_SHA,status:'INCOMPLETE',scope:'actual Chromium trace and V8 sampling; non-Lighthouse run, operator unverified',longTasks:[],cpuFrames:[],events:[]};
let browser;
const safeScript=value=>{
  try{const u=new URL(value);return u.pathname.startsWith('/_next/static/')?u.pathname.slice(0,240):u.origin===origin?u.pathname.split('/').slice(0,3).join('/'):'external';}
  catch{return value?'inline-or-native':'native';}
};
let origin='';
try{
  const evidence=JSON.parse(await readFile(join(out,'report.json'),'utf8'));
  const candidate=evidence.versions?.candidate;
  if(process.env.GITHUB_REPOSITORY!=='421581698/LibreTV'||process.env.GITHUB_REF_NAME!=='feature/libretv-ipad-edition-product'||candidate?.sha!==report.head||!/^https:\/\/[a-f0-9]{24}--libretv-ujes\.netlify\.app$/.test(candidate.origin))throw Error('exact deployment required');
  origin=candidate.origin;
  const require=createRequire(join(process.env.CHINA_PERF_TOOLS,'package.json'));
  const {chromium}=require('playwright');
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const session=await context.newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate',{rate:4});
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval',{interval:1000});
  await session.send('Profiler.start');
  const traceEvents=[];
  session.on('Tracing.dataCollected',event=>{if(traceEvents.length<100000)traceEvents.push(...event.value.slice(0,100000-traceEvents.length));});
  const complete=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve));
  await session.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,disabled-by-default-devtools.timeline,loading,toplevel',transferMode:'ReportEvents'});
  await page.goto(origin+'/ipad-edition',{waitUntil:'domcontentloaded',timeout:25000});
  let ready=false;
  try{
    await page.waitForFunction(()=>{const hero=document.querySelector('.ipad-edition__cinema-hero-media img');return hero?.complete&&hero.naturalWidth>0&&hero.dataset.cinemaImageTier!=='placeholder';},undefined,{timeout:12000});
    ready=true;
  }catch{}
  await page.waitForTimeout(1500);
  const metrics=await page.evaluate(()=>({fcp:performance.getEntriesByName('first-contentful-paint')[0]?.startTime??null,readyAt:performance.now()}));
  const {profile}=await session.send('Profiler.stop');
  await session.send('Tracing.end');
  await complete;
  const byId=new Map(profile.nodes.map(n=>[n.id,n]));
  const parents=new Map();
  for(const node of profile.nodes)for(const child of node.children??[])parents.set(child,node.id);
  const samples=new Map();
  for(let i=0;i<(profile.samples??[]).length;i++){
    const id=profile.samples[i],us=profile.timeDeltas?.[i]??0;
    samples.set(id,(samples.get(id)??0)+us);
  }
  const frame=n=>({function:(n?.callFrame?.functionName||'(anonymous)').slice(0,100),script:safeScript(n?.callFrame?.url),line:(n?.callFrame?.lineNumber??-1)+1,column:(n?.callFrame?.columnNumber??-1)+1});
  report.cpuFrames=[...samples.entries()].sort((a,b)=>b[1]-a[1]).slice(0,35).map(([id,us])=>{
    const stack=[];let current=id;
    for(let i=0;i<12&&current!==undefined;i++){stack.push(frame(byId.get(current)));current=parents.get(current);}
    return {selfSampleMs:Math.round(us/1000),stack};
  });
  const rendererThreads=new Set(traceEvents.filter(e=>e.name==='thread_name'&&e.args?.name==='CrRendererMain').map(e=>e.pid+':'+e.tid));
  const onMain=e=>rendererThreads.has(e.pid+':'+e.tid);
  const events=traceEvents.filter(e=>e.ph==='X'&&Number.isFinite(e.dur)&&onMain(e));
  // Events may nest: per-category sums are not additive TBT.
  const names=['RunTask','ThreadControllerImpl::RunTask','EvaluateScript','FunctionCall','UpdateLayoutTree','Layout','Paint','Decode Image','ImageDecodeTask','ParseHTML','FireAnimationFrame','TimerFire'];
  const aggregates=new Map();
  for(const e of events){if(!names.includes(e.name))continue;const row=aggregates.get(e.name)??{name:e.name,count:0,totalMs:0,maxMs:0};row.count++;row.totalMs+=e.dur/1000;row.maxMs=Math.max(row.maxMs,e.dur/1000);aggregates.set(e.name,row);}
  report.events=[...aggregates.values()].map(x=>({...x,totalMs:Math.round(x.totalMs),maxMs:Math.round(x.maxMs)}));
  const long=events.filter(e=>['RunTask','ThreadControllerImpl::RunTask'].includes(e.name)&&e.dur>=50000).sort((a,b)=>b.dur-a.dur).slice(0,25);
  report.longTasks=long.map(e=>({durationMs:Math.round(e.dur/1000),nested:events.filter(n=>n.pid===e.pid&&n.tid===e.tid&&n.ts>=e.ts&&n.ts+n.dur<=e.ts+e.dur&&names.includes(n.name)&&n.name!==e.name).sort((a,b)=>b.dur-a.dur).slice(0,6).map(n=>({name:n.name,durationMs:Math.round(n.dur/1000),script:safeScript(n.args?.data?.url),line:n.args?.data?.lineNumber??null}))}));
  report.metrics=metrics;report.heroReady=ready;report.traceEventCount=traceEvents.length;report.truncated=traceEvents.length>=100000;
  report.status=ready&&rendererThreads.size>0&&report.cpuFrames.length>0&&!report.truncated?'MEASURED':'INCOMPLETE';
  await context.close();
}catch(error){report.error=error?.name??'trace incomplete';}
finally{
  await browser?.close();
  await writeFile(join(out,'chromium-main-thread-trace.json'),JSON.stringify(report,null,2));
  console.log('Chromium main thread evidence:',JSON.stringify({status:report.status,heroReady:report.heroReady,events:report.events,longTasks:report.longTasks.slice(0,5),cpuFrames:report.cpuFrames.slice(0,8),error:report.error}));
}
