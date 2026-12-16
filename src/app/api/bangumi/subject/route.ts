import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { fetchUpstream } from '@/lib/fetch-utils';
import { isPublicBrowseMode } from '@/lib/auth';
import { assertMetadataIdentity, loadDetail, MetadataHttpError } from '@/lib/ipad-edition/detail-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const guarded = guardRequest(request);
  if (guarded) return guarded;
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[1-9]\d{0,11}$/.test(id)) return NextResponse.json({ error: 'Bangumi subject ID 无效' }, { status:400, headers:{'Cache-Control':'no-store'} });
  try {
    const result=await loadDetail('bangumi:subject:v3:'+id,60*60_000,async()=>{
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
    return NextResponse.json({error:code===404?'Bangumi 中没有找到这部作品':'Bangumi 作品资料暂时不可用'},{status:code===404?404:code===429?429:502,headers:{'Cache-Control':'no-store','Netlify-CDN-Cache-Control':'no-store'}});
  }
}
