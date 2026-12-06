import { parentPort } from 'node:worker_threads';
import { InferenceSession, Tensor, listSupportedBackends } from 'onnxruntime-node';
import { AiConfig } from './security-store';
import {motionZone,SmartMotion} from './smart-motion120';

export type Box={x:number;y:number;w:number;h:number;label:string;score:number};
type Task={id:string;data:Uint8Array;width:number;height:number;config:AiConfig;model:string;poseModel?:string;detect:boolean;verify?:boolean;at:number;adaptive?:boolean;poseTarget?:Box};
const backgrounds=new Map<string,SmartMotion>();
const classes:Record<number,string>={0:'person',1:'bicycle',2:'car',3:'motorcycle',15:'cat',16:'dog'};
const side=416;
const anchors:[number,number,number][]=[];
for(const stride of [8,16,32])for(let y=0;y<side/stride;y++)for(let x=0;x<side/stride;x++)anchors.push([x,y,stride]);
let session:Promise<InferenceSession>|undefined;
let provider='cpu';
function getModel(model:string) {
 if(!session) session=(async()=>{
  if(listSupportedBackends().some(item=>item.name==='dml'&&item.bundled)) {
   try {
    const accelerated=await InferenceSession.create(model,{executionProviders:['dml'],enableMemPattern:false,executionMode:'sequential'});
    provider='dml';return accelerated;
   } catch { /* DirectML is optional on this Windows host. */ }
  }
  provider='cpu';
  return InferenceSession.create(model,{executionProviders:['cpu'],intraOpNumThreads:2,interOpNumThreads:1});
 })().catch(error=>{session=undefined;throw error;});
 return session;
}
function motion(task:Task) {
 let detector=backgrounds.get(task.id);
 if(!detector){detector=new SmartMotion();backgrounds.set(task.id,detector);}
 return detector.update(task.data,task.width,task.height,{sensitivity:task.config.sensitivity,adaptive:task.adaptive,
  inside:motionZone(task.config.zones,task.at)});
}
function iou(a:Box,b:Box) {
 const area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
 return area/Math.max(.00001,a.w*a.h+b.w*b.h-area);
}
export function clipDetection(cx:number,cy:number,width:number,height:number){
 if(![cx,cy,width,height].every(Number.isFinite)||width<=0||height<=0)return;
 const x=Math.max(0,cx-width/2),y=Math.max(0,cy-height/2);
 const w=Math.min(1,cx+width/2)-x,h=Math.min(1,cy+height/2)-y;
 if(w>0&&h>0)return {x,y,w,h};
}
async function objects(task:Task) {
 const net=await getModel(task.model),pixels=side*side,input=new Float32Array(pixels*3).fill(114);
 const scale=Math.min(side/task.width,side/task.height),w=Math.floor(task.width*scale),h=Math.floor(task.height*scale);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const src=(Math.floor(y/scale)*task.width+Math.floor(x/scale))*3,dst=y*side+x;
  input[dst]=task.data[src+2];input[dst+pixels]=task.data[src+1];input[dst+pixels*2]=task.data[src];
 }
 let outputs;
 const tensor=new Tensor('float32',input,[1,3,side,side]);
 try {outputs=await net.run({[net.inputNames[0]]:tensor});}
 catch(error) {
  if(provider!=='dml')throw error;
  provider='cpu';session=InferenceSession.create(task.model,{executionProviders:['cpu'],intraOpNumThreads:2});
  const cpu=await session;outputs=await cpu.run({[cpu.inputNames[0]]:tensor});
 }
 const data=outputs[Object.keys(outputs)[0]].data as Float32Array, raw:Box[]=[];
 const inZone=motionZone(task.config.zones,task.at);
 if(data.length!==anchors.length*85)return raw;
 for(let index=0;index<anchors.length;index++){
  const off=index*85,obj=data[off+4];
  if(!Number.isFinite(obj)||obj<task.config.confidence)continue;
  const [gx,gy,stride]=anchors[index],cx=(data[off]+gx)*stride/w,cy=(data[off+1]+gy)*stride/h;
  if(!Number.isFinite(cx)||!Number.isFinite(cy)||cx<0||cx>1||cy<0||cy>1||!inZone(cx,cy))continue;
  const bw=Math.exp(data[off+2])*stride/w,bh=Math.exp(data[off+3])*stride/h;
  const bounds=clipDetection(cx,cy,bw,bh);
  if(!bounds)continue;
  for(const key of Object.keys(classes)){
   const label=classes[Number(key)];
   if(!task.config.classes.includes(label)&&!(task.config.fall&&label==='person'))continue;
   const score=obj*data[off+5+Number(key)];if(!Number.isFinite(score)||score<task.config.confidence)continue;
   raw.push({...bounds,score,label});
  }
 }
 const selected:Box[]=[];
 for(const box of raw.sort((a,b)=>b.score-a.score).slice(0,200)) {
  if(!selected.some(other=>other.label===box.label&&iou(other,box)>.45))selected.push(box);
  if(selected.length>=40)break;
 }
 return selected;
}
let poseSession:Promise<InferenceSession>|undefined;
async function pose(task:Task,person:Box) {
 if(!task.poseModel)return;
 poseSession??=InferenceSession.create(task.poseModel,{executionProviders:['cpu'],intraOpNumThreads:1,interOpNumThreads:1});
 const engine=await poseSession, side=256, pixels=new Float32Array(side*side*3);
 const width=Math.max(person.w*task.width,person.h*task.height)*1.2;
 const x0=(person.x+person.w/2)*task.width-width/2,y0=(person.y+person.h/2)*task.height-width/2;
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  const sx=Math.floor(x0+x*width/side),sy=Math.floor(y0+y*width/side);
  if(sx<0||sy<0||sx>=task.width||sy>=task.height)continue;
  const source=(sy*task.width+sx)*3, target=(y*side+x)*3;
  for(let c=0;c<3;c++)pixels[target+c]=task.data[source+c]/255;
 }
 const result=await engine.run({[engine.inputNames[0]]:new Tensor('float32',pixels,[1,side,side,3])});
 const confidence=Number(result[engine.outputNames[1]].data[0]);
 if(!Number.isFinite(confidence)||confidence<.55)return;
 const landmark=result[engine.outputNames[0]].data as Float32Array;
 const sigmoid=(x:number)=>1/(1+Math.exp(-x));
 const visible=(i:number,limit:number)=>[...landmark.subarray(i*5,i*5+5)].every(Number.isFinite)&&
  sigmoid(landmark[i*5+3])>=limit&&sigmoid(landmark[i*5+4])>=limit;
 if([11,12,23,24].some(i=>!visible(i,.45)))return;
 const sx=(landmark[11*5]+landmark[12*5])/2,sy=(landmark[11*5+1]+landmark[12*5+1])/2;
 const hx=(landmark[23*5]+landmark[24*5])/2,hy=(landmark[23*5+1]+landmark[24*5+1])/2;
 const span=Math.hypot(hx-sx,hy-sy);
 if(span<12)return;
 const skeleton=[[11,13,15],[12,14,16],[23,25,27],[24,26,28]].filter(limb=>limb.every(i=>visible(i,.72))&&
  limb.slice(1).every((joint,index)=>{
   const start=limb[index],length=Math.hypot(landmark[joint*5]-landmark[start*5],landmark[joint*5+1]-landmark[start*5+1]);
   return length>=span*.17&&length<=span*2.1;
  })).length;
 return {tilt:Math.atan2(Math.abs(hx-sx),Math.abs(hy-sy))*180/Math.PI,quality:confidence,skeleton};
}
parentPort?.on('message',async(task:Task|{drop:string})=>{
 if('drop' in task){backgrounds.delete(task.drop);return;}
 const start=performance.now();
 const pixel=motion(task);
 let boxes:Box[]=[],failure='';
 if(task.detect){try{boxes=await objects(task);}catch{failure='Không chạy được mô hình ONNX trên máy này.';}}
 const target=task.poseTarget;
 const person=target?boxes.filter(box=>box.label==='person')
  .map(box=>({box,overlap:iou(box,target)})).filter(item=>item.overlap>.08).sort((a,b)=>b.overlap-a.overlap)[0]?.box:
  boxes.find(box=>box.label==='person');
 let body;
 if((task.config.fall||task.verify)&&person){try{const estimate=await pose(task,person);if(estimate)body={...estimate,box:person};}catch{failure='Không chạy được mô hình tư thế.';}}
 parentPort?.postMessage({id:task.id,at:task.at,...pixel,boxes,body,provider,elapsed:Math.round(performance.now()-start),failure});
});

