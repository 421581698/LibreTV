import { guardRequest } from '@/lib/api-guard';
import { loadHomeTrendingResponse } from '@/lib/ipad-edition/home-trending-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;
  return loadHomeTrendingResponse(req);
}
