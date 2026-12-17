import { unstable_cache } from 'next/cache';
import { loadHomeTrendingResponse } from './home-trending-server';
import { validatedHomeSeed } from './home-seed';

// Next's Data Cache persists across requests/instances. The callback contains
// only anonymous, validated catalogue data; never a user request or cookies.
// Throw for failed/invalid reads so an empty response is never cached as data.
const cachedSeed=unstable_cache(async()=>{
  const response=await loadHomeTrendingResponse(new Request('https://libretv.invalid/api/ipad-edition/trending'));
  const seed=response.ok?validatedHomeSeed(await response.json()):undefined;
  if(!seed)throw Error('PUBLIC_CATALOGUE_SEED_UNAVAILABLE');
  return seed;
},['ipad-public-home-seed-v2'],{revalidate:900});

export async function readPublicHomeSeed() {
  if(process.env.PUBLIC_BROWSE_MODE !== 'true')return undefined;
  // Do not await a second network chain on the HTML path. ISR serves the
  // previous static result while regeneration is pending.
  const task=cachedSeed().then(seed=>validatedHomeSeed(seed)).catch(()=>undefined);
  let cancel:(()=>void)|undefined;
  try{
    return await Promise.race([task,new Promise<undefined>(resolve=>{
      const timer=setTimeout(()=>resolve(undefined),4000);
      cancel=()=>clearTimeout(timer);
    })]);
  }finally{cancel?.();}
}
