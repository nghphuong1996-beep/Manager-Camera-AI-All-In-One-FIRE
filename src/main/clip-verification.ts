import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { Box } from './ai-worker';
import type {Crop} from './model';
import { PersonTracks } from './person114';
import type { AiConfig } from './security-store';
import { CrossingPersonVerification,LocalVerificationHistory, localMotion, MotionVerification } from './verification123';
import {motionZone,SmartMotion} from './smart-motion120';

type Frame = {boxes:Box[];body?:{box:Box;quality:number;tilt:number;skeleton?:number};shift:boolean;failure?:string};
const width=416,height=234,frameBytes=width*height*3,fps=2,windowSeconds=29;
const ffmpeg=promisify(execFile);
type ReviewInput={ffmpeg:string;path:string;started:number;frameTime:number;duration:number;config:AiConfig;signal?:AbortSignal};
type PersonReviewInput=ReviewInput&{runtime:string;original:Box;targeted?:boolean};

export function refinePersonArea(box:Box):Crop|undefined{
 if(![box.x,box.y,box.h,box.w].every(Number.isFinite)||box.w<=0||box.h<=0)return;
 const side=Math.min(.75,Math.max(.42,3.1*Math.max(box.h,box.w)));
 return {x:Math.max(0,Math.min(1-side,box.x+box.w/2-side/2)),y:Math.max(0,Math.min(1-side,box.y+box.h/2-side/2)),w:side,h:side};
}

function reframe(rect:Crop,area:Crop):Crop|undefined{
 const x=Math.max(area.x,rect.x),y=Math.max(area.y,rect.y);
 const w=Math.min(area.x+area.w,rect.x+rect.w)-x,h=Math.min(area.y+area.h,rect.y+rect.h)-y;
 if(w>0&&h>0)return {x:(x-area.x)/area.w,y:(y-area.y)/area.h,w:w/area.w,h:h/area.h};
}

export function matchesPersonArea(box:Box,original:Box) {
 const size=box.w*box.h/(original.w*original.h);
 return box.label==='person'&&size>=.3&&size<=3.3&&
  Math.abs(box.x+box.w/2-original.x-original.w/2)<=Math.min(.14,Math.max(.05,original.w*.8))&&
  Math.abs(box.y+box.h/2-original.y-original.h/2)<=Math.min(.18,Math.max(.065,original.h*.5));
}

async function readFrames(input:ReviewInput,signal:AbortSignal,area?:Crop){
 const {path,started,frameTime,duration}=input;
 const offset=(frameTime-started)/1000;
 if(!Number.isFinite(offset)||offset< -3||offset>duration+3)return;
 const from=Math.max(0,Math.floor(offset-(area?7:18)));
 const rate=area?4:fps, count=area?60:windowSeconds*fps;
 const crop=area?`crop=trunc(iw*${area.w}/2)*2:trunc(ih*${area.h}/2)*2:trunc(iw*${area.x}/2)*2:trunc(ih*${area.y}/2)*2,`:'';
 const {stdout}=await ffmpeg(input.ffmpeg,['-nostdin','-v','error','-ss',String(from),'-threads','2','-i',path,
  '-map','0:v:0','-an','-sn','-dn','-vf',`fps=${rate},${crop}scale=${width}:${height}`,'-frames:v',String(count),
  '-pix_fmt','rgb24','-threads','1','-f','rawvideo','pipe:1'],{signal,windowsHide:true,encoding:'buffer',maxBuffer:frameBytes*(count+1)});
 signal.throwIfAborted();
 return {frames:stdout,from,rate};
}

export async function verifyRecordedMotion(input:ReviewInput){
 const signal=input.signal?AbortSignal.any([input.signal,AbortSignal.timeout(10000)]):AbortSignal.timeout(10000);
 const source=await readFrames(input,signal);
 if(!source)return;
 const motion=new SmartMotion(),verify=new MotionVerification(),{started,frameTime,config}=input;
 for(let n=0;n<Math.floor(source.frames.length/frameBytes);n++){
  const at=started+Math.round((source.from+n/fps)*1000);
  if(at>frameTime+14000)break;
  const rgb=source.frames.subarray(n*frameBytes,(n+1)*frameBytes);
  const frame=motion.update(rgb,width,height,{sensitivity:config.sensitivity,inside:motionZone(config.zones,at)});
  const proof=verify.update(at,localMotion(frame,config.minArea),config.minDuration*1000);
  if(proof&&at>=frameTime-6000)return proof;
 }
}

