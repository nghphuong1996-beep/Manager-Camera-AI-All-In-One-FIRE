import { spawn, ChildProcess } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { randomUUID } from 'node:crypto';
import { lstat,mkdir,readFile,realpath,rename,statfs,unlink,writeFile } from 'node:fs/promises';
import { basename,dirname,join } from 'node:path';
import { decode,encode } from 'jpeg-js';
import { Camera,Crop,idPattern } from './model';
import { Media,run } from './media';
import { Store } from './store';
import { AiConfig,Alert,EventMedia,Kind,SecurityStore,verifiedEvent,visualEvent } from './security-store';
import { VideoBuffer } from './ring';
import {eventMode,probeVideo,rememberAsset} from './recording113';
import type { Box } from './ai-worker';
import {PersonTracks} from './person114';
import {TempMedia,tempName} from './temp115';
import type {HybridAi} from './gemini115';
import {fallStep,type FallState} from './smart-motion120';
import {locationFor, smartProfile} from './catalog120';
import {LocalVerificationHistory,localMotion,MotionVerification,type LocalVerification} from './verification123';
import {verifyRecordedMotion,verifyRecordedPerson} from './clip-verification';

const width=416,height=234,frameBytes=width*height*3;
type Evidence={frameTime:number;detectedAt:number;label:string;confidence:number;box:Box;trackId?:string};
type Sample={id:string;generation:FrameState;sequence:number;at:number;pixels:Buffer};
type Analysis={id:string;at:number;change:number;activity:number;luma:number;contrast:number;global:boolean;shift:boolean;boxes:Box[];body?:{tilt:number;quality:number;skeleton?:number;box:Box};provider:string;elapsed:number;failure:string};
type FrameState={id:string;job?:ChildProcess;lastFrame?:Buffer;lastAt:number;sample:number;saveAt:number;retry:number;sequence:number;tries?:number;motionAt:number;lastMotion?:number;
  verification?:LocalVerificationHistory;motionVerification?:MotionVerification;coveredAt?:number;people?:PersonTracks;overlays?:{at:number;boxes:(Box&{confirmed?:boolean})[]};events:Map<string,number>;alerts?:Map<string,Alert>;tracks?:Map<string,{x:number;y:number;last:number;since:number;still:number;pose?:FallState}>;wasOnline?:boolean;background?:number;tamperAt?:number;lastEvent?:Alert};
