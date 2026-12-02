/** Bounded, in-memory evidence cache: callers must use non-secret identity keys. */
export class CinemaRouteEvidenceCache<T> {
  private readonly data = new Map<string,{value:T;expires:number}>();
  constructor(private readonly ttlMs=300_000,private readonly capacity=96) {}
  get(key:string,now=Date.now()):T|undefined {
    const entry=this.data.get(key);
    if(!entry)return undefined;
    if(entry.expires<now){this.data.delete(key);return undefined;}
    this.data.delete(key);this.data.set(key,entry);return entry.value;
  }
  set(key:string,value:T,now=Date.now()):void {
    if(!key||!Number.isFinite(now))return;
    this.data.delete(key);this.data.set(key,{value,expires:now+this.ttlMs});
    while(this.data.size>this.capacity){
      const oldest=this.data.keys().next().value;
      if(oldest===undefined)break;
      this.data.delete(oldest);
    }
  }
  clear():void{this.data.clear();}
}
