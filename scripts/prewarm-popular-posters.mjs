#!/usr/bin/env node
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { officialImage,getImage } from './poster-distribution-preview.mjs';

// Deployment warm-up, not a benchmark. Reuse the exact measured candidate
// after cold/warm measurement so this task does not contaminate its samples.
// One finite run per existing branch CI; no cron, paid storage or broad crawl.
const out='artifacts/china-preview-performance';
const report={status:'INCOMPLETE',scope:'one-time exact-deployment cache warm-up; no regional or long-term hit-rate claim',head:process.env.GITHUB_SHA,assets:[],maxAssets:4,maxBytes:8*1024*1024};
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
  for(const movie of data.movies.slice(0,3))add('poster',movie.cover);
  const hero=data.movies[0];
  if(hero)add('backdrop',hero.backdrop);
  if(!picks.length)throw Error('no valid popular artwork');
  for(const asset of picks.slice(0,report.maxAssets)) {
    const r=await getImage(candidate.origin+'/api/media-proxy?url='+encodeURIComponent(asset.url),budget);
    report.assets.push({kind:asset.kind,rendition:new URL(asset.url).pathname.split('/')[3],...r});
  }
  // A successful image response is not proof of warming the edge cache.
  // Keep cache permission and observed cache status separate.
  report.status=report.assets.every(a=>a.ok&&a.cachePolicy==='public-tmdb-v1')?'WARM_REQUESTS_COMPLETE':'INCOMPLETE';
} catch {report.error='deployment, catalogue or cache warm-up unavailable';}
finally {
  report.usedBytes=budget.used;
  await mkdir(out,{recursive:true});
  await writeFile(out+'/poster-prewarm.json',JSON.stringify(report,null,2));
  console.log('Poster deployment prewarm:',JSON.stringify(report));
}
