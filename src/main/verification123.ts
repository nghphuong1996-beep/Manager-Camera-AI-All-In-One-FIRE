import type {Box} from './ai-worker';

type Pose={box:Box;quality:number;tilt:number;skeleton?:number};
type Track={id:string;box:Box};
type Candidate={box:Box;hits:number;last:number};
type PoseHistory=Candidate&{first:Box;mobile:boolean;strong:number};
export type LocalVerification={version:1;method:'pose'|'object'|'scene'|'motion';at:number;label:string;frames:number;confidence?:number};

export function localMotion(frame:{change:number;activity:number},minArea:number){
 return frame.change>=minArea&&frame.activity>=Math.max(.22,Math.min(1.4,minArea*.12));
}

export class MotionVerification {
 private first=0;
 private last=0;
 private hits=0;
 update(at:number,observed:boolean,duration:number) {
  if(!observed||at-this.last>4500){this.first=0;this.last=0;this.hits=0;}
  if(!observed||at<=this.last)return;
  this.first||=at;
  this.last=at;
  if(++this.hits>=3&&at-this.first>=Math.max(1200,duration))return {
   version:1,method:'motion',at,label:'motion',frames:this.hits
  } satisfies LocalVerification;
 }
}
const overlap=(a:Box,b:Box)=>{
 const area=Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
 return area/Math.max(.00001,a.w*a.h+b.w*b.h-area);
};

type Crossing={first:Box;box:Box;start:number;at:number;hits:number;poses:number;strong:boolean;anchored:boolean;dx:number;dy:number};
const center=(box:Box)=>({x:box.x+box.w/2,y:box.y+box.h/2});

// A tracked person can cross more than one detection box between two successive frames.
export class CrossingPersonVerification {
 private tracks:Crossing[]=[];
 clear(){this.tracks=[];}
 update(at:number,boxes:Box[],pose:Pose|undefined,anchored:(box:Box)=>boolean){
  const available=this.tracks.filter(track=>at>track.at&&at-track.at<=510);
  const updated:Crossing[]=[];
  for(const box of boxes){
   const point=center(box);
   const match=available.map((track,index)=>{
    const previous=center(track.box),dx=point.x-previous.x,dy=point.y-previous.y;
    const distance=Math.hypot(dx,dy);
    const predicted=Math.hypot(dx-track.dx,dy-track.dy);
    return {track,index,dx,dy,distance,predicted,score:track.hits>1?predicted:distance};
   }).filter(item=>item.distance<=.26&&Math.abs(item.dy)<.08&&box.h/item.track.box.h>=.68&&box.h/item.track.box.h<=1.48&&
    (item.track.hits<2||item.predicted<.095&&item.dx*item.track.dx>=0))
    .sort((a,b)=>a.score-b.score)[0];
   const prior=match?.track;
   if(match)available.splice(match.index,1);
   const measured=!!pose&&overlap(pose.box,box)>.55&&pose.quality>=.88&&(pose.skeleton||0)>=1;
   const strong=measured&&(pose?.skeleton||0)>=2;
   const track:Crossing={first:prior?.first||box,box,start:prior?.start||at,at,hits:(prior?.hits||0)+1,
    poses:(prior?.poses||0)+Number(measured),strong:!!prior?.strong||strong,anchored:!!prior?.anchored||anchored(box),
    dx:match?.dx||0,dy:match?.dy||0};
   updated.push(track);
   if(track.hits>=4&&at-track.start>=650&&track.poses>=2&&track.strong&&track.anchored&&
      Math.abs(point.x-center(track.first).x)>=Math.max(.06,track.first.w)){
    this.tracks=updated;return {version:1,method:'pose',label:'person',at,frames:track.hits,confidence:box.score} satisfies LocalVerification;
   }
  }
  this.tracks=[...updated,...available].slice(0,12);
 }
}

export class LocalVerificationHistory {
 constructor(private stationary=false){}
 private poses=new Map<string,PoseHistory>();
 private objects:Candidate[]=[];
 clear(){this.poses.clear();this.objects=[];}
 update(at:number,people:Track[],boxes:Box[],pose?:Pose){
  for(const [id,seen] of this.poses)if(at-seen.last>5000)this.poses.delete(id);
  if(pose&&pose.quality>=.7){
   const match=people.map(track=>({track,match:overlap(track.box,pose.box)})).sort((a,b)=>b.match-a.match)[0];
   if(match&&match.match>=.58){
    const id=match.track.id,prior=this.poses.get(id);
    if(!prior||at>prior.last){
     const same=prior&&at-prior.last<=4200?prior:undefined;
     const first=same?.first||pose.box,box=pose.box;
     const dx=box.x+box.w/2-first.x-first.w/2,dy=box.y+box.h/2-first.y-first.h/2;
     const moved=Math.hypot(dx,dy)>=Math.max(.019,Math.min(.045,first.h*.13));
      const distinct=pose.quality>=.88&&(pose.skeleton||0)>=2;
     this.poses.set(id,{first,box,hits:(same?.hits||0)+1,last:at,mobile:!!same?.mobile||moved,strong:distinct?(same?.strong||0)+1:0});
    }
   }
  }
  const available=this.objects.filter(item=>at-item.last<=4000);
  this.objects=[];
  for(const box of boxes.filter(x=>x.label!=='person'&&x.score>=.66&&x.w*x.h>=.0025)){
   const match=available.findIndex(item=>box.label===item.box.label&&overlap(item.box,box)>=.36);
   const prior=match>=0?available.splice(match,1)[0]:undefined;
   this.objects.push({box,hits:(prior?.hits||0)+1,last:at});
  }
 }
 person(id:string,box:Box,at:number):LocalVerification|undefined{
  const item=this.poses.get(id);
  if(!item||(!item.mobile&&!(this.stationary&&item.strong>=3))||item.hits<2||at-item.last>3000||overlap(item.box,box)<.32)return;
  return {version:1,method:'pose',label:'person',at,frames:item.hits,confidence:box.score};
 }
 object(box:Box,at:number):LocalVerification|undefined{
  const item=this.objects.find(o=>o.hits>=3&&o.last===at&&o.box===box);
  if(item)return {version:1,method:'object',label:box.label,at,frames:item.hits,confidence:box.score};
 }
}

