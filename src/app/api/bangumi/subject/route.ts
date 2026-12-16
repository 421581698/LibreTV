import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream } from '@/lib/fetch-utils';
import { isPublicBrowseMode } from '@/lib/auth';
import { assertMetadataIdentity, loadDetail, MetadataHttpError } from '@/lib/ipad-edition/detail-cache';
import { isBangumiPart, normalizeBangumiPart, type BangumiPart } from '@/lib/ipad-edition/bangumi-native';
import { retryDeadline } from '@/lib/tmdb-request-gate';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
let auxiliaryActive=0;
let auxiliaryUntil=0;
async function loadAuxiliary(id:string,part:BangumiPart){
  if(Date.now()<auxiliaryUntil)throw new MetadataHttpError(429,'BANGUMI_HTTP_429');
  if(auxiliaryActive>=4)throw new MetadataHttpError(503,'BANGUMI_BUSY');
  auxiliaryActive++;
  try{
    const path=part==='episodes'?'/v0/episodes?subject_id='+id+'&type=0&limit=100&offset=0':'/v0/subjects/'+id+'/'+(part==='relations'?'subjects':part);
    const response=await fetchUpstream('https://api.bgm.tv'+path,{timeoutMs:4000,retries:0,headers:{'User-Agent':'LibreTV (+https://github.com/LibreSpark/LibreTV)',Accept:'application/json'}});
    if(response.status===429)auxiliaryUntil=Math.max(auxiliaryUntil,retryDeadline(response.headers.get('retry-after')));
    if(!response.ok)throw new MetadataHttpError(response.status,'BANGUMI_HTTP_'+response.status);
    return {data:{...normalizeBangumiPart(await response.json(),part,Number(id))}};
  }finally{auxiliaryActive--;}
}

export async function GET(request: Request) {
  const guarded = guardRequest(request);
  if (guarded) return guarded;
  const params=new URL(request.url).searchParams;
  const id = params.get('id') || '';
  const part=params.get('part');
  if((part!==null&&!isBangumiPart(part))||params.getAll('part').length>1||params.getAll('id').length!==1)return NextResponse.json({error:'Bangumi 资料参数无效'},{status:400,headers:{'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}});
  if (!/^[1-9]\d{0,11}$/.test(id)) return NextResponse.json({ error: 'Bangumi subject ID 无效' }, { status:400, headers:{'Cache-Control':'no-store'} });
  try {
    const result=isBangumiPart(part)?await loadDetail('bangumi:subject-part:v1:'+id+':'+part,60*60_000,()=>loadAuxiliary(id,part)):await loadDetail('bangumi:subject:v3:'+id,60*60_000,async()=>{
      const response=await fetchUpstream('https://api.bgm.tv/v0/subjects/' + id, {
        timeoutMs:5000, retries:1,
        headers:{'User-Agent':'LibreTV (+https://github.com/LibreSpark/LibreTV)',Accept:'application/json'},
      });
      if(!response.ok) throw new MetadataHttpError(response.status,'BANGUMI_HTTP_'+response.status);
      const subject:unknown=await response.json();
      assertMetadataIdentity(subject,id,['name','name_cn']);
      return {data:subject};
    });
    const headers:Record<string,string> = !isPublicBrowseMode() || result.stale
      ? {'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}
      : {'Cache-Control':'public, max-age=900, s-maxage=3600, stale-while-revalidate=600','Netlify-CDN-Cache-Control':'public, durable, s-maxage=3600, stale-while-revalidate=600','Netlify-Vary':'query'};
    if(result.stale)headers['X-LibreTV-Metadata-Stale']='true';
    return NextResponse.json(result.data,{headers});
  } catch(error) {
    const code=error instanceof MetadataHttpError?error.status:502;
    const headers:Record<string,string>={'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'};
    if(code===429&&auxiliaryUntil>Date.now())headers['Retry-After']=String(Math.max(1,Math.ceil((auxiliaryUntil-Date.now())/1000)));
    return NextResponse.json({error:code===404?'Bangumi 中没有找到这部作品':'Bangumi 作品资料暂时不可用'},{status:code===404?404:code===429?429:502,headers});
  }
}
