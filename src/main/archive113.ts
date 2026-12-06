import {randomUUID} from 'node:crypto';
import {lstat,readdir,realpath,stat,unlink,writeFile} from 'node:fs/promises';
import {basename,join,isAbsolute} from 'node:path';
import {Media} from './media';
import {Store} from './store';
import {SecurityStore,EventMedia} from './security-store';
import {safeAsset} from './security';
import {managedClip} from './recorder';
import {readFire} from './settings112';
import {probeVideo} from './recording113';
import type {AssetMeta,RunMeta} from './recording113';
import {idPattern} from './model';
import {ArchiveCache} from './archive-cache114';

const runPattern=/^([a-f0-9-]{36})_\d{8}\.mp4$/i;
const eventPattern=/^([a-f0-9-]{36})\.mp4$/i;
type Row={id:string;cameraId:string;start:number;duration:number;bytes:number;name:string;kind:'event'|'always'|'manual'|'legacy';scope:string;eventKind?:string;telegram?:string};
type Checked=Awaited<ReturnType<typeof probeVideo>>;
export class Archive {
 private cache:ArchiveCache;
 private inspected=new Map<string,string>();
 private inspection=new Map<string,Checked>();
 private running=false;
 private closing=false;
 constructor(private store:Store,private security:SecurityStore,private media:Media,cacheDir:string){this.cache=new ArchiveCache(cacheDir,media);}
 list(from:number,to:number,camera:string,scope:string,kind:string,eventKind=''){
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<0||to<=from||to-from>172800000)throw Error('Chọn khoảng giờ trong một ngày.');
  const devices=new Map(this.store.cameras().map(c=>[c.id,c]));
  const regular=this.store.db.prepare('SELECT id,cameraId,name,start,duration,bytes FROM recordings WHERE start<? AND start+1000*duration>? AND (?=\'\' OR cameraId=?) ORDER BY start DESC LIMIT 2500')
   .all(to,from,camera,camera) as unknown as Omit<Row,'kind'|'scope'>[];
  const event=this.store.db.prepare(`SELECT m.id,m.cameraId,m.time AS start,m.bytes,e.name,e.data,e.kind AS eventKind,n.state AS note,
    (SELECT d.status FROM telegram_delivery d WHERE d.type='mp4' AND d.event IN
      (SELECT m.eventId UNION SELECT x.eventId FROM event_clip_links x WHERE x.assetId=m.id)
      ORDER BY (d.status='Đã gửi') DESC,d.finished DESC LIMIT 1) AS delivery,
    EXISTS(SELECT 1 FROM notification_queue q WHERE q.type='mp4' AND q.event IN
      (SELECT m.eventId UNION SELECT x.eventId FROM event_clip_links x WHERE x.assetId=m.id)) AS queued
    FROM event_media m LEFT JOIN events e ON e.id=m.eventId LEFT JOIN temp_media_notes n ON n.event=m.eventId AND n.type='mp4'
    WHERE m.type='mp4' AND m.time>=? AND m.time<? AND (?='' OR m.cameraId=?) ORDER BY m.time DESC LIMIT 2500`)
   .all(Math.max(0,from-180000),to,camera,camera) as unknown as (Omit<Row,'kind'|'scope'|'duration'>&{data:string|null;note:string|null;delivery:string|null;queued:number})[];
  const rows:Row[]=[];
  for(const item of regular){
   const c=devices.get(item.cameraId),source=c?.source==='nvr'?'nvr':c?'lan':'unknown';
   const mode=readFire<RunMeta|null>(this.store.db,'run:'+item.id.slice(0,36),null)?.kind||'legacy';
   rows.push({...item,scope:source,kind:mode});
  }
  for(const {data,note,delivery,queued,...item} of event){
   const c=devices.get(item.cameraId),source=data?JSON.parse(data).source:undefined;
   const telegram=delivery==='Đã gửi'?'Đã gửi':queued?delivery?.startsWith('Chờ thử lại')?delivery:'Đang chờ gửi':delivery||
    (note?.startsWith('Clip đã lưu · ')?note.slice('Clip đã lưu · '.length):note)||'Chưa có lần gửi';
   rows.push({...item,name:item.name||c?.name||'Camera đã lưu trước đây',
    scope:c?c.source==='nvr'?'nvr':'lan':source||'unknown',kind:'event',telegram,duration:this.inspection.get(item.id)?.duration||0});
  }
  const photos=this.store.db.prepare("SELECT m.id,m.cameraId,m.time,e.data FROM event_media m LEFT JOIN events e ON e.id=m.eventId WHERE m.type='jpg' AND m.time>=? AND m.time<? AND (?='' OR m.cameraId=?) ORDER BY m.time LIMIT 1000").all(from,to,camera,camera);
  return {rows:rows.filter(row=>(!scope||scope===row.scope)&&(!kind||kind===row.kind)&&(!eventKind||eventKind===row.eventKind)&&
    (row.start>=from||row.start+1000*(row.duration||180)>from)).sort((a,b)=>b.start-a.start).slice(0,1200),
   photos:photos.filter(row=>{const c=devices.get(String(row.cameraId));return !scope||scope===(c?c.source==='nvr'?'nvr':'lan':row.data?JSON.parse(String(row.data)).source:'unknown');})
    .map(({id,time})=>({id,time}))};
 }
 async original(id:string){
  const asset=this.security.media(id);
  if(asset?.type==='mp4'){
   await safeAsset(asset);return {path:asset.path,start:asset.time};
  }
  const row=this.store.clip(id);
  if(!row)throw Error('Không tìm thấy video trong chỉ mục.');
  await managedClip(row);return {path:row.path,start:row.start};
 }
 private async inspect(id:string,path:string){
  const info=await stat(path);
  const identity=path+':'+info.size+':'+info.mtimeMs;
  let data=this.inspected.get(id)===identity?this.inspection.get(id):undefined;
  if(!data){
   data=await probeVideo(this.media,path);
   this.inspection.set(id,data);this.inspected.set(id,identity);
   if(this.inspection.size>1500){const oldest=this.inspection.keys().next().value!;this.inspection.delete(oldest);this.inspected.delete(oldest);}
  }
  return data;
 }
 async thumb(id:string){
  const source=await this.original(id).catch(()=>{throw Error('Video thiếu, đã di chuyển hoặc tệp bị thay đổi.');});
  const meta=await this.inspect(id,source.path);
  const key=await this.cache.prepare(source.path,'jpg');
  return {url:'app://fire/archive-cache/'+key,duration:meta.duration,codec:meta.codec,audio:meta.audio,
   status:meta.codec==='h264'?'Có thể phát':'Codec cần trình giải mã tương thích'};
 }
 async open(id:string,force=false,nativeHevc=false,progressive=false){
  const source=await this.original(id).catch(()=>{throw Error('Video thiếu hoặc đã di chuyển. Kiểm tra ổ lưu và quét lại chỉ mục.');});
  const meta=await this.inspect(id,source.path);
  const native=meta.codec==='h264'||nativeHevc&&meta.codec==='hevc';
  const fallback=force||!native||!['','aac','mp3','opus'].includes(meta.audio);
  if(!fallback)return {url:this.security.media(id)?'app://fire/events/media/'+id:'app://fire/clips/'+id,duration:meta.duration,compatible:false};
  if(progressive&&meta.duration>18){
   const {key,pending}=await this.cache.preview(source.path);
   return {url:'app://fire/'+(pending?'archive-progress/':'archive-cache/')+key,duration:meta.duration,compatible:true,...(pending?{pending:key}:{})};
  }
  const key=await this.cache.prepare(source.path,'mp4');
  return {url:'app://fire/archive-cache/'+key,duration:meta.duration,compatible:true};
 }
 async item(id:string){
  const asset=this.security.media(id);
  if(asset){
   await safeAsset(asset);
   const camera=this.store.camera(asset.cameraId),event=asset.eventId?this.security.alert(asset.eventId):undefined;
   return {id,name:camera?.name||event?.name||'Camera đã lưu',start:asset.time,type:asset.type};
  }
  const clip=this.store.clip(id);
  if(!clip)throw Error('Không tìm thấy tệp trong thư viện.');
  await managedClip(clip);return {id,name:clip.name,start:clip.start,type:'mp4'};
 }
 file(key:string){return this.cache.file(key);}
 stream(key:string,signal:AbortSignal){return /^[a-f0-9]{40}\.mp4$/.test(key)?this.cache.stream(key,signal):undefined;}
 async status(id:string,key:string){
  const source=await this.original(id);
  if(await this.cache.key(source.path,'mp4')!==key)throw Error('Thông tin tệp đã thay đổi. Hãy mở lại video.');
  return this.cache.status(key);
 }
 async writable(parent:string){
  if(!isAbsolute(parent))throw Error('Chọn thư mục ghi hình trước.');
  const root=await realpath(parent);
  const file=join(root,'.FIRE-check-'+randomUUID());
  await writeFile(file,'FIRE',{flag:'wx'});await unlink(file);
  return true;
 }
 async recover(parent:string,apply:boolean,dataRoot:string){
  if(this.running)throw Error('Đang kiểm tra ổ lưu.');
  this.running=true;
  try{
   const runs=new Map(this.store.runs().map(row=>[row.run,row as RunMeta])), assets=new Map<string,AssetMeta>();
   for(const row of this.store.db.prepare("SELECT key,data FROM fire_settings WHERE key LIKE 'run:%' OR key LIKE 'asset:%'").all()){
    const name=String(row.key),value=JSON.parse(String(row.data));
    if(name.startsWith('run:'))runs.set(name.slice(4),value);
    else assets.set(name.slice(6),value);
   }
   const roots=new Set<string>();
   for(const base of [parent,dataRoot].filter(p=>isAbsolute(p))){
    const real=await realpath(base).catch(()=>null);
    if(real)for(const leaf of ['IMOU-FIRE-Recordings','IMOU-FIRE-Events'])roots.add(join(real,leaf));
   }
   const counts={known:0,valid:0,invalid:0,orphan:0,ready:0,recovered:0,incomplete:0,missing:0};
   const pending=new Set(this.store.runs().map(r=>r.run)),filesSeen=new Set<string>();
   for(const root of roots){
    if(this.closing)break;
    if((await realpath(root).catch(()=>'' )).toLowerCase()!==root.toLowerCase())continue;
    for(const entry of await readdir(root,{withFileTypes:true})){
     if(this.closing)break;
     if(!entry.isFile()||entry.isSymbolicLink())continue;
     if(entry.name.endsWith('.partial')){counts.incomplete++;continue;}
     const clip=basename(root)==='IMOU-FIRE-Recordings',match=(clip?runPattern:eventPattern).exec(entry.name);
     if(!match)continue;
     const path=join(root,entry.name),id=basename(entry.name,'.mp4');
     filesSeen.add(path.toLowerCase());
     const old=clip?this.store.clip(id):this.security.media(id);
     if(old){
      counts.known++;
      try{if(clip)await managedClip(old as NonNullable<ReturnType<Store['clip']>>);else await safeAsset(old as EventMedia);
       const meta=await probeVideo(this.media,path,true);this.inspection.set(id,meta);counts.valid++;
      }catch{counts.invalid++;}
      continue;
     }
     const owner=clip?runs.get(match[1]):assets.get(id);
     if(clip&&pending.has(match[1])){counts.incomplete++;continue;}
     if(!owner||owner.root.toLowerCase()!==root.toLowerCase()||!idPattern.test(owner.cameraId)){counts.orphan++;continue;}
     const event=clip?undefined:this.security.alert((owner as AssetMeta).eventId);
     if(!clip&&event?.cameraId!==owner.cameraId){counts.orphan++;continue;}
     try{
      if((await realpath(path)).toLowerCase()!==path.toLowerCase())throw Error('Tệp đã chuyển hướng.');
      const meta=await probeVideo(this.media,path,true),info=await lstat(path);
      counts.ready++;
      if(apply){
       if(clip)this.store.addClip({id,cameraId:owner.cameraId,name:(owner as RunMeta).name,root,path,start:Math.round(info.birthtimeMs),duration:meta.duration,bytes:info.size});
       else this.security.addMedia({id,cameraId:owner.cameraId,eventId:event!.id,type:'mp4',root,path,bytes:info.size,time:(owner as AssetMeta).time});
       counts.recovered++;
      }
     }catch{counts.invalid++;}
    }
   }
   const indexed=this.store.db.prepare("SELECT path,root FROM recordings UNION ALL SELECT path,root FROM event_media WHERE type='mp4'").all();
   const searchable=new Set([...roots].map(root=>root.toLowerCase()));
   counts.missing=indexed.filter(row=>searchable.has(String(row.root).toLowerCase())&&!filesSeen.has(String(row.path).toLowerCase())).length;
   return counts;
  }finally{this.running=false;}
 }
 async close(){
  this.closing=true;
  await this.cache.close();
 }
}
