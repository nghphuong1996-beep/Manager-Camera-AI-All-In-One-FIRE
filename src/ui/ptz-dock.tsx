import {useEffect,useRef,useState,type PointerEvent,type ReactNode} from 'react';
import {GripHorizontal,X} from 'lucide-react';

type Position={left:number;top:number};
const clamp=(v:number,max:number)=>Math.max(8,Math.min(v,max-8));
function saved(key:string):Position|undefined{
 try{
  const value=JSON.parse(localStorage.getItem(key)||'null') as Position|null;
  if(value&&Number.isFinite(value.left)&&Number.isFinite(value.top))return value;
 }catch{/* Storage can be unavailable in temporary profiles. */}
}

export function PtzDock({scope,fullscreen,open,name,close,children}:{
 scope:string;fullscreen:boolean;open:boolean;name:string;close:()=>void;children:ReactNode;
}){
 const key='ptz-window-'+scope;
 const root=useRef<HTMLDivElement>(null);
 const drag=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null);
 const [position,setPosition]=useState(()=>saved(key));
 const positionRef=useRef(position);positionRef.current=position;
 function move(left:number,top:number){
  const box=root.current?.getBoundingClientRect();
  if(!box)return;
  const next={left:clamp(left,innerWidth-box.width),top:clamp(top,innerHeight-box.height)};
  const prior=positionRef.current;
  if(prior?.left===next.left&&prior.top===next.top)return;
  positionRef.current=next;setPosition(next);
 }
 useEffect(()=>{
  if(!open||!root.current)return;
  const resize=()=>{const last=positionRef.current;if(last)move(last.left,last.top);};
  const observer=new ResizeObserver(resize);observer.observe(root.current);
  window.addEventListener('resize',resize);resize();
  return()=>{observer.disconnect();window.removeEventListener('resize',resize);drag.current=null;};
 },[open,fullscreen]);
 function begin(e:PointerEvent<HTMLButtonElement>){
  if(e.button!==0||!e.isPrimary)return;
  const box=root.current?.getBoundingClientRect();
  if(!box)return;
  drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left,top:box.top};
  e.currentTarget.setPointerCapture(e.pointerId);
 }
 function save(){
  const value=positionRef.current;
  if(value)try{localStorage.setItem(key,JSON.stringify(value));}catch{}
 }
 function finish(e:PointerEvent<HTMLButtonElement>){
  if(drag.current?.id!==e.pointerId)return;
  drag.current=null;save();
 }
 return <div ref={root} hidden={!open} role="region" aria-label={'Bảng điều khiển '+name}
  className={'ptz-floating '+(fullscreen?'global-ptz-overlay has-controls':'global-ptz-dock')}
  style={position?{...position,right:'auto',bottom:'auto'}:undefined} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
  <header className="ptz-floating-head">
   <button type="button" className="ptz-grip" aria-label={'Di chuyển bảng PTZ '+name} title="Kéo để di chuyển bảng PTZ"
    onPointerDown={begin} onPointerMove={e=>{const d=drag.current;if(d?.id===e.pointerId)move(d.left+e.clientX-d.x,d.top+e.clientY-d.y);}}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
    onKeyDown={e=>{
     const steps:Record<string,[number,number]>={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]};
     const step=steps[e.key],box=root.current?.getBoundingClientRect();
     if(step&&box){e.preventDefault();move(box.left+step[0],box.top+step[1]);save();}
    }}><GripHorizontal size={17}/><strong>{name}</strong></button>
   <button type="button" className="icon-button" title="Đóng bảng PTZ" aria-label="Đóng bảng PTZ" onClick={close}><X size={17}/></button>
  </header>
  {children}
 </div>;
}
