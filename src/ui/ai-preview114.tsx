import {useCallback,useEffect,useRef,useState} from 'react';
import type {Camera,Crop,Status} from './types';
import {call} from './types';
import {usePlayer} from './player';
import type {Notify} from './live';

type ObjectBox=Crop&{label:string;score:number;confirmed?:boolean};
type LiveAi={level:string;at:number;boxes:ObjectBox[];online:boolean};
const labels:Record<string,string>={person:'Người',car:'Ô tô',motorcycle:'Xe máy',bicycle:'Xe đạp',cat:'Mèo',dog:'Chó'};
export function AiPreview({camera,region,onRegion,notify}:{camera:Camera;region?:Crop;onRegion:(c:Crop)=>void;notify:Notify}){
 const view=useRef<HTMLDivElement>(null),first=useRef<HTMLVideoElement>(null),second=useRef<HTMLVideoElement>(null),visible=useRef(true);
 const start=useRef<{x:number;y:number}|null>(null);
 const [status,setStatus]=useState<Status>('pending'),[transport,setTransport]=useState('');
 const [boxes,setBoxes]=useState(true),[drawing,setDrawing]=useState(false);
 const [ai,setAi]=useState<LiveAi>({level:'off',at:0,boxes:[],online:false});
 const [dimensions,setDimensions]=useState({width:0,height:0}),[size,setSize]=useState({width:0,height:0});
 const statusChanged=useCallback((value:Status)=>setStatus(value),[]);
 const frame=usePlayer(first,second,camera.id,camera.sdUnavailable?'hd':'sd',
  JSON.stringify([camera.deviceId,camera.revision,camera.protocol,camera.channel,camera.sourceId,camera.mainPath,camera.subPath]),
  camera.brand!=='ezviz'||camera.hasPassword===true,'ultra',visible,statusChanged,setTransport);
 useEffect(()=>{
  const item=view.current;if(!item)return;
  const resize=()=>setSize({width:item.clientWidth,height:item.clientHeight});
  const observer=new ResizeObserver(resize);observer.observe(item);resize();
  return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  let active=true,reading=false;
  const update=()=>{
   if(reading)return;reading=true;
   void call<LiveAi>('aiLive114',camera.id).then(value=>{if(active)setAi(value);}).catch(()=>{}).finally(()=>{reading=false;});
  };
  update();const timer=setInterval(update,950);
  return()=>{active=false;clearInterval(timer);};
 },[camera.id]);
 useEffect(()=>{
  const video=frame.index===0?first.current:second.current;
  if(video?.videoWidth)setDimensions({width:video.videoWidth,height:video.videoHeight});
 },[frame.index]);
 const lens=camera.lensCrop||{x:0,y:0,w:1,h:1};
 const width=dimensions.width*lens.w,height=dimensions.height*lens.h;
 const scale=width&&height?Math.min(size.width/width,size.height/height):0;
 const w=width*scale,h=height*scale,left=(size.width-w)/2,top=(size.height-h)/2;
 function point(x:number,y:number){
  if(!view.current||!w||!h)return;
  const bounds=view.current.getBoundingClientRect();
  const nx=(x-bounds.left-left)/w,ny=(y-bounds.top-top)/h;
  return {x:Math.min(1,Math.max(0,nx)),y:Math.min(1,Math.max(0,ny)),inside:nx>=0&&nx<=1&&ny>=0&&ny<=1};
 }
 const draw=(r:Crop)=>({left:(r.x*100)+'%',top:(r.y*100)+'%',width:(r.w*100)+'%',height:(r.h*100)+'%'});
 return <section className="panel section">
  <div className="section-head"><div><h2>Xem trực tiếp AI</h2><small>{status==='online'?'Đang phát':status==='auth'?'Lỗi xác thực':status==='offline'?'Đang thử kết nối lại':'Đang chờ khung hình'} · {ai.level==='off'?'AI tắt':'AI đã cấu hình'}</small></div>
   <div className="actions"><button onClick={()=>{const el=view.current;if(document.fullscreenElement)void document.exitFullscreen();else void el?.requestFullscreen().catch(()=>notify('Chưa mở được toàn màn hình AI.'));}}>Phóng to</button><label><input type="checkbox" checked={boxes} onChange={e=>setBoxes(e.target.checked)}/> Khung nhận diện</label>
    <button aria-pressed={drawing} onClick={()=>{if(status!=='online'){notify('Chờ camera có khung hình để vẽ vùng.');return;}setDrawing(x=>!x);}}>{drawing?'Dừng vẽ':'Vẽ vùng trên video'}</button></div>
  </div>
  <div ref={view} className={'ai-live-view '+(drawing?'drawing':'')}
   onPointerDown={e=>{if(!drawing)return;const p=point(e.clientX,e.clientY);if(!p?.inside)return;start.current=p;e.currentTarget.setPointerCapture(e.pointerId);}}
   onPointerMove={e=>{if(!start.current)return;const p=point(e.clientX,e.clientY),a=start.current;if(p)onRegion({x:Math.min(a.x,p.x),y:Math.min(a.y,p.y),w:Math.abs(p.x-a.x),h:Math.abs(p.y-a.y)});}}
   onPointerUp={()=>{start.current=null;}} onPointerCancel={()=>{start.current=null;}}>
    {([0,1] as const).map(index=><video key={index} ref={index===0?first:second} muted autoPlay playsInline data-active={index===frame.index}
     style={scale?{opacity:frame.index===index?1:0,width:dimensions.width*scale,height:dimensions.height*scale,
      left:left-lens.x*dimensions.width*scale,top:top-lens.y*dimensions.height*scale,objectFit:'fill',
      clipPath:'inset('+[lens.y,1-lens.x-lens.w,1-lens.y-lens.h,lens.x].map(x=>Math.max(x,0)*100+'%').join(' ')+')'}:{opacity:frame.index===index?1:0}}
     onResize={e=>{if(index===frame.index)setDimensions({width:e.currentTarget.videoWidth,height:e.currentTarget.videoHeight});}}/>)}
    {status!=='online'&&<div className="media-placeholder">Chưa có video trực tiếp</div>}
    {scale>0&&<div className="ai-overlay" style={{left,top,width:w,height:h}}>
      {region&&<div className="ai-drawn" style={draw(region)}/>}
      {boxes&&status==='online'&&ai.boxes.map((box,i)=><div key={i} className={'ai-detected '+(box.confirmed?'confirmed':'')} style={draw(box)}>
       <span>{labels[box.label]||box.label} · {Math.round(box.score*100)}%{box.label==='person'&&!box.confirmed?' · Đang đối chiếu':''}</span></div>)}
    </div>}
  </div>
  <div className="section-head"><small>{transport}</small><small>{ai.boxes.length?ai.boxes.map(b=>labels[b.label]||b.label).join(' · '):'Chưa thấy đối tượng trong khung phân tích'}</small></div>
 </section>;
}