export async function verifyRecordedPerson(input:PersonReviewInput) {
 const primary=await checkPersonFrames(input);
 if(primary||input.targeted===false||input.signal?.aborted)return primary;
 const area=refinePersonArea(input.original);
 if(!area||!motionZone(input.config.zones,input.frameTime)(input.original.x+input.original.w/2,input.original.y+input.original.h/2))return;
 return checkPersonFrames(input,area);
}

async function checkPersonFrames(input:PersonReviewInput,area?:Crop) {
 const {runtime,started,frameTime,original,config}=input;
 if(!original||original.w<=0||original.h<=0)return;
 const timeout=AbortSignal.timeout(area?14500:17000);
 const signal=input.signal?AbortSignal.any([input.signal,timeout]):timeout;
 const decoded=await readFrames(input,signal,area);
 if(!decoded)return;
 const {frames:stdout,from,rate}=decoded;
 const projected=area?reframe(original,area):original;
 if(!projected)return;
 const target:Box={...original,...projected};
 const zones=area?config.zones.flatMap(zone=>{const rect=reframe(zone.rect,area);return rect?[{...zone,rect}]:[];}):config.zones;
 const worker=new Worker(join(__dirname,'ai-worker.js'));
 const tracker=new PersonTracks(),review=new LocalVerificationHistory(true),crossing=area?new CrossingPersonVerification():undefined;
 const opt={...config,classes:['person'],zones};
 try {
  for(let n=0;n<Math.floor(stdout.length/frameBytes);n++){
   const at=started+Math.round((from+n/rate)*1000);
   const pixels=new Uint8Array(stdout.subarray(n*frameBytes,(n+1)*frameBytes));
   const frame=await new Promise<Frame>((resolve,reject)=>{
    const cleanup=()=>{worker.off('message',onMessage);worker.off('error',onError);worker.off('exit',onExit);signal.removeEventListener('abort',onAbort);};
    const onMessage=(result:Frame)=>{cleanup();resolve(result);};
    const onError=(error:unknown)=>{cleanup();reject(error);};
    const onExit=()=>onError(Error('Worker xác minh video đã dừng.'));
    const onAbort=()=>onError(signal.reason);
    worker.once('message',onMessage);worker.once('error',onError);worker.once('exit',onExit);
    signal.addEventListener('abort',onAbort,{once:true});
    if(signal.aborted){onAbort();return;}
    try{
     worker.postMessage({id:'review',data:pixels,width,height,at,config:opt,adaptive:true,detect:true,verify:true,poseTarget:area?target:undefined,
      model:join(runtime,'yolox_nano.onnx'),poseModel:join(runtime,'pose_estimation_mediapipe_2023mar.onnx')});
    }catch(error){onError(error);}
   });
   if(frame.failure)throw Error(frame.failure);
   const toSource=(box:Box)=>area?{...box,x:area.x+box.x*area.w,y:area.y+box.y*area.h,w:box.w*area.w,h:box.h*area.h}:box;
   const boxes=frame.boxes.filter(box=>matchesPersonArea(toSource(box),original));
   const tracks=tracker.update(at,boxes,opt,frame.shift);
   if(frame.shift){review.clear();crossing?.clear();continue;}
   review.update(at,tracks,boxes,frame.body);
   const fast=area&&crossing?.update(at,frame.boxes.filter(box=>box.label==='person'&&box.score>=opt.personConfidence&&
    Math.abs(box.y+box.h/2-target.y-target.h/2)<=.17&&box.h>=target.h*.45&&box.h<=target.h*1.65),
    frame.body,box=>matchesPersonArea(toSource(box),original));
   if(at<frameTime-6000||at>frameTime+14000)continue;
   if(fast)return fast;
   for(const track of tracks){
    if(!track.confirmed)continue;
    const proof=review.person(track.id,track.box,at);
    if(proof)return proof;
   }
  }
 }finally{await worker.terminate();}
}
