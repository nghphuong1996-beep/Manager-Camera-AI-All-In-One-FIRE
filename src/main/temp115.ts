import {randomUUID} from 'node:crypto';
import {lstat,mkdir,readdir,realpath,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import type {EventMedia} from './security-store';
import {readFire,writeFire} from './settings112';

const MiB=1024**2;
const owned=/^[a-f0-9-]{36}\.(?:jpg|mp4|partial|finalizing\.mp4)$/i;
export const tempDefaults={ramMb:256,diskMb:1024,retainHours:24,preSeconds:10};
type Limits=typeof tempDefaults;
type Entry=EventMedia&{expires:number};
type MediaNote={event:string;camera:string;type:string;state:string;at:number;bytes:number};
export class TempMedia {
 private reservations=0;
 private busy=false;
 private pins=new Map<string,number>();
 error='';
 constructor(private db:DatabaseSync,readonly root:string){
  db.exec("CREATE TABLE IF NOT EXISTS temp_event_media(id TEXT PRIMARY KEY,eventId TEXT NOT NULL,cameraId TEXT NOT NULL,type TEXT NOT NULL,path TEXT NOT NULL,root TEXT NOT NULL,bytes INTEGER NOT NULL,time INTEGER NOT NULL,expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS temp_media_notes(event TEXT NOT NULL,camera TEXT NOT NULL,type TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(event,type));");
 }
 prefs(){return {...tempDefaults,...readFire<Partial<Limits>>(this.db,'temp115',{})};}
 set(value:Limits){
  for(const [key,min,max] of [['ramMb',32,512],['diskMb',80,4096],['retainHours',1,72],['preSeconds',1,30]] as const){
   if(!Number.isInteger(value[key])||value[key]<min||value[key]>max)throw Error('Giới hạn cache nằm ngoài phạm vi cho phép.');
  }
  const prefs={ramMb:value.ramMb,diskMb:value.diskMb,retainHours:value.retainHours,preSeconds:value.preSeconds};
  writeFire(this.db,'temp115',prefs);return prefs;
 }
 entries(){return this.db.prepare('SELECT * FROM temp_event_media').all() as Entry[];}
 stats(){
  const items=this.entries();
  return {prefs:this.prefs(),files:items.length,bytes:items.reduce((n,e)=>n+e.bytes,0),reserved:this.reservations,active:this.pins.size,error:this.error};
 }
 async rootPath(){
  await mkdir(this.root,{recursive:true});
  if((await realpath(this.root)).toLowerCase()!==this.root.toLowerCase())throw Error('Đường dẫn cache đã bị chuyển hướng.');
  return this.root;
 }
 async reserve(bytes:number){
  await this.clean();
  if(this.stats().bytes+this.reservations+bytes>this.prefs().diskMb*MiB){
   this.error='Cache Telegram đã đầy. Chưa thể tạo tệp video mới.';throw Error(this.error);
  }
  this.reservations+=bytes;
  let active=true;
  return ()=>{if(active){this.reservations-=bytes;active=false;}};
 }
 register(asset:EventMedia){
  if(asset.root!==this.root||asset.path!==join(this.root,asset.id+'.'+asset.type))throw Error('Đường dẫn cache không hợp lệ.');
  this.db.prepare('INSERT INTO temp_event_media VALUES(?,?,?,?,?,?,?,?,?)').run(asset.id,asset.eventId,asset.cameraId,asset.type,asset.path,asset.root,asset.bytes,asset.time,Date.now()+this.prefs().retainHours*3600000);
 }
 eventVideo(event:string,camera:string){
  return this.db.prepare("SELECT * FROM temp_event_media WHERE eventId=? AND cameraId=? AND type='mp4' AND expires>? ORDER BY time DESC LIMIT 1")
   .get(event,camera,Date.now()) as Entry|undefined;
 }
 get(id:string){return this.db.prepare('SELECT * FROM temp_event_media WHERE id=?').get(id) as Entry|undefined;}
 latest(camera:string,type:string){
  return this.db.prepare('SELECT * FROM temp_event_media WHERE cameraId=? AND type=? AND expires>? ORDER BY time DESC LIMIT 1').get(camera,type,Date.now()) as Entry|undefined;
 }
 inUse(id:string){return this.pins.has(id);}
 pin(id:string){
  this.pins.set(id,(this.pins.get(id)||0)+1);
  return ()=>{const count=this.pins.get(id)||0;if(count<=1)this.pins.delete(id);else this.pins.set(id,count-1);};
 }
 note(event:string,camera:string,type:string,state:string,bytes=0){
  if(!event)return;
  this.db.prepare('INSERT INTO temp_media_notes VALUES(?,?,?,?,?,?) ON CONFLICT(event,type) DO UPDATE SET state=excluded.state,at=excluded.at,bytes=MAX(bytes,excluded.bytes)').run(event,camera,type,state,Date.now(),bytes);
 }
 known(event:string,type:string){return this.db.prepare('SELECT bytes,state FROM temp_media_notes WHERE event=? AND type=?').get(event,type);}
 notes(){
  return this.db.prepare('SELECT * FROM temp_media_notes ORDER BY at DESC LIMIT 100').all() as MediaNote[];
 }
 async unlink(name:string){
  if(!owned.test(name))return;
  const root=await this.rootPath(),file=join(root,name);
  try{
   const stat=await lstat(file);
   if(stat.isFile()&&!stat.isSymbolicLink()&&(await realpath(file)).toLowerCase()===file.toLowerCase())await unlink(file);
   else throw Error('Tệp cache đã bị chuyển hướng.');
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 async discard(asset:EventMedia){
  if(this.pins.has(asset.id)||this.db.prepare('SELECT 1 FROM notification_queue WHERE media=?').get(asset.id))return;
  const managed=this.get(asset.id);
  if(!managed)return;
  await this.unlink(asset.id+'.'+asset.type);
  this.db.prepare('DELETE FROM temp_event_media WHERE id=?').run(asset.id);
 }
 async clean(force=false,orphans=false){
  if(this.busy)return 0;
  this.busy=true;
  let freed=0;
  try{
   const now=Date.now();
   for(const entry of this.entries()){
    if(this.pins.has(entry.id))continue;
    const queued=this.db.prepare('SELECT 1 FROM notification_queue WHERE media=?').get(entry.id);
    const sent=this.db.prepare("SELECT 1 FROM telegram_delivery WHERE event=? AND type=? AND status='Đã gửi'").get(entry.eventId,entry.type);
    const expired=entry.expires<=now;
    if(!expired&&(queued||!sent&&!force))continue;
    // Keep queued assets pinned by the persisted queue. Only expire idle jobs.
    if(expired&&queued)this.db.prepare('DELETE FROM notification_queue WHERE media=?').run(entry.id);
    // Prevent a new uploader from picking this record during an async unlink.
    const unpin=this.pin(entry.id);
    try{
     await this.unlink(entry.id+'.'+entry.type);
     this.db.prepare('DELETE FROM temp_event_media WHERE id=?').run(entry.id);
     this.note(entry.eventId,entry.cameraId,entry.type,sent?'Đã gửi · đã giải phóng cache':expired?'Cache hết hạn':'Đã dọn cache',entry.bytes);
     freed+=entry.bytes;
    }catch{this.error='Chưa dọn được một tệp cache.';}finally{unpin();}
   }
   if(orphans){
    const root=await this.rootPath(),used=new Set(this.entries().map(e=>e.id+'.'+e.type));
    for(const name of await readdir(root))if(owned.test(name)&&!used.has(name))await this.unlink(name).catch(()=>{});
   }
   this.db.exec('DELETE FROM temp_media_notes WHERE rowid IN (SELECT rowid FROM temp_media_notes ORDER BY at DESC LIMIT -1 OFFSET 1500)');
   return freed;
  }finally{this.busy=false;}
 }
}
export function tempName(){return randomUUID();}
