#!/usr/bin/env node
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { officialImage,getImage } from './poster-distribution-preview.mjs';

// Deployment warm-up, not a benchmark. Reuse the exact measured candidate
// after cold/warm measurement so this task does not contaminate its samples.
// One finite run per existing branch CI; no cron, paid storage or broad crawl.
const out='artifacts/china-preview-performance';
const report={status:'INCOMPLETE',scope:'one-time exact-deployment cache warm-up; no regional or long-term hit-rate claim',head:process.env.GITHUB_SHA,assets:[],maxAssets:10,maxBytes:8*1024*1024};
const budget={used:0,limit:report.maxBytes,imageLimit:2*1024*1024};
try {
  if(process.env.GITHUB_REPOSITORY!=='421581698/LibreTV'||
     process.env.GITHUB_REF_NAME!=='feature/libretv-ipad-edition-product'||
     !/^[a-f0-9]{40}$/.test(report.head??''))throw Error('branch guard');
  const evidence=JSON.parse(await readFile(out+'/report.json','utf8'));
  const candidate=evidence.versions?.candidate;
  if(evidence.status!=='MEASURED'||candidate?.sha!==report.head||
     !/^https:\/\/[a-f0-9]{24}--libretv-ujes\.netlify\.app$/.test(candidate?.origin??''))throw Error('exact deploy unavailable');
  const catalogue=await fetch(candidate.origin+'/api/ipad-edition/trending',{redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!catalogue.ok)throw Error('catalogue unavailable');
  const data=await catalogue.json();
  if(data.source!=='tmdb'||data.stale!==false||!Array.isArray(data.movies))throw Error('fresh real catalogue required');
  const picks=[];
  const seen=new Set();
  const add=(kind,value)=>{
    const url=officialImage(value);
    if(!url||seen.has(url))return;
    seen.add(url);picks.push({kind,url});
  };
  const hero=data.movies[0];
  if(hero)add('backdrop',hero.backdrop);
  for(const movie of data.movies.slice(0,4))add('movie-poster',movie.cover);
  for(const series of (Array.isArray(data.series)?data.series:[]).slice(0,3))add('series-poster',series.cover);
  for(const movie of data.movies.slice(4,6))add('next-movie-poster',movie.cover);
  if(!picks.length)throw Error('no valid popular artwork');
  for(const asset of picks.slice(0,report.maxAssets)) {
    const url=candidate.origin+'/api/media-proxy?url='+encodeURIComponent(asset.url);
    const initial=await getImage(url,budget);
    const recovery=!initial.ok&&['timeout','network error'].includes(initial.reason)&&budget.used<budget.limit ? await getImage(url,budget) : null;
    const ready=initial.ok?initial:recovery;
    const check=ready?.ok&&budget.used<budget.limit ? await getImage(url,budget) : null;
    report.assets.push({kind:asset.kind,rendition:new URL(asset.url).pathname.split('/')[3],initial,recovery,verification:check,byteIdentical:Boolean(ready?.ok&&check?.ok&&ready.digest===check.digest)});
    if(budget.used>=budget.limit)break;
  }
  // A successful image response is not proof of warming the edge cache.
  // Keep cache permission and observed cache status separate.
  report.plannedAssets=Math.min(picks.length,report.maxAssets);
  report.verifiedHits=report.assets.filter(a=>a.byteIdentical&&(a.verification?.cacheState==='hit'||a.verification?.durableState==='hit')).length;
  report.verifiedHitRate=report.plannedAssets?report.verifiedHits/report.plannedAssets:null;
  report.status=report.assets.length===report.plannedAssets&&report.assets.every(a=>a.byteIdentical&&(a.initial.ok?a.initial:a.recovery)?.cachePolicy==='public-tmdb-v1')?'WARM_REQUESTS_COMPLETE':'INCOMPLETE';
} catch {report.error='deployment, catalogue or cache warm-up unavailable';}
finally {
  report.usedBytes=budget.used;
  await mkdir(out,{recursive:true});
  await writeFile(out+'/poster-prewarm.json',JSON.stringify(report,null,2));
  console.log('Poster deployment prewarm:',JSON.stringify(report));
}
