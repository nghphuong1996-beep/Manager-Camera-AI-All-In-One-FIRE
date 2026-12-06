export type MotionRegion=(x:number,y:number)=>boolean;
type MotionOptions={sensitivity:number;inside:MotionRegion;adaptive?:boolean};
export function motionZone(zones:{type:string;rect:{x:number;y:number;w:number;h:number};start:string;end:string}[],at:number):MotionRegion{
 const now=new Date(at),minute=now.getHours()*60+now.getMinutes();
 const mins=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3));
 const active=zones.filter(zone=>{
  if(zone.type==='privacy')return true;
  const a=mins(zone.start),b=mins(zone.end);
  return a===b||(a<b?a<=minute&&minute<b:a<=minute||minute<b);
 });
 const excluded=active.filter(zone=>zone.type==='ignore'||zone.type==='privacy');
 const included=active.filter(zone=>zone.type==='include');
 const inside=(x:number,y:number,r:typeof zones[number]['rect'])=>x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h;
 return (x,y)=>!excluded.some(z=>inside(x,y,z.rect))&&(!included.length||included.some(z=>inside(x,y,z.rect)));
}
export class SmartMotion {
 private background?:Float32Array;
 private previous?:Float32Array;
 private noise=0;
 constructor(private readonly w=80,private readonly h=45){}
 update(rgb:Uint8Array,width:number,height:number,options:MotionOptions){
  const {w,h}=this,amount=w*h,values=new Float32Array(amount),active=new Uint8Array(amount);
  let total=0,square=0,count=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const i=y*w+x,p=(Math.floor((y+.5)*height/h)*width+Math.floor((x+.5)*width/w))*3;
   const gray=values[i]=.30*rgb[p]+.59*rgb[p+1]+.11*rgb[p+2];
   if(!options.inside((x+.5)/w,(y+.5)/h))continue;
   active[i]=1;total+=gray;square+=gray*gray;count++;
  }
  const luma=total/Math.max(1,count),contrast=Math.sqrt(Math.max(0,square/Math.max(1,count)-luma*luma));
  const background=this.background,previous=this.previous;
  this.previous=values;
  if(!count){this.background=values.slice();return {change:0,activity:0,luma,contrast,global:false,shift:false};}
  if(!background||!previous){this.background=values.slice();return {change:0,activity:0,luma,contrast,global:false,shift:false};}
  const deltas=new Uint16Array(511);
  for(let i=0;i<amount;i++)if(active[i])deltas[255+Math.round(values[i]-background[i])]++;
  let exposure=0,seen=0;
  for(let i=0;i<deltas.length;i++){
   seen+=deltas[i];if(seen>=count/2){exposure=i-255;break;}
  }
  const threshold=11+(100-options.sensitivity)*.36+(options.adaptive===false?0:Math.min(6,this.noise*1.2));
  const changed=new Uint8Array(amount);
  const moving=new Uint8Array(amount);
  let residual=0,raw=0;
  for(let i=0;i<amount;i++)if(active[i]){
   const diff=Math.abs(values[i]-background[i]-exposure);
   residual+=Math.min(diff,threshold);
   if(diff>threshold){changed[i]=1;raw++;}
   if(Math.abs(values[i]-previous[i])>threshold*1.25)moving[i]=1;
  }
  const fraction=raw/Math.max(1,count),global=Math.abs(exposure)>24&&fraction<.22;
  let shift=false;
  if(fraction>.21&&contrast>16){
   const score=(dx:number,dy:number)=>{
    let error=0,used=0;
    for(let y=3;y<h-3;y+=2)for(let x=3;x<w-3;x+=2){
     const i=y*w+x;
     if(!active[i]||!active[(y+dy)*w+x+dx])continue;
     error+=Math.min(50,Math.abs(values[i]-previous[(y+dy)*w+x+dx]));
     used++;
    }
    return used>20?error/used:Infinity;
   };
   const still=score(0,0);
   if(still>7)for(const [dx,dy] of [[-2,0],[2,0],[0,-2],[0,2],[-1,-1],[1,1],[-1,1],[1,-1],[1,0],[-1,0],[0,1],[0,-1]]){
    if(score(dx,dy)<still*.52){shift=true;break;}
   }
  }
  if(!global&&!shift&&fraction<.08)this.noise=.96*this.noise+.04*residual/Math.max(1,count);
  if(shift)background.set(values);
  let connected=0,activeMotion=0,allMotion=0;
  for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
   const i=y*w+x;
   if(moving[i])allMotion++;
   if(changed[i]&&changed[i-1]+changed[i+1]+changed[i-w]+changed[i+w]>=2){
    connected++;
    if(moving[i]&&moving[i-1]+moving[i+1]+moving[i-w]+moving[i+w]>=2)activeMotion++;
   }
  }
  if(!shift)for(let i=0;i<amount;i++){
   const delta=values[i]-background[i];
   background[i]+=delta*(global?.27:changed[i]?.023:.075);
  }
  const activity=global||shift||allMotion/count>.28?0:activeMotion/count*100;
  return {change:shift||global?0:connected/count*100,activity,luma,contrast,global,shift};
 }
}

export type FallState={at:number;y:number;standing:number;transition:number;prone:number;steady:number};
export function fallStep(previous:FallState|undefined,at:number,y:number,tilt:number|undefined,wide:boolean,confirmMs:number,stillMs:number){
 const state=previous&&at-previous.at<=5000?{...previous}:{at,y,standing:0,transition:0,prone:0,steady:at};
 const fell=tilt!==undefined&&tilt>=62&&wide;
 if(tilt!==undefined&&tilt<32){
  state.standing=at;state.transition=0;state.prone=0;
 }else if(fell&&state.standing&&at-state.standing<=3500&&!state.transition&&y-state.y>.035){
  state.transition=at;state.prone=at;state.steady=at;
 }else if(state.transition&&(!fell||at-state.transition>Math.max(18000,stillMs+confirmMs+3000))){
  state.transition=0;state.prone=0;
 }
 if(Math.abs(y-state.y)>.025)state.steady=at;
 const suspicious=fell&&!!state.prone&&at-state.prone>=confirmMs&&at-state.steady>=stillMs;
 if(suspicious){state.transition=0;state.prone=0;state.standing=0;}
 state.at=at;state.y=y;
 return {state,suspicious};
}
