/** Strict projection of public Bangumi v0 subject-scoped relations. The
 * provider's character/person IDs are never used as TMDB IDs or media IDs. */
export type BangumiPart='characters'|'persons'|'relations'|'episodes';
export type NativeRow={id:number;name:string;role?:string;imageUrl?:string;sort?:number;airdate?:string;actors?:NativeRow[]};
export type NativePart={subjectId:number;part:BangumiPart;items:NativeRow[];total?:number;nextOffset?:number};
export const isBangumiPart=(value:string|null):value is BangumiPart=>value==='characters'||value==='persons'||value==='relations'||value==='episodes';
const record=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
const str=(value:unknown,max=240)=>typeof value==='string'?value.trim().slice(0,max):'';
const positive=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0;
function image(value:unknown):string|undefined{
  const images=record(value);
  for(const key of ['large','common','medium','grid','small']){
    try{
      const u=new URL(str(images[key],1000));
      if(u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&['lain.bgm.tv','lain.bangumi.tv','lain.chii.in'].includes(u.hostname))return u.href;
    }catch{}
  }
}
function row(value:unknown,part:BangumiPart,id:number):NativeRow|undefined{
  const x=record(value);
  if(!positive(x.id))return;
  if(part==='relations'&&(x.id===id||![2,6].includes(Number(x.type))))return;
  if(part==='episodes'&&(x.type!==0||(x.subject_id!==undefined&&x.subject_id!==id)))return;
  const name=str(x.name_cn)||str(x.name);
  if(!name&&part!=='episodes')return;
  const imageUrl=image(x.images);
  const result:NativeRow={id:x.id,name,...(imageUrl?{imageUrl}:{}),...(str(x.relation)?{role:str(x.relation)}:{})};
  if(part==='characters'&&Array.isArray(x.actors)){
    result.actors=x.actors.slice(0,8).flatMap(a=>{const v=row(a,'persons',id);return v?[v]:[];});
  }
  if(part==='episodes'){
    if(typeof x.sort==='number'&&Number.isFinite(x.sort)&&x.sort>=0)result.sort=x.sort;
    if(/^\d{4}-\d{2}-\d{2}$/.test(str(x.airdate)))result.airdate=str(x.airdate);
  }
  return result;
}
export function normalizeBangumiPart(input:unknown,part:BangumiPart,id:number,offset=0):NativePart{
  const envelope=record(input),raw=part==='episodes'?envelope.data:input;
  if(!Array.isArray(raw))throw Error('BANGUMI_INVALID_PAYLOAD');
  const seen=new Set<number>(),items:NativeRow[]=[];
  for(const item of raw.slice(0,100)){
    const projected=row(item,part,id);
    if(projected&&!seen.has(projected.id)){seen.add(projected.id);items.push(projected);}
  }
  return {subjectId:id,part,items,...(part==='episodes'&&raw.length===100&&(typeof envelope.total!=='number'||offset+100<envelope.total)?{nextOffset:offset+100}:{}),...(part==='episodes'&&typeof envelope.total==='number'&&Number.isSafeInteger(envelope.total)&&envelope.total>=0?{total:envelope.total}:{})};
}
export function nativeVoiceCast(characters:NativeRow[]):NativeRow[]{
  const result=new Map<number,NativeRow>();
  for(const character of characters){
    for(const actor of character.actors??[]){
      const previous=result.get(actor.id);
      if(previous){
        if(!previous.role?.split('、').includes(character.name))previous.role=[previous.role,character.name].filter(Boolean).join('、');
      }else result.set(actor.id,{id:actor.id,name:actor.name,imageUrl:actor.imageUrl,role:character.name});
    }
  }
  return [...result.values()].slice(0,18);
}
