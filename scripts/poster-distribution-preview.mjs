import { createHash } from 'node:crypto';

// Small, on-demand CI sample, never a scheduled crawler or a permanent mirror.
// Same source bytes and renditions on both immutable deployments. No source
// URL, credential, picture bytes or private browsing history is exported.
const MAX_TOTAL_BYTES=24*1024*1024;
const MAX_IMAGE_BYTES=4*1024*1024;
export function officialImage(value) {
  try {
    const u=new URL(value);
    return u.origin==='https://image.tmdb.org' && !u.username && !u.password && !u.search && !u.hash &&
      /^\/t\/p\/(original|w[1-9]\d{1,3}|h[1-9]\d{1,3})\/[A-Za-z0-9_-]{1,180}\.(jpg|jpeg|png|webp|avif)$/i.test(u.pathname) ? u.href : null;
  } catch {return null;}
}
function sampleStats(values) {
  const a=values.filter(Number.isFinite).sort((x,y)=>x-y);
  return {n:a.length,median:a.length?(a.length%2?a[(a.length-1)/2]:(a[a.length/2-1]+a[a.length/2])/2):null,p95:a.length?a[Math.ceil(.95*a.length)-1]:null};
}
export function cacheLayerState(value,layer) {
  const entry=value?.split(',').find(s=>s.trim().toLowerCase().startsWith('"netlify '+layer+'"'));
  if(!entry)return 'unknown';
  if(/;\s*hit(?:\s*;|\s*$)/i.test(entry))return 'hit';
  if(/;\s*fwd=(?:uri-miss|vary-miss|miss|stale)(?:\s*;|\s*$)/i.test(entry))return 'miss';
  return 'unknown';
}
export async function getImage(url,budget) {
  const started=performance.now();
  const byteLimit=budget.limit??MAX_TOTAL_BYTES;
  const imageLimit=budget.imageLimit??MAX_IMAGE_BYTES;
  if (budget.used>=byteLimit) return {ok:false,reason:'sample byte budget exhausted'};
  try {
    // Match the existing proxy's ordinary image request headers for the
    // official reference, without changing live proxy behavior or image bytes.
    const headers=officialImage(url)?{
      'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      'Accept':'*/*','Accept-Language':'zh-CN,zh;q=0.9,en;q=0.8','Referer':'https://image.tmdb.org/',
    }:undefined;
    const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});
    const ttfbMs=Math.round(performance.now()-started);
    const cacheStatus=response.headers.get('cache-status');
    const metadata={status:response.status,ttfbMs,cacheState:cacheLayerState(cacheStatus,'edge'),durableState:cacheLayerState(cacheStatus,'durable'),cacheStatus,cachePolicy:response.headers.get('x-libretv-image-cache-policy'),originResult:response.headers.get('x-libretv-image-origin-result'),cacheControl:response.headers.get('cache-control'),type:response.headers.get('content-type')?.split(';')[0]??null};
    if (!response.ok||!response.body||!['image/jpeg','image/png','image/webp','image/avif'].includes(metadata.type)) {
      await response.body?.cancel();return {...metadata,ok:false,reason:'upstream not successful raster'};
    }
    const declared=Number(response.headers.get('content-length')||0);
    if (declared>imageLimit||budget.used+declared>byteLimit) {
      await response.body.cancel();return {...metadata,ok:false,reason:'sample byte budget exhausted'};
    }
    const reader=response.body.getReader(), hash=createHash('sha256');
    let bytes=0;
    try {
      for (;;) {
        const {done,value}=await reader.read();
        if(done)break;
        bytes+=value.byteLength;budget.used+=value.byteLength;
        if(bytes>imageLimit||budget.used>byteLimit) {
          await reader.cancel();return {...metadata,ok:false,reason:'sample byte budget exhausted'};
        }
        hash.update(value);
      }
    } finally {reader.releaseLock();}
    return {...metadata,ok:bytes>0,bytes,totalMs:Math.round(performance.now()-started),digest:hash.digest('hex')};
  } catch(error) {return {ok:false,reason:error?.name==='TimeoutError'||error?.name==='AbortError'?'timeout':'network error',elapsedMs:Math.round(performance.now()-started)};}
}
export async function measurePosterDistribution({baseline,candidate}) {
  const budget={used:0};
  const report={status:'INCOMPLETE',scope:'bounded on-demand CI prewarm and byte comparison; not regional, no forced CDN cold cache',maxSampleBytes:MAX_TOTAL_BYTES,usedSampleBytes:0,assets:[]};
  try {
    const response=await fetch(candidate.origin+'/api/ipad-edition/trending',{signal:AbortSignal.timeout(15000),redirect:'error'});
    if (!response.ok) throw Error('real catalogue unavailable');
    const catalogue=await response.json();
    const movies=Array.isArray(catalogue.movies)?catalogue.movies:[];
    const series=Array.isArray(catalogue.series)?catalogue.series:[];
    const assets=[],seen=new Set();
    const add=(kind,value)=>{
      const url=officialImage(value);
      if(url&&!seen.has(url)){seen.add(url);assets.push({kind,url});}
    };
    for(const item of movies.slice(0,3))add('movie-poster',item.cover);
    for(const item of series.slice(0,3))add('series-poster',item.cover);
    for(const item of movies.slice(0,2))add('backdrop',item.backdrop);
    if(assets.length<6||!assets.some(a=>a.kind==='backdrop')||!assets.some(a=>a.kind==='series-poster'))throw Error('representative real artwork missing');
    for(const asset of assets) {
      const direct=await getImage(asset.url,budget);
      const record={kind:asset.kind,rendition:new URL(asset.url).pathname.split('/')[3],direct,versions:{}};
      report.assets.push(record);
      for(const [name,version] of Object.entries({baseline,candidate})) {
        const sameOrigin=version.origin+'/api/media-proxy?url='+encodeURIComponent(asset.url);
        // The first request is an observed initial request, not proof of an
        // empty edge cache. Subsequent requests are actual warm candidates.
        const initial=await getImage(sameOrigin,budget);
        const repeat=[];
        for(let i=0;i<4;i++) repeat.push(await getImage(sameOrigin,budget));
        const samples=[initial,...repeat];
        const known=repeat.filter(x=>x.ok&&(x.cacheState!=='unknown'||x.durableState!=='unknown'));
        record.versions[name]={initial,repeat,observedWarmEdgeHitRate:repeat.filter(x=>x.ok&&x.cacheState!=='unknown').length?repeat.filter(x=>x.ok&&x.cacheState==='hit').length/repeat.filter(x=>x.ok&&x.cacheState!=='unknown').length:null,observedWarmCdnHitRate:known.length?known.filter(x=>x.cacheState==='hit'||x.durableState==='hit').length/known.length:null,knownWarmSamples:known.length,successful:samples.filter(x=>x.ok).length,total:samples.length,byteIdentical:direct.ok&&samples.every(x=>x.ok&&x.digest===direct.digest),ttfbMs:sampleStats(samples.filter(x=>x.ok).map(x=>x.ttfbMs)),totalMs:sampleStats(samples.filter(x=>x.ok).map(x=>x.totalMs))};
      }
    }
    for (const asset of report.assets) {
      const original=asset.versions.baseline;
      const current=asset.versions.candidate;
      const reference=original?.initial;
      asset.proxyByteIdentical=Boolean(reference?.ok&&original&&current&&[original.initial,...original.repeat,current.initial,...current.repeat].every(s=>s.ok&&s.digest===reference.digest));
    }
    const aggregate={};
    for(const name of ['baseline','candidate']){
      const repeats=report.assets.flatMap(a=>a.versions[name]?.repeat??[]);
      const all=report.assets.flatMap(a=>[a.versions[name]?.initial,...(a.versions[name]?.repeat??[])]).filter(Boolean);
      const known=repeats.filter(x=>x.ok&&(x.cacheState!=='unknown'||x.durableState!=='unknown'));
      const hits=known.filter(x=>x.cacheState==='hit'||x.durableState==='hit').length;
      aggregate[name]={assets:report.assets.length,requests:all.length,successful:all.filter(x=>x.ok).length,knownWarmSamples:known.length,warmCdnHits:hits,warmCdnHitRate:known.length?hits/known.length:null,warmCdnHitRateAllAttempts:repeats.length?hits/repeats.length:null,unknownOrFailedWarm:repeats.length-known.length,byteIdenticalAssets:report.assets.filter(a=>a.versions[name]?.byteIdentical).length,regionalFunctionHits:all.filter(x=>x.ok&&x.cacheState==='miss'&&x.durableState!=='hit'&&x.originResult==='regional-hit').length};
    }
    report.aggregate=aggregate;
    report.proxyByteIdenticalAssets=report.assets.filter(a=>a.proxyByteIdentical).length;
    report.directReferenceMatches=report.assets.filter(a=>a.versions.candidate?.byteIdentical).length;
    if(report.assets.length>=6&&report.assets.every(a=>a.direct.ok&&Object.values(a.versions).every(v=>v.byteIdentical)))report.status='MEASURED';
  } catch {report.error='catalogue or sample unavailable';}
  finally {report.usedSampleBytes=budget.used;}
  return report;
}
