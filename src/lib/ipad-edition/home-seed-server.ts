import { loadHomeTrendingResponse } from './home-trending-server';
import { validatedHomeSeed } from './home-seed';

export async function readPublicHomeSeed() {
  if(process.env.PUBLIC_BROWSE_MODE !== 'true')return undefined;
  // Use the same server loader, no browser credentials, no extra endpoint,
  // no untrusted host header. ISR may regenerate this public page on demand.
  const task=loadHomeTrendingResponse(new Request('https://libretv.invalid/api/ipad-edition/trending'))
    .then(async response=>response.ok?validatedHomeSeed(await response.json()):undefined)
    .catch(()=>undefined);
  let cancel:(()=>void)|undefined;
  try{
    return await Promise.race([task,new Promise<undefined>(resolve=>{
      const timer=setTimeout(()=>resolve(undefined),4000);
      cancel=()=>clearTimeout(timer);
    })]);
  }finally{cancel?.();}
}
