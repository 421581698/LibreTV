/** Process-local TMDB backpressure. This is not a distributed rate-limit
 * quota or an alternative upstream. No timer retries or credential rotation. */
const FALLBACK_MS=60_000;
export function retryDeadline(value:string|null, now=Date.now()):number {
  if(value && /^\d+$/.test(value.trim())){
    const seconds=Number(value.trim());
    return Number.isFinite(seconds) ? Math.min(Number.MAX_SAFE_INTEGER,now+Math.max(1000,seconds*1000)) : Number.MAX_SAFE_INTEGER;
  }
  if(value){
    const date=Date.parse(value);
    if(Number.isFinite(date))return Math.max(now+1000,date);
  }
  return now+FALLBACK_MS;
}

export class TmdbRequestGate {
  private until=0;
  private active=0;
  constructor(private readonly lane:'native'|'bridge',private readonly limit=4){}
  async request(fetchResponse:()=>Promise<Response>):Promise<Response>{
    if(Date.now()<this.until)return this.limited(429,this.until);
    // Reject excess concurrent starts without a queue or another upstream
    // attempt. Identical requests are coalesced by the existing callers.
    if(this.active>=this.limit)return this.limited(503,Date.now()+1000);
    this.active++;
    try{
      const response=await fetchResponse();
      if(response.status===429){
        this.until=Math.max(this.until,retryDeadline(response.headers.get('retry-after')));
        // A provider may omit Retry-After. Propagate the gate's real cooldown
        // on the first 429 as well as subsequent locally rejected requests.
        const headers=new Headers(response.headers);
        headers.set('Retry-After',String(Math.max(1,Math.ceil((this.until-Date.now())/1000))));
        return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
      }
      return response;
    }finally{this.active--;}
  }
  private limited(status:429|503,until:number):Response{
    return new Response(JSON.stringify({error:status===429?'TMDB 请求过于频繁，请稍后重试':'TMDB 暂时繁忙，请稍后重试'}),{
      status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',
        'Retry-After':String(Math.max(1,Math.ceil((until-Date.now())/1000))),
        'X-LibreTV-Metadata-Backpressure':this.lane}
    });
  }
}

export class TmdbResponseError extends Error{
  constructor(public readonly status:number,public readonly retryAfter:string|null,public readonly lane:'native'|'bridge',public readonly localBackpressure=false){
    super('TMDB_HTTP_'+status);
  }
}

export const nativeTmdbGate=new TmdbRequestGate('native');
export const bridgeTmdbGate=new TmdbRequestGate('bridge');
