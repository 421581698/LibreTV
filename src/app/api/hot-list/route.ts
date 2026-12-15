import { NextResponse } from 'next/server';
import { guardRequest } from '@/lib/api-guard';
import { isPublicBrowseMode } from '@/lib/auth';
import { publicCatalogCacheControl } from '@/lib/fetch-utils';
import { fetchHotList, isHotListId } from '@/lib/douban-weekly';

export const runtime = 'nodejs';

/** 影视热榜（经 60s API 免 key）：当前仅保留百度热播剧榜，豆瓣榜单已停用。 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const id = new URL(req.url).searchParams.get('id') || '';
  if (!isHotListId(id)) {
    return NextResponse.json({ error: `未知榜单: ${id.slice(0, 30)}` }, { status: 400 });
  }

  try {
    const items = await fetchHotList(id);
    const res = NextResponse.json({ items });
    const cacheControl = publicCatalogCacheControl(isPublicBrowseMode());
    if (cacheControl) {
      res.headers.set('Cache-Control', cacheControl);
      // Netlify's Next runtime keys cache by explicit vary list; force query key.
      res.headers.set('Netlify-Vary', 'query');
    }
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '榜单获取失败' },
      { status: 502 }
    );
  }
}
