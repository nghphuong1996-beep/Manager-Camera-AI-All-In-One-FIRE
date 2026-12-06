import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {Camera,Quality} from './model';
import {validQuality} from './model';
import type {Media,ProbeProfile} from './media';
import type {Store} from './store';

export type ResolutionProfile=ProbeProfile&{mp:number;label:string;verifiedAt:number;origin:'frame'|'probe'};
type Playing={id:Quality;width:number;height:number;at:number};
type ScanState={state:string;reason:string;at:number};
const freshFor=12*3600000;
const validDimension=(n:number)=>Number.isInteger(n)&&n>=16&&n<=16384;
export const megapixels=(width:number,height:number)=>width*height/1_000_000;
const displayMp=(value:number)=>value.toFixed(2).replace(/\.?0+$/,'');
export const resolutionIdentity=(c:Camera)=>createHash('sha256').update(JSON.stringify([c.id,c.deviceId,c.revision,c.channel,c.sourceId,c.protocol,c.ip,c.rtspPort,c.onvifPort,c.onvifPath,c.username,c.mainPath,c.subPath,c.brand,c.model,c.sdUnavailable])).digest('hex');
function label(profile:ProbeProfile){
 const role=profile.id==='hd'?'HD':profile.id==='sd'?'SD':profile.id==='third'?'Luồng 3':profile.role==='third'?'ONVIF · Luồng 3':'ONVIF';
 return role+' · '+profile.width+' × '+profile.height+' · '+displayMp(megapixels(profile.width,profile.height))+' MP';
}
export function installResolution(db:DatabaseSync){
 db.exec("CREATE TABLE IF NOT EXISTS resolution_profiles(camera_id TEXT NOT NULL REFERENCES logical_channels(id) ON DELETE CASCADE,profile TEXT NOT NULL,fingerprint TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(camera_id,profile)); CREATE TABLE IF NOT EXISTS resolution_catalogs(camera_id TEXT PRIMARY KEY REFERENCES logical_channels(id) ON DELETE CASCADE,fingerprint TEXT NOT NULL,data TEXT NOT NULL);");
}
export class ResolutionManager {
 private waiting=new Map<string,boolean>();
 private inflight=new Map<string,AbortController>();
 private scans=new Map<string,ScanState>();
 private playing=new Map<string,Playing>();
 private visited=new Map<string,string>();
 private janitor?:NodeJS.Timeout;
 private done=0;
 private total=0;
 private closed=false;
 private jobs=new Set<Promise<void>>();
 constructor(private store:Store,private media:Pick<Media,'surveyProfiles'|'authBlocked'>){
  installResolution(store.db);
 }
 private profiles(c:Camera){
  return (this.store.db.prepare('SELECT data FROM resolution_profiles WHERE camera_id=? AND fingerprint=?').all(c.id,resolutionIdentity(c))
   .map(row=>JSON.parse(String(row.data)) as ResolutionProfile)).sort((a,b)=>b.mp-a.mp||a.id.localeCompare(b.id));
 }
 private save(c:Camera,value:ProbeProfile,origin:ResolutionProfile['origin']){
  const prior=this.profiles(c).find(p=>p.id===value.id);
  const same=prior?.width===value.width&&prior.height===value.height;
  if(origin==='frame'&&same&&prior&&(prior.origin==='probe'||Date.now()-prior.verifiedAt<60000))return;
  const profile:ResolutionProfile={...value,mp:megapixels(value.width,value.height),label:label(value),verifiedAt:Date.now(),origin};
  if(same&&prior&&origin==='frame')Object.assign(profile,{fps:prior.fps,bitrate:prior.bitrate,codec:prior.codec,variant:prior.variant});
  this.store.db.prepare('INSERT OR REPLACE INTO resolution_profiles VALUES(?,?,?,?)').run(c.id,value.id,resolutionIdentity(c),JSON.stringify(profile));
 }
 observe(id:string,q:Quality,width:number,height:number,variant=0){
  const c=this.store.camera(id);
  if(!c||!validQuality(q)||q==='auto'||!validDimension(width)||!validDimension(height))return;
  this.playing.set(id,{id:q,width,height,at:Date.now()});
  const role=q==='hd'?'main':q==='sd'?'sub':q==='third'?'third':'alternate';
  this.save(c,{id:q,role,width,height,variant:Number.isInteger(variant)&&variant>=0&&variant<=2?variant:0,source:c.sourceId||''},'frame');
 }
 inactive(id:string){this.playing.delete(id);}
 variant(id:string,q:Quality,initial:number){
  if(initial!==0)return initial;
  const c=this.store.camera(id);return c?this.profiles(c).find(p=>p.id===q)?.variant||0:0;
 }
 state(id=''){
  const cameras=id?[this.store.camera(id)].filter((c):c is Camera=>!!c):this.store.cameras();
  return {total:this.total,done:this.done,queued:this.waiting.size,active:this.inflight.size,cameras:Object.fromEntries(cameras.map(c=>{
   const list=this.profiles(c),play=this.playing.get(c.id);
   const catalog=this.store.db.prepare('SELECT data FROM resolution_catalogs WHERE camera_id=? AND fingerprint=?').get(c.id,resolutionIdentity(c));
   const hardware=catalog?JSON.parse(String(catalog.data)) as {width:number;height:number}[]:[];
   return [c.id,{id:c.id,deviceId:c.deviceId,channel:c.channel,source:c.sourceId||'',model:c.model,selected:c.quality||'auto',
    playing:play?{...play,mp:megapixels(play.width,play.height)}:null,max:list[0]||null,profiles:list,hardware,
    scan:this.scans.get(c.id)||{state:list.length?'Đã đọc từ hồ sơ':'Chờ nhận diện',reason:'',at:0}}];
  }))};
 }
 start(){
  if(this.janitor)return;
  this.janitor=setInterval(()=>this.checkNew(),5000);
  this.janitor.unref();this.checkNew();
 }
 checkNew(){
  if(this.closed)return;
  const present=new Set<string>();
  for(const c of this.store.cameras()){
   present.add(c.id);const stamp=resolutionIdentity(c);
   if(this.visited.get(c.id)===stamp)continue;
   this.visited.set(c.id,stamp);
   const cached=this.profiles(c).filter(p=>p.origin==='probe'&&Date.now()-p.verifiedAt<freshFor);
   if(cached.some(p=>p.id==='hd')&&(c.sdUnavailable||cached.some(p=>p.id==='sd')))continue;
   this.waiting.set(c.id,false);this.total++;
  }
  for(const id of this.visited.keys())if(!present.has(id)){this.visited.delete(id);this.waiting.delete(id);this.playing.delete(id);this.inflight.get(id)?.abort();}
  this.pump();
 }
 queue(ids:string[],force=true){
  if(!Array.isArray(ids)||!ids.length||ids.length>512||ids.some(id=>typeof id!=='string'||!this.store.camera(id)))throw Error('Chọn camera hợp lệ để nhận diện.');
  if(!this.waiting.size&&!this.inflight.size){this.total=0;this.done=0;}
  for(const id of new Set(ids)){
   if(this.waiting.has(id)||this.inflight.has(id))continue;
   this.waiting.set(id,force);this.total++;
  }
  this.pump();return this.state();
 }
 private pump(){
  if(this.closed)return;
  while(this.inflight.size<2&&this.waiting.size){
   const item=this.waiting.entries().next().value!;
   const [id,force]=item;this.waiting.delete(id);
   const abort=new AbortController();this.inflight.set(id,abort);
   const job=this.run(id,force,abort).finally(()=>{
    this.inflight.delete(id);this.jobs.delete(job);this.done++;this.pump();
   });
   this.jobs.add(job);
  }
 }
 private async run(id:string,force:boolean,abort:AbortController){
  const initial=this.store.camera(id),current=()=>{const c=this.store.camera(id);return initial&&c&&resolutionIdentity(initial)===resolutionIdentity(c)?c:undefined;};
  if(!initial)return;
  this.scans.set(id,{state:'Đang xác minh',reason:'',at:Date.now()});
  try{
   const camera=this.store.device(id);
   if(!camera.password&&camera.hasPassword)throw Error('Windows chưa đọc được thông tin xác thực của camera.');
   if(!camera.password&&camera.brand==='ezviz')throw Error('Camera đang chờ Verification Code.');
   if(this.media.authBlocked(camera))throw Error('Xác thực bị từ chối. Kiểm tra thông tin đăng nhập trước khi nhận diện lại.');
   const result=await this.media.surveyProfiles(camera,force,abort.signal);
   const verified=current();
   if(!verified||abort.signal.aborted)return;
   for(const p of result.profiles)if(!abort.signal.aborted)this.save(verified,p,'probe');
   if(result.options.length)this.store.db.prepare('INSERT OR REPLACE INTO resolution_catalogs VALUES(?,?,?)').run(id,resolutionIdentity(verified),JSON.stringify(result.options));
   this.scans.set(id,{state:result.profiles.length?'Đã xác minh video':'Chưa xác minh',reason:result.error,at:Date.now()});
  }catch(error){
   if(abort.signal.aborted)return;
   const message=error instanceof Error?error.message:'';
   this.scans.set(id,{state:'Chưa xác minh',reason:message&&!/https?:|rtsp:|[A-Z]:\\/i.test(message)?message:'Không đọc được nguồn video được cấp quyền.',at:Date.now()});
  }
 }
 apply(ids:string[],value:string){
  if(!Array.isArray(ids)||!ids.length||ids.length>512||ids.some(id=>!this.store.camera(id)))throw Error('Chọn camera hợp lệ để đổi chất lượng.');
  const exact=/^pixels:(\d{2,5})x(\d{2,5})$/.exec(value);
  if(!validQuality(value)&&!exact)throw Error('Chọn độ phân giải đã xác minh.');
  const changed:string[]=[],skipped:string[]=[];
  this.store.db.exec('BEGIN IMMEDIATE');
  try{
   for(const id of new Set(ids)){
    const c=this.store.camera(id)!;
    const choice=value==='auto'?'auto':this.profiles(c).find(p=>exact?p.width===Number(exact[1])&&p.height===Number(exact[2]):p.id===value)?.id;
    if(!choice){skipped.push(id);continue;}
    this.store.setQuality(id,choice);changed.push(id);
   }
   this.store.db.exec('COMMIT');
  }catch(error){this.store.db.exec('ROLLBACK');throw error;}
  return {changed,skipped};
 }
 async close(){
  this.closed=true;clearInterval(this.janitor);this.waiting.clear();
  for(const check of this.inflight.values())check.abort();
  await Promise.allSettled([...this.jobs]);
 }
}
