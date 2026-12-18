/**
 * Node-only egress connection guard. DNS is checked at socket lookup time,
 * not only before fetch(). TLS SNI and Host remain the original URL hostname.
 * The shared Undici Agent never performs an unchecked re-resolution.
 * Cloudflare Workers use their own strictly-public platform fetch policy.
 */
import {lookup, type LookupAddress} from 'node:dns';
import {Agent, fetch as undiciFetch} from 'undici';
import {isPrivateIP} from './ssrf';

export function validateSocketAddresses(addresses:readonly LookupAddress[]):LookupAddress[] {
  if(!addresses.length||addresses.some(item=>
    (item.family!==4&&item.family!==6)||isPrivateIP(item.address)))
    throw new Error('Socket DNS resolved to non-public or invalid IP address');
  return [...addresses];
}

/** Use the same validated addresses as the socket lookup callback; no TOCTOU gap. */
export const guardedSocketLookup=((hostname:string,options:unknown,callback:(
  error:NodeJS.ErrnoException|null,address?:string|LookupAddress[],family?:number,
)=>void)=>{
  const opts=(options??{}) as {all?:boolean;family?:number;hints?:number};
  lookup(hostname,{all:true,verbatim:true,
    ...(opts.family?{family:opts.family}:{}),
    ...(opts.hints?{hints:opts.hints}:{})},
  (error,addresses)=>{
    if(error){callback(error);return;}
    try{
      const accepted=validateSocketAddresses(addresses);
      if(opts.all)callback(null,accepted);
      else callback(null,accepted[0].address,accepted[0].family);
    }catch{
      callback(new Error('Connection to private DNS destination rejected') as NodeJS.ErrnoException);
    }
  });
}) as typeof lookup;

// Connection pools may reuse a previously validated public socket. Every
// new socket goes through guardedSocketLookup, including retry connections.
const guardedAgent=new Agent({
  connections:4,
  connect:{lookup:guardedSocketLookup,timeout:5000},
});

export function fetchWithValidatedNodeSocket(
  url:string,init:Omit<RequestInit,'redirect'> & {redirect?:RequestRedirect},
):Promise<Response> {
  // 使用与 guardedAgent 同一份 undici 的 fetch：把仓库内置的 undici Agent 作为
  // dispatcher 传给运行时全局 fetch，在 Node 24+/26 上会因内置 undici 与包版本
  // 的 handler 接口不一致而立即抛 “invalid onError method”，导致所有受保护出网
  // 请求（含 TMDB 桥接）在 10ms 内失败。同一份 undici 的 fetch + Agent 始终匹配。
  return undiciFetch(url,{...init,dispatcher:guardedAgent} as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>;
}