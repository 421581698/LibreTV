#!/usr/bin/env node
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { getImage } from './poster-distribution-preview.mjs';
import { popularImagePlan,popularImageProxyUrl,POPULAR_IMAGE_LIMIT } from '../src/lib/poster/popular-image-plan.mjs';
import { createHash } from 'node:crypto';

// Deployment warm-up, not a benchmark. Reuse the exact measured candidate
// after cold/warm measurement so this task does not contaminate its samples.
// One finite run per existing branch CI; no cron, paid storage or broad crawl.
const out='artifacts/china-preview-performance';
const report={status:'INCOMPLETE',scope:'one-time exact-deployment cache warm-up; no regional or long-term hit-rate claim',head:process.env.GITHUB_SHA,assets:[],maxAssets:POPULAR_IMAGE_LIMIT,maxBytes:8*1024*1024};
const budget={used:0,limit:report.maxBytes,imageLimit:2*1024*1024};
const metadataOnly=process.argv.includes('--metadata-only');
const metadata={status:'INCOMPLETE',maxRequests:9,requests:[]};
try {
  if(process.env.GITHUB_REPOSITORY!=='421581698/LibreTV'||
     process.env.GITHUB_REF_NAME!=='feature/libretv-ipad-edition-product'||
     !/^[a-f0-9]{40}$/.test(report.head??''))throw Error('branch guard');
  const evidence=JSON.parse(await readFile(out+'/report.json','utf8'));
  const candidate=evidence.versions?.candidate;
  if(candidate?.sha!==report.head||
     !/^https:\/\/[a-f0-9]{24}--libretv-ujes\.netlify\.app$/.test(candidate?.origin??''))throw Error('exact deploy unavailable');
  if(metadataOnly){
    const browser=JSON.parse(await readFile(out+'/poster-browser-paths.json','utf8'));
    if(browser.head!==report.head||browser.status!=='MEASURED'||browser.apiOutcomes?.some(item=>item.status===429||item.status===503)){
      metadata.status='DEFERRED_PROVIDER_BACKPRESSURE_OR_INCOMPLETE_BROWSER';
      throw Error('provider cooldown or incomplete browser evidence');
    }
  }
  const catalogue=await fetch(candidate.origin+'/api/ipad-edition/trending',{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!catalogue.ok)throw Error('catalogue unavailable');
  const data=await catalogue.json();
  if(data.source!=='tmdb'||data.stale!==false||!Array.isArray(data.movies))throw Error('fresh real catalogue required');
  if(metadataOnly){
      // Warm exactly the same public metadata endpoints and parameter order used
      // by detail pages. At most four TMDB titles plus one Bangumi subject cohort.
      const work=[];
      for(const [type,items] of [['movie',data.movies],['tv',data.series??[]]]){
        for(const item of items.slice(0,2)){
          if(/^[1-9]\d{0,11}$/.test(String(item?.id)))work.push({
            path:'/api/tmdb/details?'+new URLSearchParams({id:String(item.id),type}),
            id:Number(item.id),kind:type,
          });
        }
      }
      // The browser's home/calendar response supplies the actual anime ID; never
      // guess an identifier or make a broad upstream crawl.
      try{
        const calendar=await fetch(candidate.origin+'/api/bangumi/calendar',{redirect:'error',signal:AbortSignal.timeout(4000)});
        const body=calendar.ok?await calendar.json():null;
        const anime=body?.days?.flatMap(day=>Array.isArray(day.items)?day.items:[]).find(item=>/^[1-9]\d{0,11}$/.test(String(item?.id)));
        if(anime){
          const id=String(anime.id);
          for(const part of ['', 'characters','persons','relations','episodes']){
            if(work.length>=metadata.maxRequests)break;
            work.push({path:'/api/bangumi/subject?'+new URLSearchParams({id,...(part?{part}:{}),...(part==='episodes'?{offset:'0'}:{})}),id:Number(id),kind:part||'anime'});
          }
        }
      }catch{/* preserve bounded TMDB work if calendar unavailable */}
      for(const item of work.slice(0,metadata.maxRequests)){
        const started=performance.now();
        try{
          const response=await fetch(candidate.origin+item.path,{redirect:'error',signal:AbortSignal.timeout(4500)});
          const body=await response.json();
          const identityOk=(body.id??body.subjectId)===item.id;
          const complete=identityOk&&response.headers.get('x-libretv-metadata-partial')!=='true'&&response.headers.get('x-libretv-metadata-stale')!=='true';
          metadata.requests.push({kind:item.kind,status:response.status,identityOk,complete,ms:Math.round(performance.now()-started),cacheStatus:response.headers.get('cache-status'),retryAfter:response.headers.get('retry-after')});
          if(response.status===429||response.status===503)break;
        }catch{metadata.requests.push({kind:item.kind,complete:false,ms:Math.round(performance.now()-started),error:'metadata request failed'});}
      }
      metadata.planned=work.length;
      metadata.status=work.length===metadata.maxRequests&&metadata.requests.length===work.length&&metadata.requests.every(x=>x.status===200&&x.complete)?'WARM_REQUESTS_COMPLETE':'INCOMPLETE';
    
  }else{
  const picks=popularImagePlan(data);
  if(!picks.length)throw Error('no valid popular artwork');
  for(const asset of picks.slice(0,report.maxAssets)) {
    const url=candidate.origin+popularImageProxyUrl(asset.url);
    const initial=await getImage(url,budget);
    const recovery=!initial.ok&&['timeout','network error'].includes(initial.reason)&&budget.used<budget.limit ? await getImage(url,budget) : null;
    const ready=initial.ok?initial:recovery;
    const check=ready?.ok&&budget.used<budget.limit ? await getImage(url,budget) : null;
    report.assets.push({key:createHash('sha256').update(asset.url).digest('hex'),kind:asset.kind,rendition:new URL(asset.url).pathname.split('/')[3],initial,recovery,verification:check,byteIdentical:Boolean(ready?.ok&&check?.ok&&ready.digest===check.digest)});
    if(budget.used>=budget.limit)break;
  }
  // A successful image response is not proof of warming the edge cache.
  // Keep cache permission and observed cache status separate.
  report.plannedAssets=Math.min(picks.length,report.maxAssets);
  report.verifiedHits=report.assets.filter(a=>a.byteIdentical&&(a.verification?.cacheState==='hit'||a.verification?.durableState==='hit')).length;
  report.verifiedHitRate=report.plannedAssets?report.verifiedHits/report.plannedAssets:null;
  report.status=report.assets.length===report.plannedAssets&&report.assets.every(a=>a.byteIdentical&&(a.initial.ok?a.initial:a.recovery)?.cachePolicy==='public-tmdb-v1')?'WARM_REQUESTS_COMPLETE':'INCOMPLETE';
  }
} catch {report.error='deployment, catalogue or cache warm-up unavailable';}
finally {
  report.usedBytes=budget.used;
  await mkdir(out,{recursive:true});
  if(metadataOnly){
    await writeFile(out+'/metadata-prewarm.json',JSON.stringify({head:report.head,...metadata,...(report.error?{error:report.error}:{})},null,2));
    console.log('Metadata deployment prewarm:',JSON.stringify(metadata));
  }else{
    await writeFile(out+'/poster-prewarm.json',JSON.stringify(report,null,2));
    console.log('Poster deployment prewarm:',JSON.stringify(report));
  }
}
