import {randomUUID} from 'node:crypto';
import type {Box} from './ai-worker';

export type PersonOptions={personConfidence:number;personFrames:number;personLost:number;personMinArea:number;personSeconds:number};
export const personDefaults:PersonOptions={personConfidence:.65,personFrames:3,personLost:6,personMinArea:.003,personSeconds:.65};
type Track={id:string;box:Box;first:number;last:number;hits:number;confirmed:boolean;vx?:number;vy?:number};
const overlap=(a:Box,b:Box)=>{
 const area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
 return area/Math.max(.00001,a.w*a.h+b.w*b.h-area);
};
export class PersonTracks {
 private tracks:Track[]=[];
 private last=0;
 private period=350;
 clear(){this.tracks=[];this.last=0;this.period=350;}
 update(at:number,boxes:Box[],options:PersonOptions,suppressed=false){
  if(suppressed){this.clear();return [];}
  if(!Number.isFinite(at)||at<=this.last)return [];
  if(this.last)this.period=.75*this.period+.25*Math.min(3000,at-this.last);
  this.last=at;
  const gap=Math.max(800,Math.min(options.personLost*1000,3*this.period));
  this.tracks=this.tracks.filter(t=>at-t.last<=options.personLost*1000);
  const assigned=new Set<string>(), transitions:Track[]=[];
  for(const box of boxes.filter(b=>b.label==='person'&&b.score>=options.personConfidence&&b.w*b.h>=options.personMinArea)
   .sort((a,b)=>b.score-a.score).slice(0,12)){
   const track=this.tracks.filter(t=>!assigned.has(t.id)&&at-t.last<=gap)
    .map(t=>{
     const age=Math.min(900,at-t.last);
     const prediction={...t.box,x:t.box.x+(t.vx||0)*age,y:t.box.y+(t.vy||0)*age};
     return {t,match:Math.max(overlap(t.box,box),overlap(prediction,box)*.96)};
    }).filter(x=>x.match>=.28).sort((a,b)=>b.match-a.match)[0]?.t;
   const next=track||{id:randomUUID(),box,first:at,last:at,hits:0,confirmed:false};
   if(!track)this.tracks.push(next);
   assigned.add(next.id);
   const dt=at-next.last;
   if(dt>0){
    next.vx=.5*(next.vx||0)+.5*(box.x-next.box.x)/dt;
    next.vy=.5*(next.vy||0)+.5*(box.y-next.box.y)/dt;
   }
   next.last=at;next.box=box;next.hits++;
   if(!next.confirmed&&next.hits>=options.personFrames&&at-next.first>=options.personSeconds*1000)next.confirmed=true;
   transitions.push(next);
  }
  this.tracks=this.tracks.sort((a,b)=>b.last-a.last).slice(0,32);
  return transitions.map(t=>({...t}));
 }
}
