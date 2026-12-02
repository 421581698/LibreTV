/** Optional explicit bounded sample. Media API, manifest and decode are distinct. */
export interface CinemaMediaProbeResult {
  readonly status:'media-response'|'manifest-only'|'unsupported'|'failed'|'busy';
  readonly firstByteMs?:number;
  readonly sampledBytes?:number;
  readonly sampledKbps?:number;
}
export interface CinemaMediaProbeRequest {
  readonly url:string;
  readonly userInitiated:boolean;
  readonly playbackActive:boolean;
  readonly signal?:AbortSignal;
}
const MAX=64*1024;
let active=false;
/**
 * Fetch is never run automatically or while playing. CORS restrictions are
 * respected. A short sample cannot prove sustained speed, decoding, HDR or Dolby.
 */
export async function probeCinemaMedia(request:CinemaMediaProbeRequest):Promise<CinemaMediaProbeResult> {
  if(!request.userInitiated||request.playbackActive||active)return {status:'busy'};
  if(request.signal?.aborted)return {status:'failed'};
  let url:URL;
  try{url=new URL(request.url);}catch{return {status:'unsupported'};}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||
    /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|::1$)/i.test(url.hostname)||
    /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname))return {status:'unsupported'};
  active=true;
  const aborter=new AbortController();
  const timeout=setTimeout(()=>aborter.abort(),4000);
  const cancel=()=>aborter.abort();
  request.signal?.addEventListener('abort',cancel,{once:true});
  const started=performance.now();
  try{
    const response=await fetch(url.toString(),{method:'GET',mode:'cors',
      cache:'no-store',credentials:'omit',headers:{Range:'bytes=0-65535'},
      signal:aborter.signal});
    const firstByteMs=Math.max(0,performance.now()-started);
    if(!response.ok||!response.body)return {status:'failed'};
    const reader=response.body.getReader();
    let received=0;
    try{
      while(received<MAX){
        const chunk=await reader.read();
        if(chunk.done)break;
        received+=chunk.value.byteLength;
      }
    }finally{await reader.cancel().catch(()=>undefined);}
    const elapsed=Math.max(1,performance.now()-started);
    const manifest=/\.m3u8$/i.test(url.pathname)||
      /mpegurl/i.test(response.headers.get('Content-Type')||'');
    return {status:manifest?'manifest-only':'media-response',
      firstByteMs,sampledBytes:Math.min(received,MAX),
      sampledKbps:Math.round(Math.min(received,MAX)*8/elapsed)};
  }catch{return {status:'failed'};}
  finally{
    clearTimeout(timeout);
    request.signal?.removeEventListener('abort',cancel);
    aborter.abort();
    active=false;
  }
}

// The poster-detail multi-point probe shares the established media-probe facade.
export { probeCinemaMediaPoints, safeCinemaSampleUrl } from './media-probe-series';
export type { CinemaMultiPointResult } from './media-probe-series';
