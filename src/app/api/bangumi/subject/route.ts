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
const MAX_ACTIVE=5;
let auxiliaryUntil=0;
async function gatedBangumi(path:string){
  if(Date.now()<auxiliaryUntil)throw new MetadataHttpError(429,'BANGUMI_HTTP_429');
  if(auxiliaryActive>=(path.includes('?subject_id=')||/\/v0\/subjects\/\d+\//.test(path)?MAX_ACTIVE-1:MAX_ACTIVE))throw new MetadataHttpError(503,'BANGUMI_BUSY');
  auxiliaryActive++;
  try{
    const response=await fetchUpstream('https://api.bgm.tv'+path,{timeoutMs:4000,retries:0,headers:{'User-Agent':'LibreTV (+https://github.com/LibreSpark/LibreTV)',Accept:'application/json'}});
    if(response.status===429||(response.status===503&&response.headers.has('retry-after')))auxiliaryUntil=Math.max(auxiliaryUntil,retryDeadline(response.headers.get('retry-after')));
    if(!response.ok)throw new MetadataHttpError(response.status,'BANGUMI_HTTP_'+response.status);
    return await response.json() as unknown;
  }finally{auxiliaryActive--;}
}

async function loadAuxiliary(id:string,part:BangumiPart,offset:number){
  const path=part==='episodes'?'/v0/episodes?subject_id='+id+'&type=0&limit=100&offset='+offset:'/v0/subjects/'+id+'/'+(part==='relations'?'subjects':part);
  return {data:{...normalizeBangumiPart(await gatedBangumi(path),part,Number(id),offset)}};
}

export async function GET(request: Request) {
  const guarded = guardRequest(request);
  if (guarded) return guarded;
  const params=new URL(request.url).searchParams;
  const id = params.get('id') || '';
  const part=params.get('part');
  const rawOffset=params.get('offset');
  const offset=rawOffset===null?0:Number(rawOffset);
  if(rawOffset!==null&&(part!=='episodes'||params.getAll('offset').length!==1||!/^\d{1,9}$/.test(rawOffset)||offset%100!==0))return NextResponse.json({error:'剧集分页参数无效'},{status:400,headers:{'Cache-Control':'no-store'}});
  if((part!==null&&!isBangumiPart(part))||params.getAll('part').length>1||params.getAll('id').length!==1)return NextResponse.json({error:'Bangumi 资料参数无效'},{status:400,headers:{'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}});
  if (!/^[1-9]\d{0,11}$/.test(id)) return NextResponse.json({ error: 'Bangumi subject ID 无效' }, { status:400, headers:{'Cache-Control':'no-store'} });
  try {
    const result=isBangumiPart(part)?await loadDetail('bangumi:subject-part:v2:'+id+':'+part+':'+offset,60*60_000,()=>loadAuxiliary(id,part,offset)):await loadDetail('bangumi:subject:v3:'+id,60*60_000,async()=>{
      const subject=await gatedBangumi('/v0/subjects/'+id);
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
    if(code===503)headers['Retry-After']=String(Math.max(1,Math.ceil((auxiliaryUntil-Date.now())/1000)));
    return NextResponse.json({error:code===404?'Bangumi 中没有找到这部作品':'Bangumi 作品资料暂时不可用'},{status:code===404?404:code===429?429:code===503?503:502,headers});
  }
}