const inside=(x:number,y:number,r:Crop)=>x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h;
export async function safeAsset(asset:EventMedia) {
 const dir=await realpath(asset.root);
 const name=basename(asset.path);
 if (dir.toLowerCase()!==asset.root.toLowerCase()||!['IMOU-FIRE-Events','telegram-media'].includes(basename(dir))||
     dirname(asset.path).toLowerCase()!==dir.toLowerCase()||name!==asset.id+'.'+asset.type||!/^[0-9a-f-]{36}\.(jpg|mp4)$/i.test(name)) throw Error('Tệp sự kiện ngoài thư mục được quản lý.');
 const stat=await lstat(asset.path);
 if (!stat.isFile()||stat.isSymbolicLink()||stat.size!==asset.bytes||(await realpath(asset.path)).toLowerCase()!==asset.path.toLowerCase()) throw Error('Tệp sự kiện không hợp lệ.');
 return stat;
}
export class Security {
 private frames=new Map<string,FrameState>();
 private rings=new Map<string,VideoBuffer>();
 private worker?:Worker;
 private workerWatchdog?:NodeJS.Timeout;
 private busy=false;
 private inFlight?:Sample;
 private cycle?:NodeJS.Timeout;
 private sampleCycle?:NodeJS.Timeout;
 private analysisQueue:{camera:Camera;config:AiConfig}[]=[];
 private cursor=0;
 private closing=false;
 private clipReviewStop=new AbortController();
 private clipReviewChain:Promise<unknown>=Promise.resolve();
 private clipReviewCount=0;
 private storageAt=0;
 private housekeeping=false;
 private tempAt=0;
 readonly temps:TempMedia;
 hybrid?:HybridAi;
 onClipFailure?:(event:Alert,reason:string)=>void;
 telegramEventPhoto?:(event:Alert)=>boolean;
 private captures=new Map<string,Promise<Buffer|undefined>>();
 private clipGroup=new Map<string,Set<string>>();
 private motor=new Map<string,number>();
 private sceneZones=new Map<string,AiConfig['zones']>();
 private liveStorage={total:0,free:0,low:false};
 telemetry={provider:'Chưa chạy',aiMs:0,lastError:''};
 constructor(readonly prefs:SecurityStore,private store:Store,private media:Media,private runtime:string,private data:string,
 private deliver:(event:Alert,asset?:EventMedia)=>void) {this.temps=new TempMedia(prefs.db,join(data,'cache','telegram-media'));}
 start() {
  void this.temps.clean(false,true).catch(()=>{}).finally(()=>{
   if(this.closing)return;
   this.cycle=setInterval(()=>this.tick(),250);
   this.sampleCycle=setInterval(()=>this.sampleLiveFrame(),80);
  });
 }
 preview(id:string){
  const c=this.store.camera(id),f=this.frames.get(id),active=f?.overlays;
  return {level:c?this.cameraAi(id).level:'off',at:active?.at||0,boxes:active&&Date.now()-active.at<5000?active.boxes:[],online:!!f?.wasOnline};
 }
 eventCaptureStatus(id:string){
  const frame=this.frames.get(id),ring=this.rings.get(id);
  return {lastFrame:frame?.lastAt||0,bufferReady:ring?.available===true,clipActive:this.rings.get(id)?.writing===true||this.finalizing.has(id)||this.clipWaiting.has(id)};
 }
 private thumbnailScope(c:Camera){
  const zones=this.cameraAi(c.id).zones.filter(z=>z.type==='privacy').map(z=>z.rect);
  return {zones,stamp:JSON.stringify([c.deviceId,c.revision,c.channel,c.sourceId,c.lensCrop,zones])};
 }
 private maskThumbnail(image:{data:Uint8Array;width:number;height:number},zones:Crop[],channels=4){
  const w=288,h=162,rgba=Buffer.alloc(w*h*4,255);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const at=(y*w+x)*4;
   if(zones.some(z=>inside((x+.5)/w,(y+.5)/h,z))){rgba.fill(0,at,at+3);continue;}
   const src=(Math.floor(y*image.height/h)*image.width+Math.floor(x*image.width/w))*channels;
   rgba.set(image.data.subarray(src,src+3),at);
  }
  return encode({data:rgba,width:w,height:h},70).data;
 }
 private storedThumbnail(id:string){
  return this.prefs.db.prepare('SELECT stamp,taken,jpeg FROM camera_thumbnails WHERE camera_id=?').get(id) as
   {stamp:string;taken:number;jpeg:Uint8Array}|undefined;
 }
 private persistThumbnail(id:string,stamp:string,taken:number,jpeg:Uint8Array){
  this.prefs.db.prepare(`INSERT INTO camera_thumbnails VALUES(?,?,?,?) ON CONFLICT(camera_id) DO UPDATE SET
   stamp=excluded.stamp,taken=excluded.taken,jpeg=excluded.jpeg WHERE camera_thumbnails.stamp<>excluded.stamp OR camera_thumbnails.taken<excluded.taken`)
   .run(id,stamp,taken,jpeg);
 }
 acceptDecodedThumbnail(id:string,data:string,identity:string){
  if(!idPattern.test(id)||typeof data!=='string'||data.length>110000||!data.startsWith('data:image/jpeg;base64,'))return;
  const c=this.store.camera(id),taken=Date.now();
  if(!c||JSON.stringify([c.deviceId,c.revision,c.channel,c.sourceId,c.lensCrop])!==identity)return;
  const live=this.frames.get(id);
  if(live?.lastFrame&&taken-live.lastAt<6000){
   this.updateThumbnailFromAnalysis(c);return;
  }
  const scope=this.thumbnailScope(c),saved=this.storedThumbnail(id);
  if(saved?.stamp===scope.stamp&&taken-saved.taken<22000)return;
  try{
   const image=decode(Buffer.from(data.slice(23),'base64'),{useTArray:true,maxResolutionInMP:.15,maxMemoryUsageInMB:8});
   this.persistThumbnail(id,scope.stamp,taken,this.maskThumbnail(image,scope.zones));
  }catch{/* An invalid frame must not replace the last good thumbnail. */}
 }
 private updateThumbnailFromAnalysis(c:Camera){
  const state=this.frames.get(c.id);
  if(!state?.lastFrame)return;
  const scope=this.thumbnailScope(c),saved=this.storedThumbnail(c.id);
  if(saved?.stamp===scope.stamp&&state.lastAt-saved.taken<22000)return;
  let low=255,high=0;
  for(let i=0;i<state.lastFrame.length;i+=117){
   const value=state.lastFrame[i];low=Math.min(low,value);high=Math.max(high,value);
  }
  if(high-low<9)return;
  this.persistThumbnail(c.id,scope.stamp,state.lastAt,this.maskThumbnail({data:state.lastFrame,width,height},scope.zones,3));
 }
 async cameraThumbnails(ids:unknown){
  if(!Array.isArray(ids)||ids.length>40)return [];
  const output:{id:string;at:number;data:string}[]=[];
  for(const id of new Set(ids)){
   if(typeof id!=='string'||!idPattern.test(id))continue;
   const c=this.store.camera(id);
   if(!c)continue;
   this.updateThumbnailFromAnalysis(c);
   const scope=this.thumbnailScope(c),saved=this.storedThumbnail(id);
   if(saved?.stamp===scope.stamp){
    output.push({id,at:saved.taken,data:'data:image/jpeg;base64,'+Buffer.from(saved.jpeg).toString('base64')});continue;
   }
   // While a privacy mask is active, use only frames acquired with the current geometry.
   if(scope.zones.length)continue;
   const rows=this.prefs.db.prepare("SELECT * FROM event_media WHERE cameraId=? AND type='jpg' ORDER BY time DESC LIMIT 3").all(id) as EventMedia[];
   for(const row of rows){
    try{
     if(row.bytes>1500000)continue;
     await safeAsset(row);
     const img=decode(await readFile(row.path),{useTArray:true,maxResolutionInMP:3,maxMemoryUsageInMB:24});
     const jpeg=this.maskThumbnail(img,scope.zones);
     output.push({id,at:row.time,data:'data:image/jpeg;base64,'+jpeg.toString('base64')});
     break;
    }catch{/* Older recordings may have been moved. */}
   }
  }
  return output;
 }
 private cameraAi(id:string):AiConfig {
  const current=this.prefs.ai(id);
  const profile=smartProfile(this.prefs.db,id);
  const fps=profile==='efficient'?Math.min(current.fps,1.5):profile==='accurate'?Math.max(current.fps,3):current.fps;
  return {...current,fps,zones:this.sceneZones.get(id)||current.zones};
 }
 ptz(id:string,until:number,scene?:{id:string;zones?:unknown[]}) {
  this.motor.set(id,until);const live=this.frames.get(id);live?.people?.clear();if(live){live.overlays=undefined;live.tracks?.clear();live.verification?.clear();live.motionVerification=undefined;}
  if(scene){
   if(Array.isArray(scene.zones)){this.sceneZones.set(id,scene.zones as AiConfig['zones']);}
   else {
    const privacy=this.prefs.ai(id).zones.filter(zone=>zone.type==='privacy');
    this.sceneZones.set(id,privacy);
   }
  }else if(this.sceneZones.has(id)){
   this.sceneZones.set(id,this.prefs.ai(id).zones.filter(zone=>zone.type==='privacy'));
  }
 }
 private root() {return this.store.settings().root||this.data;}
 async disk() {
  try {const stats=await statfs(this.root());this.liveStorage={total:stats.blocks*stats.bsize,free:stats.bavail*stats.bsize,low:stats.bavail*stats.bsize<this.prefs.settings().freeGb*1024**3};}
  catch {this.liveStorage={total:0,free:0,low:true};}
  return this.liveStorage;
 }
 storageSummary() {
  return {...this.liveStorage,images:this.prefs.db.prepare("SELECT cameraId,SUM(bytes) AS bytes,count(*) AS count FROM event_media WHERE type='jpg' GROUP BY cameraId").all(),
   clips:this.prefs.db.prepare("SELECT cameraId,SUM(bytes) AS bytes,count(*) AS count FROM event_media WHERE type='mp4' GROUP BY cameraId").all(),
   recordings:this.prefs.db.prepare('SELECT cameraId,SUM(bytes) AS bytes,count(*) AS count FROM recordings GROUP BY cameraId').all(),
   ringBytes:[...this.rings.values()].reduce((sum,ring)=>sum+ring.bytes(),0)};
 }
 configChanged(id:string) {
  const state=this.frames.get(id);
  if(state){state.sequence++;state.job?.kill();}
  this.frames.delete(id);this.clipWaiting.delete(id);this.ringAttempts.delete(id);this.worker?.postMessage({drop:id});this.rings.get(id)?.stop();this.rings.delete(id);
 }
 private recording(c:Camera){return c.recordEnabled!==false&&eventMode(c.mode);}
 private mediaAlerts(config:AiConfig,type:'jpg'|'mp4'){
  const telegram=this.prefs.telegram();
  return telegram.enabled&&telegram.hasToken&&telegram.media&&config.telegram!==false&&(type==='jpg'?(config.sendPhoto??config.media):(config.sendVideo??config.media));
 }
 private videoAlerts(c:Camera,config:AiConfig){return config.level!=='off'&&(this.mediaAlerts(config,'mp4')||this.hybrid?.videoWanted(c.id)===true);}
 private clipEnabled(c:Camera,config:AiConfig){return this.recording(c)||this.videoAlerts(c,config);}
 private required(c:Camera,config:AiConfig){return (c.brand!=='ezviz'||c.hasPassword===true)&&(config.level!=='off'||this.clipEnabled(c,config));}
 eventRecording(id:string,eventId?:string){
  if(eventId)return this.clipGroup.get(id)?.has(eventId)===true||this.finishingEvents.has(eventId);
  const c=this.store.camera(id);
  return !!c&&this.recording(c)&&(this.rings.get(id)?.writing===true||this.finalizing.has(id));
 }
 private allowClip(c:Camera,kind:Kind,config:AiConfig){
  const signal=visualEvent(kind);
  if(signal&&(this.videoAlerts(c,config)&&config.notify.includes(kind)||this.hybrid?.videoWanted(c.id)))return true;
  if(!this.recording(c)||!signal)return false;
  if(c.mode==='motion'||c.mode==='hybrid')return kind==='motion'||kind==='fall'&&config.fall;
  if(c.mode==='person')return kind==='person'||kind==='fall'&&config.fall;
  return ['motion','person','intrusion','fall'].includes(kind)||config.notify.includes(kind)&&!['offline','online','storage','recording'].includes(kind);
 }
 private tick() {
  if(this.closing)return;
  const now=Date.now();
  if(now>=this.tempAt){this.tempAt=now+7000;void this.temps.clean().catch(()=>{});}
  const devices=this.store.cameras(),eligible=devices.filter(c=>!this.store.linked(c.id)&&this.required(c,this.cameraAi(c.id)));
  // Cap expensive background processing, leaving all manual live/record paths available.
  const admitted=eligible.slice(0,25);
  this.analysisQueue=[];
  const active=new Set(admitted.map(c=>c.id));
  for(const id of this.frames.keys())if(!active.has(id))this.configChanged(id);
  for(const c of admitted){
   let state=this.frames.get(c.id);
   if(!state){
    state={id:c.id,lastAt:0,sample:0,saveAt:0,retry:0,sequence:0,motionAt:0,events:new Map()};
    this.frames.set(c.id,state);
   }
   if(!state.job&&now>=state.retry){state.retry=now+12000;void this.open(c,state);}
   if(state.wasOnline&&now-state.lastAt>12000){
    state.wasOnline=false;state.job?.kill();this.emit(c,state,'offline',now);
   }
   const config=this.cameraAi(c.id);
   this.analysisQueue.push({camera:c,config});
   if(this.videoAlerts(c,config)||this.recording(c)&&!this.liveStorage.low) {
    let ring=this.rings.get(c.id);
    if(!ring){ring=new VideoBuffer();this.rings.set(c.id,ring);}
    ring.setBudget(Math.floor(this.temps.prefs().ramMb*1024**2/Math.max(1,eligible.length)));
    ring.tick(now);
    if(!ring.active&&state.wasOnline) void this.arm(c,ring);
    this.flushClipRequests(c,ring,now);
   }
   if(!this.clipEnabled(c,config)&&this.rings.has(c.id)){this.rings.get(c.id)?.stop();this.rings.delete(c.id);}
   if(this.recording(c)&&(c.still??c.mode==='hybrid')&&!this.liveStorage.low&&state.lastFrame&&now-state.lastAt<3000&&now>=state.saveAt&&now-(state.lastMotion||0)>this.prefs.settings().post*1000){
    state.saveAt=now+this.prefs.settings().interval*1000;
    void this.saveImage(c,state.lastFrame,'',now).catch(()=>{});
   }
  }
  if(now>=this.storageAt&&!this.housekeeping){
   this.storageAt=now+45000;this.housekeeping=true;
   void this.housekeep().catch(()=>{}).finally(()=>{this.housekeeping=false;});
  }
 }
 private sampleLiveFrame(){
  if(this.closing||this.busy)return;
  const queue=this.analysisQueue,now=Date.now();
  for(let i=0;i<queue.length;i++){
   const {camera,config}=queue[this.cursor++%queue.length],state=this.frames.get(camera.id);
   if(!state?.lastFrame||state.lastAt<=state.sample||now-state.sample<1000/config.fps)continue;
   state.sample=now;this.analyze(camera,state,config);break;
  }
 }
 private async open(c:Camera,state:FrameState) {
  const sequence=++state.sequence;
  try {
   const camera=this.store.device(c.id);
   if(this.media.authBlocked(camera)){state.retry=Date.now()+60000;return;}
   const wantHd=!state.lastFrame&&(state.tries??0)%2===1;
   state.tries=(state.tries||0)+1;
   const stream=await this.media.get(camera,wantHd||(!c.subPath&&c.brand==='custom')?'hd':'sd');
   if(this.closing||this.frames.get(c.id)!==state||sequence!==state.sequence)return;
   const lens=c.lensCrop,lensFilter=lens?'crop=trunc(iw*'+lens.w+'/2)*2:trunc(ih*'+lens.h+'/2)*2:trunc(iw*'+lens.x+'/2)*2:trunc(ih*'+lens.y+'/2)*2,':'';
   const args=['-hide_banner','-nostdin','-loglevel','error','-rtsp_transport','tcp','-timeout','6000000','-i',stream.rtsp,'-an','-vf',
    lensFilter+'fps=5,scale='+width+':'+height, '-pix_fmt','rgb24','-threads','1','-f','rawvideo','pipe:1'];
   const job=state.job=spawn(this.media.ffmpeg,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});
   let pending=Buffer.alloc(0);
   job.stdout.on('data',chunk=>{
    pending=Buffer.concat([pending,chunk]);
    if(pending.length>=frameBytes){
     let offset=0;
     while(pending.length-offset>=frameBytes)offset+=frameBytes;
     state.lastFrame=Buffer.from(pending.subarray(offset-frameBytes,offset));
     pending=pending.subarray(offset);state.lastAt=Date.now();
     const latest=state.lastFrame;
     this.hybrid?.capture(c.id,state.lastAt,()=>this.cloudJpeg(c,latest));
     if(!state.wasOnline){const known=state.wasOnline!==undefined;state.wasOnline=true;if(known)this.emit(c,state,'online',state.lastAt);}
    }
   });
   job.on('error',()=>{});
   job.on('close',()=>{if(state.job===job){state.job=undefined;state.retry=Date.now()+12000;}});
  } catch {state.retry=Date.now()+15000;}
 }
 private arming=new Set<string>();
 private ringAttempts=new Map<string,{count:number;next:number}>();
 private clipWaiting=new Map<string,Map<string,{event:Alert;time:number}>>();
 private failClip(event:Alert,reason:string){
  this.temps.note(event.id,event.cameraId,'mp4',reason);
  const current=this.prefs.alert(event.id);
  if(current&&!this.closing)this.onClipFailure?.(current,reason);
 }
 private flushClipRequests(c:Camera,ring:VideoBuffer,now:number){
  const pending=this.clipWaiting.get(c.id);
  if(!pending)return;
  for(const {event,time} of pending.values()){
   if(now-time<=18000)continue;
   pending.delete(event.id);
   this.failClip(event,'Hết thời gian chờ khung hình của kênh.');
  }
  if(ring.available&&!this.starting.has(c.id)&&!this.finalizing.has(c.id)){
   const next=[...pending.values()].sort((a,b)=>Number(b.event.severity==='Emergency')-Number(a.event.severity==='Emergency')||a.time-b.time)[0];
   if(next){
    pending.delete(next.event.id);
    void this.clip(c,next.event,next.time).catch(()=>this.failClip(next.event,'Không khởi tạo được tệp video sự kiện.'));
   }
  }
  if(!pending.size)this.clipWaiting.delete(c.id);
 }
 private async arm(c:Camera,ring:VideoBuffer) {
  const now=Date.now(),prior=this.ringAttempts.get(c.id);
  if(this.arming.has(c.id)||prior&&now<prior.next)return;
  this.arming.add(c.id);
  try{
   const camera=this.store.device(c.id),attempt=prior?.count||0;
   this.ringAttempts.set(c.id,{count:attempt+1,next:now+6500});
   if(this.media.authBlocked(camera))return;
   const primary=attempt%2===0||camera.sdUnavailable?'hd':'sd';
   const stream=await this.media.get(camera,primary);
   if(this.rings.get(c.id)===ring&&!this.closing)ring.arm(this.media.ffmpeg,stream.rtsp);
  }catch{}finally{this.arming.delete(c.id);}
 }
 private analyze(c:Camera,f:FrameState,config:AiConfig) {
  if(!this.worker){
   const worker=this.worker=new Worker(join(__dirname,'ai-worker.js'));
   worker.on('error',()=>{if(this.worker===worker)this.telemetry.lastError='Worker AI bị ngắt.';});
   worker.on('exit',()=>{
    if(this.worker!==worker)return;
    clearTimeout(this.workerWatchdog);
    this.worker=undefined;this.busy=false;this.inFlight=undefined;
   });
   worker.on('message',(r:Analysis)=>{
    if(this.worker!==worker)return;
    clearTimeout(this.workerWatchdog);
    const sample=this.inFlight;this.busy=false;this.inFlight=undefined;
    if(this.closing||!sample||r.id!==sample.id||r.at!==sample.at||Date.now()-sample.at>5000)return;
    const camera=this.store.camera(r.id),frame=this.frames.get(r.id);
    if(camera&&frame===sample.generation&&frame.sequence===sample.sequence)this.results(camera,frame,r,sample);
   });
  }
  if(!f.lastFrame)return;
  this.busy=true;const sample=this.inFlight={id:c.id,generation:f,sequence:f.sequence,at:f.lastAt,pixels:f.lastFrame};
  const worker=this.worker;
  this.workerWatchdog=setTimeout(()=>{
   if(this.worker!==worker||this.inFlight!==sample)return;
   this.telemetry.lastError='AI quá thời gian xử lý. Đang khởi động lại worker.';
   void worker.terminate().catch(()=>{});
  },12_000);
  const verify=this.mediaAlerts(config,'mp4');
  worker.postMessage({id:c.id,data:sample.pixels,width,height,at:sample.at,config,adaptive:smartProfile(this.prefs.db,c.id)!=='custom',model:join(this.runtime,'yolox_nano.onnx'),
   verify,poseModel:config.fall||verify?join(this.runtime,'pose_estimation_mediapipe_2023mar.onnx'):undefined,detect:config.level==='person'||config.level==='full'||config.fall||config.level==='motion'&&config.classes.includes('person')||this.recording(c)&&(c.mode==='person'||c.mode==='event')||this.videoAlerts(c,config)});
 }
 private results(c:Camera,f:FrameState,r:Analysis,sample:Sample) {
  this.telemetry={provider:r.provider,aiMs:r.elapsed,lastError:r.failure};
  const now=Date.now(),config=this.cameraAi(c.id),prior=f.background;
  f.background=prior===undefined?r.luma:.99*prior+.01*r.luma;
  const moving=(this.motor.get(c.id)||0)>sample.at;
  const tracks=(f.people??=new PersonTracks()).update(sample.at,r.boxes,config,moving||r.shift);
  f.overlays={at:sample.at,boxes:moving||r.shift?[]:[...r.boxes.filter(box=>box.label!=='person'),...tracks.map(t=>({...t.box,confirmed:t.confirmed}))]};
  const review=f.verification??=new LocalVerificationHistory(true),confirmed=tracks.filter(track=>track.confirmed);
  if(moving||r.shift||r.failure)review.clear();
  else review.update(sample.at,tracks,r.boxes,r.body);
  const context=(box?:Box,trackId?:string,verification?:LocalVerification)=>({sample,evidence:box?{frameTime:sample.at,detectedAt:now,label:box.label,confidence:box.score,box,trackId}:undefined,verification});
  const personProof=confirmed.map(track=>review.person(track.id,track.box,sample.at)).find(Boolean);
  const changing=!moving&&!r.global&&!r.shift&&r.change>=config.minArea;
  const motionSamples=(f.motionVerification??=new MotionVerification()).update(sample.at,config.level!=='off'&&changing&&
   localMotion(r,config.minArea),config.minDuration*1000);
  const motionProof=personProof||r.boxes.map(box=>review.object(box,sample.at)).find(Boolean)||motionSamples;
  if(!moving&&this.motor.delete(c.id))this.worker?.postMessage({drop:c.id});
  if(changing){
   f.lastMotion=now;
   if(!f.motionAt)f.motionAt=now;
   if(now-f.motionAt>=config.minDuration*1000){
    this.emit(c,f,'motion',now,context(undefined,undefined,motionProof));
    if(config.night&&r.luma<75)this.emit(c,f,'night',now,context(undefined,undefined,motionProof));
   }
  }else if(f.motionAt&&now-(f.lastMotion||0)>1000){f.motionAt=0;}
  if(!moving&&config.level==='full'&&prior!==undefined){
   if(r.contrast<7&&r.luma<38){
    f.coveredAt??=sample.at;
    if(sample.at-f.coveredAt>=5000)this.emit(c,f,'covered',now,context(undefined,undefined,{version:1,method:'scene',label:'covered',at:sample.at,frames:Math.max(2,Math.floor((sample.at-f.coveredAt)/1000))}));
   }else f.coveredAt=undefined;
   if(r.global&&Math.abs(prior-r.luma)>55){
    f.tamperAt??=now;
    if(now-f.tamperAt>=5000)this.emit(c,f,'tamper',now,context(undefined,undefined,{version:1,method:'scene',label:'tamper',at:sample.at,frames:Math.max(2,Math.floor((now-f.tamperAt)/1000))}));
   }else f.tamperAt=undefined;
  }
  if(!moving&&!r.shift&&!r.global)for(const box of r.boxes)if(box.label!=='person'&&config.level==='full')this.emit(c,f,box.label as Kind,now,context(box,undefined,review.object(box,sample.at)));
  const activeZone=(zone:AiConfig['zones'][number])=>{
   const date=new Date(sample.at),minute=date.getHours()*60+date.getMinutes(),t=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));
   const a=t(zone.start),b=t(zone.end);return a===b||(a<b?a<=minute&&minute<b:minute>=a||minute<b);
  };
  const history=f.tracks??=new Map();
  for(const [id,track] of history)if(sample.at-track.last>config.personLost*1000)history.delete(id);
  const observedBody=r.body;
  const poseTrack=observedBody&&confirmed.reduce<{id:string;distance:number}|undefined>((best,track)=>{
   const a=observedBody.box,b=track.box;
   const distance=Math.abs(a.x-b.x)+Math.abs(a.y-b.y)+Math.abs(a.w-b.w)+Math.abs(a.h-b.h);
   return distance<.18&&(!best||distance<best.distance)?{id:track.id,distance}:best;
  },undefined)?.id;
  for(const tracked of confirmed){
   const person=tracked.box,x=person.x+person.w/2,y=person.y+person.h/2,at=sample.at;
   const evidence=context(person,tracked.id,review.person(tracked.id,person,at)),prior=history.get(tracked.id);
   const track=prior||{x,y,last:at,since:at,still:at};
   const drift=Math.hypot(x-track.x,y-track.y);
   if(drift>.025)track.still=at;
   if(config.classes.includes('person')&&(evidence.verification||at-tracked.first>=Math.max(config.personSeconds,config.presence)*1000))this.emit(c,f,'person',now,evidence);
   if(config.level==='full'){
    for(const zone of config.zones.filter(activeZone)){
     if(zone.type==='include'&&inside(x,y,zone.rect))this.emit(c,f,'intrusion',now,evidence);
     if(zone.type==='tripwire'&&prior&&inside(x,y,zone.rect)&&((prior.x<zone.rect.x+zone.rect.w/2)!==(x<zone.rect.x+zone.rect.w/2)))this.emit(c,f,'tripwire',now,evidence);
    }
    if(at-track.since>=config.loiterSeconds*1000)this.emit(c,f,'loiter',now,evidence);
    if(at-track.still>=config.immobileSeconds*1000)this.emit(c,f,'immobile',now,evidence);
    if(config.fall&&poseTrack===tracked.id&&observedBody){
     const {state,suspicious}=fallStep(track.pose,at,y,observedBody.tilt,person.w*width>=person.h*height*.95,config.confirmSeconds*1000,config.immobileSeconds*1000);
     track.pose=state;
     if(suspicious)this.emit(c,f,'fall',now,evidence);
    }
   }
   track.x=x;track.y=y;track.last=at;history.set(tracked.id,track);
  }
 }
 private emit(c:Camera,f:FrameState,kind:Kind,now:number,context?:{sample:Sample;evidence?:Evidence;verification?:LocalVerification}) {
  const config=this.cameraAi(c.id),key=context?.evidence?.trackId?kind+':'+context.evidence.trackId:kind;
  const stamp=f.events.get(key)||0;
  if(now-stamp<(kind==='fall'?8000:config.cooldown*1000)){
   const prior=f.alerts?.get(key);
   if(prior&&kind!=='fall')f.events.set(key,now);
   if(prior&&context?.verification&&!verifiedEvent(prior)&&now-prior.start<=18000&&
      (!this.hasTempClip(prior.id)||this.eventRecording(c.id,prior.id))){
    const data=JSON.stringify({...JSON.parse(prior.data),verification:context.verification});
    this.prefs.db.prepare('UPDATE events SET data=? WHERE id=?').run(data,prior.id);
    prior.data=data;
   }
   if(prior)this.prefs.db.prepare('UPDATE events SET last=? WHERE id=? AND last<?').run(now,prior.id,now-1000);
   if(prior&&this.allowClip(c,kind,config)){
    if(this.rings.get(c.id)?.writing){this.rings.get(c.id)?.extend(this.prefs.settings().post);this.clipGroup.get(c.id)?.add(prior.id);}
    else if(now-prior.start<=18000&&!this.prefs.assets(prior.id,'mp4').length&&!this.hasTempClip(prior.id))void this.clip(c,prior,prior.start).catch(()=>this.failClip(prior,'Không tạo được clip.'));
   }
   return prior;
  }
  if(kind==='motion'&&config.level==='off'&&!this.recording(c))return;
  for(const [id,last] of f.events)if(now-last>Math.max(60000,config.cooldown*1000)){f.events.delete(id);f.alerts?.delete(id);}
  f.events.set(key,now);
  const name=c.source==='nvr'?(c.nvrName||c.ip)+' · Kênh '+c.channel+' · '+c.name:c.name;
  const alert=f.lastEvent=this.prefs.event(c.id,name,kind,now,kind==='fall'?'Emergency':['offline','tamper','storage','recording'].includes(kind)?'High':'Medium',
   {source:c.source==='nvr'?'nvr':'lan',nvrId:c.source==='nvr'?c.deviceId:undefined,channel:c.channel,cameraId:c.id,verification:context?.verification,location:locationFor(this.prefs.db,c.id)?.name,evidence:context?.evidence|| (context?{frameTime:context.sample.at,detectedAt:now,label:kind}:undefined)});
  (f.alerts??=new Map()).set(key,alert);
  this.deliver(alert);
  const eventFrame=context?.sample;
  if(eventFrame)this.hybrid?.capture(c.id,eventFrame.at,()=>this.cloudJpeg(c,eventFrame.pixels),true);
  this.hybrid?.submit(alert,eventFrame?.at||now);
  if(this.allowClip(c,kind,config))void this.clip(c,alert,now).catch(()=>this.failClip(alert,'Không tạo được clip.'));
  const permanent=(this.recording(c)||c.mode==='always'&&c.recordEnabled!==false)&&!this.liveStorage.low;
  const photo=this.mediaAlerts(config,'jpg')&&config.notify.includes(kind)&&(this.telegramEventPhoto?.(alert)??true);
  if(kind!=='offline'&&(permanent||photo)){
   const captured=context?.sample;
   this.temps.note(alert.id,c.id,'jpg','Đang tạo ảnh');
   const snapshot=captured?this.saveImage(c,captured.pixels,alert.id,captured.at,!permanent):this.freshImage(c,alert.id,now,!permanent);
   void snapshot.then(asset=>{
    this.temps.note(alert.id,c.id,'jpg',asset?'Ảnh đã sẵn sàng':'Không có khung hình hợp lệ',asset?.bytes);
    if(asset&&photo&&!this.closing)this.deliver(alert,asset);
   }).catch(error=>this.temps.note(alert.id,c.id,'jpg',error instanceof Error&&error.message.includes('Cache Telegram')?error.message:'Không tạo được ảnh.'));
  }
  return alert;
 }
 async snapshot(id:string) {
  const camera=this.store.camera(id);
  return camera?this.freshImage(camera,'',Date.now(),true):undefined;
 }
 async testClip(id:string){
  const camera=this.store.camera(id);
  if(!camera)throw Error('Camera không tồn tại.');
  const route=await this.media.get(this.store.device(id),'hd');
  const release=await this.temps.reserve(48_000_000);
  const assetId=tempName(),time=Date.now();
  try{
   const root=await this.temps.rootPath(),path=join(root,assetId+'.mp4');
   const lens=camera.lensCrop,zones=this.cameraAi(id).zones.filter(z=>z.type==='privacy');
   const filters=[...(lens?['crop=trunc(iw*'+lens.w+'/2)*2:trunc(ih*'+lens.h+'/2)*2:trunc(iw*'+lens.x+'/2)*2:trunc(ih*'+lens.y+'/2)*2']:[]),
    ...zones.map(z=>'drawbox=x=iw*'+z.rect.x+':y=ih*'+z.rect.y+':w=iw*'+z.rect.w+':h=ih*'+z.rect.h+':color=black:t=fill')];
   const result=await run(this.media.ffmpeg,['-nostdin','-v','error','-rtsp_transport','tcp','-timeout','5500000','-i',route.rtsp,'-t','6','-map','0:v:0','-map','0:a:0?',
    ...(filters.length?['-vf',filters.join(',')]:[]),'-c:v','libopenh264','-b:v','1400k','-threads','2','-c:a','aac','-movflags','+faststart','-fs','44000000','-n',path],18000);
   if(!result.ok)throw Error('Camera chưa tạo được clip thử.');
   const meta=await probeVideo(this.media,path,true);
   const asset:EventMedia={id:assetId,eventId:'',cameraId:id,type:'mp4',path,root,bytes:meta.bytes,time};
   this.temps.register(asset);return asset;
  }catch(error){await this.temps.unlink(assetId+'.mp4').catch(()=>{});throw error;}finally{release();}
 }
 private async freshImage(c:Camera,eventId:string,time:number,temporary=false){
  if(this.closing)return;
  const cached=this.frames.get(c.id);
  const image=cached?.lastFrame&&Math.abs(time-cached.lastAt)<=3000?cached.lastFrame:await this.captureFrame(c);
  if(!image||this.closing||Date.now()-time>6000)return;
  let usable=0,light=0;
  for(let i=0;i<image.length;i+=48){
   const level=Math.max(image[i],image[i+1],image[i+2]);
   if(level>18)usable++;light+=level;
  }
  if(usable<8&&light<image.length/32)return;
  return this.saveImage(c,image,eventId,cached?.lastFrame===image?cached.lastAt:time,temporary);
 }
 private captureFrame(c:Camera){
  const active=this.captures.get(c.id);if(active)return active;
  if(this.captures.size>=3)return Promise.resolve(undefined);
  const job=this.pullFrame(c).finally(()=>this.captures.delete(c.id));this.captures.set(c.id,job);return job;
 }
 private async pullFrame(c:Camera){
  try{
   const camera=this.store.device(c.id);
   if(this.media.authBlocked(camera)||this.closing)return;
   const stream=await this.media.get(camera,c.sdUnavailable||(!c.subPath&&c.brand==='custom')?'hd':'sd').catch(async()=>this.media.get(camera,'hd'));
   if(this.closing)return;
   const lens=c.lensCrop,lensFilter=lens?'crop=trunc(iw*'+lens.w+'/2)*2:trunc(ih*'+lens.h+'/2)*2:trunc(iw*'+lens.x+'/2)*2:trunc(ih*'+lens.y+'/2)*2,':'';
   return await new Promise<Buffer|undefined>(resolve=>{
    const child=spawn(this.media.ffmpeg,['-nostdin','-v','error','-rtsp_transport','tcp','-timeout','3000000','-i',stream.rtsp,
     '-map','0:v:0','-frames:v','1','-vf',lensFilter+'scale='+width+':'+height,'-pix_fmt','rgb24','-threads','1','-f','rawvideo','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
    const parts:Buffer[]=[];let size=0;
    const timer=setTimeout(()=>child.kill(),3700);
    child.stdout.on('data',chunk=>{size+=chunk.length;if(size<=frameBytes)parts.push(chunk);else child.kill();});
    child.once('error',()=>{clearTimeout(timer);resolve(undefined);});
    child.once('close',code=>{clearTimeout(timer);resolve(code===0&&size===frameBytes?Buffer.concat(parts):undefined);});
   });
  }catch{return undefined;}
 }
 async telegramAsset(asset:EventMedia, seconds:number,event?:Alert):Promise<{asset:EventMedia;release:()=>Promise<void>}> {
  await safeAsset(asset);
  const id=randomUUID(),root=await this.temps.rootPath(),path=join(root,id+'.'+asset.type);
  const zones=asset.root===this.temps.root?[]:this.prefs.ai(asset.cameraId).zones.filter(z=>z.type==='privacy');
  const release=()=>unlink(path).catch(()=>{});
  if(asset.type==='jpg'){
   if(!zones.length)return {asset,release:async()=>{}};
   const original=decode(await readFile(asset.path),{useTArray:true});
   for(let y=0;y<original.height;y++)for(let x=0;x<original.width;x++){
    if(zones.some(z=>inside(x/original.width,y/original.height,z.rect)))original.data.fill(0,(y*original.width+x)*4,(y*original.width+x)*4+3);
   }
   const data=encode(original,78).data;
   await writeFile(path,data,{flag:'wx'});
   return {asset:{...asset,id,path,root,bytes:data.length},release};
  }
  const meta=await probeVideo(this.media,asset.path);
  if(meta.codec==='h264'&&['','aac'].includes(meta.audio)&&!zones.length&&meta.duration<=seconds+1&&asset.bytes<=45_000_000)return {asset,release:async()=>{}};
  const timing=event&&JSON.parse(event.data) as {clip?:{id:string;started:number};evidence?:{frameTime:number}}|undefined;
  const secondsBefore=timing?.clip?.id===asset.id&&timing.clip.started>0?
   ((timing.evidence?.frameTime||event!.start)-timing.clip.started)/1000:this.prefs.settings().pre;
  const start=Math.min(Math.max(0,meta.duration-seconds),Math.max(0,secondsBefore-seconds/2));
  const filters=zones.map(z=>'drawbox=x=iw*'+z.rect.x+':y=ih*'+z.rect.y+':w=iw*'+z.rect.w+':h=ih*'+z.rect.h+':color=black:t=fill');
  const transcode=filters.length>0||meta.codec!=='h264'||asset.bytes>44_000_000||start>0&&!!event;
  const video=transcode?[...(filters.length?['-vf',filters.join(',')]:[]),'-c:v','libopenh264','-b:v','1600k','-threads','2']:['-c:v','copy'];
  const complete=await run(this.media.ffmpeg,['-nostdin','-loglevel','error','-ss',String(start),'-i',asset.path,'-t',String(seconds),'-map','0:v:0','-map','0:a:0?',...video,
   '-c:a',meta.audio==='aac'?'copy':'aac','-avoid_negative_ts','make_zero','-movflags','+faststart','-n',path],45000);
  if(!complete.ok){await release();throw Error('Không tạo được đoạn Telegram ngắn.');}
  try{
   const checked=await probeVideo(this.media,path,true);
   return {asset:{...asset,id,path,root,bytes:checked.bytes},release};
  }catch(error){await release();throw error;}
 }
 private async outputRoot() {
  const dir=join(await realpath(this.root()),'IMOU-FIRE-Events');
  await mkdir(dir,{recursive:true});
  const canonical=await realpath(dir);
  if(canonical.toLowerCase()!==dir.toLowerCase())throw Error('Thư mục sự kiện đã bị chuyển hướng.');
  return canonical;
 }
 private encodeImage(c:Camera,frame:Buffer){
  const rgba=Buffer.alloc(width*height*4,255),zones=this.cameraAi(c.id).zones.filter(z=>z.type==='privacy');
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
   const i=y*width+x;
   if(zones.some(z=>inside(x/width,y/height,z.rect))) {rgba.fill(0,i*4,i*4+3);continue;}
   rgba[i*4]=frame[i*3];rgba[i*4+1]=frame[i*3+1];rgba[i*4+2]=frame[i*3+2];
  }
  return encode({data:rgba,width,height},this.prefs.settings().jpeg).data;
 }

 private cloudJpeg(c:Camera,frame:Buffer){
  let useful=0,low=255,high=0;
  for(let i=0;i<frame.length;i+=117){const light=(frame[i]+frame[i+1]+frame[i+2])/3;low=Math.min(low,light);high=Math.max(high,light);if(light>18)useful++;}
  return useful>=8&&high-low>=9?this.encodeImage(c,frame):Buffer.alloc(0);
 }
 async geminiFrame(id:string){
  const c=this.store.camera(id);
  if(!c||!this.hybrid?.permits(id))throw Error('Cấp quyền Gemini cho camera này trước.');
  const state=this.frames.get(id);
  const latest=state?.lastFrame&&Date.now()-state.lastAt<=2000?state.lastFrame:await this.captureFrame(c);
  const bytes=latest?this.cloudJpeg(c,latest):Buffer.alloc(0);
  if(!bytes.length)throw Error('Camera chưa có khung hình mới đủ chất lượng.');
  return bytes;
 }
 async geminiMedia(asset:EventMedia,signal:AbortSignal){
  if(!this.hybrid?.permits(asset.cameraId))throw Error('Camera chưa được phép gửi media tới Gemini.');
  const held=this.temps.pin(asset.id);
  try{
   await safeAsset(asset);
   const c=this.store.camera(asset.cameraId);
   if(!c)throw Error('Camera không tồn tại.');
   const privacy=this.cameraAi(c.id).zones.filter(z=>z.type==='privacy');
   if(asset.type==='jpg'){
    if(asset.bytes>800_000)throw Error('Ảnh gốc vượt giới hạn phân tích.');
    const image=decode(await readFile(asset.path),{useTArray:true,maxMemoryUsageInMB:32,maxResolutionInMP:4});
    for(let y=0;y<image.height;y++)for(let x=0;x<image.width;x++){
     if(privacy.some(z=>inside(x/image.width,y/image.height,z.rect)))image.data.fill(0,(y*image.width+x)*4,(y*image.width+x)*4+3);
    }
    return encode(image,77).data;
   }
   const release=await this.temps.reserve(9_000_000);
   const id=randomUUID();
   try{
    const meta=await probeVideo(this.media,asset.path);
    const start=Math.min(Math.max(0,meta.duration-10),Math.max(0,this.prefs.settings().pre-3));
    const filters=[...privacy.map(z=>'drawbox=x=iw*'+z.rect.x+':y=ih*'+z.rect.y+':w=iw*'+z.rect.w+':h=ih*'+z.rect.h+':color=black:t=fill'),'scale=w=min(iw\\,640):h=-2','fps=8'];
    const path=join(await this.temps.rootPath(),id+'.mp4');
    const result=await run(this.media.ffmpeg,['-nostdin','-v','error','-ss',String(start),'-i',asset.path,'-t','10','-map','0:v:0','-an','-sn','-dn',
      '-vf',filters.join(','),'-c:v','libopenh264','-b:v','700k','-threads','1','-movflags','+faststart','-fs','7800000','-n',path],11000,signal);
    if(!result.ok)throw Error('Chưa tạo được clip Gemini tắt âm thanh.');
    const validated=await probeVideo(this.media,path,true);
    if(validated.audio||validated.bytes>8_000_000)throw Error('Clip Gemini không đạt yêu cầu an toàn.');
    return await readFile(path);
   }finally{await this.temps.unlink(id+'.mp4').catch(()=>{});release();}
  }finally{held();}
 }
 private async saveImage(c:Camera,frame:Buffer,eventId:string,time:number,temporary=false) {
  const image=this.encodeImage(c,frame);
  const release=temporary?await this.temps.reserve(image.length):()=>{};
  const id=randomUUID();
  try{
   const root=temporary?await this.temps.rootPath():await this.outputRoot(),path=join(root,id+'.jpg');
   await writeFile(path,image,{flag:'wx'});
   const asset:EventMedia={id,eventId,cameraId:c.id,type:'jpg',path,root,bytes:image.length,time};
   if(temporary)this.temps.register(asset);else this.prefs.addMedia(asset);
   return asset;
  }catch(error){if(temporary)await this.temps.unlink(id+'.jpg').catch(()=>{});throw error;}finally{release();}

 }

 private async reviewClip(camera:Camera,event:Alert,asset:EventMedia,started:number,duration:number){
  const config=this.cameraAi(camera.id);
  const evidence=(JSON.parse(event.data) as {evidence?:Evidence}).evidence;
  if(this.closing||!started||config.level==='off'||event.state==='Báo động nhầm'||
     !this.mediaAlerts(config,'mp4')||!config.notify.includes(event.kind)||this.clipReviewCount>=12)return;
  this.temps.note(event.id,camera.id,'mp4','Clip đã lưu · AI đang xác minh lại',asset.bytes);
  this.clipReviewCount++;
  const job=this.clipReviewChain.then(async()=>{
   if(this.closing||Date.now()-event.start>300000)return;
   await safeAsset(asset);
   const input={ffmpeg:this.media.ffmpeg,path:asset.path,started,duration,
    frameTime:evidence?.frameTime||event.start,config,signal:this.clipReviewStop.signal};
   const proof=event.kind==='motion'?await verifyRecordedMotion(input):
    evidence?.box?await verifyRecordedPerson({...input,runtime:this.runtime,original:evidence.box}):undefined;
   const current=this.prefs.alert(event.id);
   if(!proof||!current||current.state==='Báo động nhầm'||verifiedEvent(current)||this.closing)return;
   this.prefs.db.prepare('UPDATE events SET data=? WHERE id=?').run(
    JSON.stringify({...JSON.parse(current.data),verification:proof,verificationSource:'clip'}),current.id);
  });
  this.clipReviewChain=job.catch(()=>{});
  try{await job;}catch{/* Preserve the completed clip when local verification is unavailable. */}
  finally{this.clipReviewCount--;}
 }
 private hasTempClip(id:string){const note=this.temps.known(id,'mp4');return !!note&&(Number(note.bytes)>0||note.state==='Đang tạo clip');}
 private starting=new Set<string>();
 private finalizing=new Set<string>();
 private finishingEvents=new Set<string>();
 private async clip(c:Camera,event:Alert|undefined,time:number) {
  if(!event)return;
  const permanent=this.recording(c)&&!this.liveStorage.low;
  if(!permanent&&!this.videoAlerts(c,this.cameraAi(c.id)))return;
  if(!this.rings.get(c.id)?.available||this.starting.has(c.id)||this.finalizing.has(c.id)){
   const pending=this.clipWaiting.get(c.id)||new Map<string,{event:Alert;time:number}>();
   if(pending.has(event.id))return;
   if(pending.size>=8){this.failClip(event,'Hàng đợi clip của kênh đã đầy.');return;}
   pending.set(event.id,{event,time});this.clipWaiting.set(c.id,pending);
   this.temps.note(event.id,c.id,'mp4','Đang chờ bộ đệm hoặc lượt tạo clip của kênh.');
   return;
  }
  const seconds=this.prefs.telegram().clipSeconds;
  const preLimit=Math.min(this.temps.prefs().preSeconds,Math.max(1,seconds-2));
  const clipPost=permanent?this.prefs.settings().post:Math.max(2,seconds-preLimit);
  if(this.rings.get(c.id)?.extend(clipPost)){this.clipGroup.get(c.id)?.add(event.id);return;}
  this.starting.add(c.id);
  let release=()=>{},retained=false;
  try{
   const id=randomUUID();
   if(!permanent)release=await this.temps.reserve(80_000_000);
   const root=permanent?await this.outputRoot():await this.temps.rootPath(),path=join(root,id+'.mp4'),temp=join(root,id+'.partial');
   const pre=permanent?this.prefs.settings().pre:preLimit,ring=this.rings.get(c.id);
   if(!ring){this.failClip(event,'Bộ đệm của kênh đã ngừng.');return;}
   if(permanent)rememberAsset(this.store,id,{cameraId:c.id,eventId:event.id,root,time});
   this.temps.note(event.id,c.id,'mp4','Đang tạo clip');
   const group=new Set([event.id]);
      const meta=JSON.parse(event.data) as {evidence?:{frameTime?:number}};
   const anchor=meta.evidence?.frameTime||time;
   const opened=ring.trigger(temp,pre,clipPost,async (input,started)=>{
    if(this.clipGroup.get(c.id)===group)this.clipGroup.delete(c.id);
    this.finalizing.add(c.id);for(const key of group)this.finishingEvents.add(key);
    const encoded=join(root,id+'.finalizing.mp4');
    try{
    const zones=this.cameraAi(c.id).zones.filter(z=>z.type==='privacy');
    const lens=c.lensCrop,filters:string[]=[];
    if(lens) filters.push('crop=trunc(iw*'+lens.w+'/2)*2:trunc(ih*'+lens.h+'/2)*2:trunc(iw*'+lens.x+'/2)*2:trunc(ih*'+lens.y+'/2)*2');
    for(const z of zones)filters.push('drawbox=x=iw*'+z.rect.x+':y=ih*'+z.rect.y+':w=iw*'+z.rect.w+':h=ih*'+z.rect.h+':color=black:t=fill');
    const video=filters.length||!permanent?[...(filters.length?['-vf',filters.join(',')]:[]),'-c:v','libopenh264','-threads','2','-b:v','2M']:['-c:v','copy'];
    const result=await run(this.media.ffmpeg,['-hide_banner','-nostdin','-v','error','-i',input,'-map','0:v:0','-map','0:a:0?',...video,
      '-c:a',permanent?'copy':'aac','-avoid_negative_ts','make_zero','-movflags','+faststart',...(!permanent?['-t',String(seconds),'-fs','44000000']:[]),'-n',encoded],45000);
    if(!result.ok)throw Error('Không hoàn tất video sự kiện.');
    const validated=await probeVideo(this.media,encoded,true);
    await rename(encoded,path);
    const asset:EventMedia={id,eventId:event.id,cameraId:c.id,type:'mp4',path,root,bytes:validated.bytes,time};
    if(permanent){
     this.prefs.addMedia(asset);
     for(const alias of group)if(alias!==event.id)this.prefs.linkClip(alias,asset);
    }
    await unlink(input).catch(()=>{});
    if(started){
     const remember=this.prefs.db.prepare("UPDATE events SET data=json_set(data,'$.clip',json_object('id',?,'started',?)) WHERE id=?");
     for(const key of group)remember.run(asset.id,started,key);
    }
    const candidates=()=>[...group].map(key=>this.prefs.alert(key)).filter((value):value is Alert=>!!value)
      .filter(value=>value.state!=='Báo động nhầm'&&this.prefs.ai(value.cameraId).notify.includes(value.kind))
      .sort((a,b)=>Number(verifiedEvent(b))-Number(verifiedEvent(a))||Number(b.severity==='Emergency')-Number(a.severity==='Emergency')||
       Number(a.kind==='motion')-Number(b.kind==='motion'));
    let eligible=candidates();
    for(const kind of ['person','motion']){
     if(eligible.some(verifiedEvent))break;
     const pending=eligible.find(item=>item.kind===kind);
     if(!pending)continue;
     await this.reviewClip(c,pending,asset,started,validated.duration);
     eligible=candidates();
    }
    const selected=eligible[0]||this.prefs.alert(event.id)||event;
    const output=permanent?asset:{...asset,eventId:selected.id};
    if(!permanent)this.temps.register(output);
    if(this.hybrid)for(const key of group){
     const owned=this.prefs.alert(key);
     if(owned)this.hybrid.attach(owned,output,()=>this.temps.pin(output.id));
    }
    for(const member of group){
     const item=this.prefs.alert(member);
     if(!item)continue;
     const configured=this.prefs.ai(c.id).notify.includes(item.kind);
     const state=!configured?'Clip đã lưu · loại sự kiện chưa bật gửi':!verifiedEvent(item)?'Clip đã lưu · AI chưa đủ bằng chứng để gửi':
      item.id!==selected.id?'Đã gộp với cảnh báo cùng clip':'Clip đã xác minh · sẵn sàng';
     this.temps.note(member,c.id,'mp4',state,validated.bytes);
    }
    if(!this.closing)this.deliver(selected,output);
    }catch{
     await unlink(encoded).catch(()=>{});
     if(!permanent)await unlink(path).catch(()=>{});
     for(const key of group){const item=this.prefs.alert(key);if(item)this.failClip(item,'FFmpeg hoặc bộ kiểm tra không hoàn tất MP4.');}
     if(permanent&&!this.closing){const error=this.prefs.event(c.id,c.name,'recording',Date.now(),'High');this.deliver(error);}
    }finally{await unlink(input).catch(()=>{});release();this.finalizing.delete(c.id);for(const key of group)this.finishingEvents.delete(key);}
   },anchor,()=>{release();if(this.clipGroup.get(c.id)===group)this.clipGroup.delete(c.id);for(const key of group){const item=this.prefs.alert(key);if(item)this.failClip(item,'Không ghi được dữ liệu video vào tệp tạm.');}},!permanent);
   if(opened){retained=true;this.clipGroup.set(c.id,group);}
   else this.failClip(event,'Luồng video dừng trước khi mở tệp MP4.');
  } finally {if(!retained)release();this.starting.delete(c.id);}
 }
 private async housekeep() {
  const wasLow=this.liveStorage.low;
  await this.disk();
  if(this.liveStorage.low&&!wasLow&&this.store.settings().root){
   const e=this.prefs.event('','Ổ lưu','storage',Date.now(),'High');this.deliver(e);
  }
  const settings=this.prefs.settings(),now=Date.now(),rows=this.prefs.db.prepare('SELECT m.*,e.protected,e.severity FROM event_media m LEFT JOIN events e ON e.id=m.eventId ORDER BY m.time ASC LIMIT 500').all() as (EventMedia&{protected:number;severity:string})[];
  const totals=this.prefs.db.prepare('SELECT (SELECT COALESCE(SUM(bytes),0) FROM recordings)+(SELECT COALESCE(SUM(bytes),0) FROM event_media) AS bytes').get();
  let bytes=Number(totals?.bytes||0),max=this.store.settings().maxGb*1024**3;
  for(const media of rows) {
   const days=media.severity==='Emergency'?settings.emergencyDays:media.eventId?settings.eventDays:settings.snapshotDays;
   if(media.protected||(!this.liveStorage.low&&bytes<=max&&now-media.time<days*86400000))continue;
   if(this.temps.inUse(media.id))continue;
   try{await safeAsset(media);await unlink(media.path);this.prefs.db.prepare('DELETE FROM event_media WHERE id=?').run(media.id);bytes-=media.bytes;}
   catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')try{await realpath(media.root);this.prefs.db.prepare('DELETE FROM event_media WHERE id=?').run(media.id);}catch{}}
  }
 }
 async stop() {
  this.closing=true;clearInterval(this.cycle);clearInterval(this.sampleCycle);clearTimeout(this.workerWatchdog);
  this.clipReviewStop.abort();
  for(const state of this.frames.values())state.job?.kill();
  await Promise.allSettled([this.worker?.terminate(),...[...this.rings.values()].map(ring=>ring.stop())]);
 }
}
