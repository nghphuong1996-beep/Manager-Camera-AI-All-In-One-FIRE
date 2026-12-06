import { type CSSProperties,useCallback,useEffect,useRef,useState } from 'react';
import { Camera as CameraIcon, Move, MicOff, Grid2X2, Maximize, Plus, ScanLine, Video, Volume2, VolumeX, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Minus, ChevronLeft, ChevronRight, Play, Pause, GripVertical, Lock, Unlock, RotateCcw, Save, Undo2, X, Mic, ChevronDown, PanelLeftClose, PanelLeftOpen, Search, SlidersHorizontal, RefreshCw, History, Film, Settings2 } from 'lucide-react';
import { call,Camera,Crop,Latency,Quality,Sort,Status,Wall } from './types';
import { usePlayer } from './player';
import { CameraControl, type QuickTalk, type TileActions } from './control111';
import {layoutNames,solveLayout,type Cell,type FitMode,type LayoutMode} from './layout115';
import {pixelRect,type GridBounds} from './edges116';
import {QualitySelector,type CameraNames,type Resolution117,type Channel117} from './resolution117';
import {PtzDock} from './ptz-dock';
export type Notify=(message:string)=>void;
export const statusText:Record<Status,string>={online:'Online',offline:'Offline',pending:'Chưa xác minh',auth:'Sai mã xác thực',waiting:'Chờ nhập Verification Code'};
function StatusLabel({status}:{status:Status}) {
  return <span className={'device-status '+status} title={statusText[status]}><span/>{statusText[status]}</span>;
}
const whole:Crop={x:0,y:0,w:1,h:1};
function region(camera:Camera):Crop {
  const a=camera.lensCrop||whole,b=camera.crop||whole;
  return {x:a.x+b.x*a.w,y:a.y+b.y*a.h,w:a.w*b.w,h:a.h*b.h};
}
function Tile({camera,selected,compact,enabled,big,fullscreen,gridFit,geometry,prioritize,onAspect,latency,activePane,refreshCount,onQuality,register,dragging,highlight,slot,onSelect,onZoom,onDrop,onHover,onDrag,onStatus,resolution,names,notify}:{
 camera:Camera;selected:boolean;compact:boolean;enabled:boolean;big:boolean;fullscreen:boolean;gridFit?:FitMode;geometry:CSSProperties;prioritize:boolean;onAspect:(id:string,value:number)=>void;latency:Latency;dragging:boolean;highlight:boolean;slot:number;activePane:boolean;refreshCount:number;onQuality:(id:string,q:Quality)=>void;register:(id:string,value:TileActions|null)=>void;
 onSelect:()=>void;onZoom:()=>void;onDrop:(id:string)=>void;onHover:()=>void;onDrag:(id:string)=>void;onStatus:(id:string,v:Status)=>void;
 resolution?:Channel117;names:CameraNames;notify:Notify;
}) {
 const [pulse,setPulse]=useState(false);
 const pulseTimer=useRef(0);
 const stopPulse=()=>{clearTimeout(pulseTimer.current);setPulse(false);};
 const highlightTile=()=>{
  clearTimeout(pulseTimer.current);setPulse(true);
  pulseTimer.current=window.setTimeout(()=>setPulse(false),3000);
 };
 useEffect(()=>()=>clearTimeout(pulseTimer.current),[]);
 const firstVideo=useRef<HTMLVideoElement>(null),secondVideo=useRef<HTMLVideoElement>(null),container=useRef<HTMLDivElement>(null);
 const canonical=resolution?.selected||camera.quality||'auto';
 const [quality,setQuality]=useState<Quality>(canonical),[mute,setMute]=useState(true);
 const [state,setState]=useState<Status>('pending'),[transport,setTransport]=useState(''),[recording,setRecording]=useState(false);
 const [listener,setListener]=useState({volume:1,speaker:'',listening:false});
 const visible=useRef(activePane);visible.current=activePane;
 const [digital,setDigital]=useState({scale:1,x:0,y:0});
 const panning=useRef<{x:number;y:number;ox:number;oy:number}|null>(null);
 const [frame,setFrame]=useState({width:0,height:0}),[size,setSize]=useState({width:0,height:0});
 const wait=camera.brand==='ezviz'&&!camera.hasPassword;
 const change=useCallback((v:Status)=>{const value=wait?'waiting':v;setState(value);onStatus(camera.id,value);},[camera.id,onStatus,wait]);
 const signature=[camera.ip,camera.deviceId,camera.revision,camera.rtspPort,camera.onvifPort,camera.protocol,camera.channel,camera.sourceId,camera.mainPath,camera.subPath,refreshCount].join('|');
 const [automatic,setAutomatic]=useState<Quality>(prioritize||camera.sdUnavailable?'hd':'sd');
 useEffect(()=>{
  const delay=window.setTimeout(()=>setAutomatic(prioritize||camera.sdUnavailable?'hd':'sd'),450+(slot%5)*350);
  return()=>clearTimeout(delay);
 },[prioritize,camera.sdUnavailable,slot]);
 const stream=usePlayer(firstVideo,secondVideo,camera.id,quality==='auto'?(big?'hd':automatic):quality==='sd'&&camera.sdUnavailable?'hd':quality,signature,enabled&&!wait,latency,visible,change,setTransport);
 const video=stream.index===0?firstVideo:secondVideo;
 const requestQuality=useRef<Quality|null>(null);
 const savedQuality=useRef(canonical);
 useEffect(()=>{
  if(canonical!==savedQuality.current){savedQuality.current=canonical;requestQuality.current=null;setQuality(canonical);}
 },[canonical]);
 const options=resolution?.profiles||[];
 useEffect(()=>{
  const source=video.current;
  if(source?.videoWidth&&source.videoHeight&&state==='online')void call('resolutionFrame117',camera.id,stream.quality,source.videoWidth,source.videoHeight,stream.variant).catch(()=>{});
  if(state==='offline'||state==='auth'||state==='waiting'||!enabled)void call('resolutionInactive117',camera.id).catch(()=>{});
 },[camera.id,stream.quality,stream.variant,frame.width,frame.height,state,enabled,video]);
 useEffect(()=>()=>{void call('resolutionInactive117',camera.id).catch(()=>{});},[camera.id]);
 useEffect(()=>{
  if(!stream.switching&&stream.error){
   if(requestQuality.current){requestQuality.current=null;setQuality(savedQuality.current);}
   notify(stream.error);
  }
  if(state==='online'&&!stream.switching&&requestQuality.current===stream.quality){
   requestQuality.current=null;onQuality(camera.id,stream.quality);
  }
 },[stream.switching,stream.quality,stream.error,state,camera.id,onQuality,notify,quality]);
 useEffect(()=>{
  let alive=true;
  void call<typeof listener>('listenSettings',camera.id).then(value=>{if(alive){setListener(value);setMute(!value.listening);}}).catch(()=>{});
  return()=>{alive=false;};
 },[camera.id]);
 useEffect(()=>{
  for(const ref of [firstVideo,secondVideo]){
   const el=ref.current as (HTMLVideoElement&{setSinkId?:(id:string)=>Promise<void>})|null;
   if(!el)continue;
   el.volume=listener.volume;
   void el.setSinkId?.(listener.speaker||'').catch(()=>el.setSinkId?.('').catch(()=>{}));
  }
 },[listener]);
 const toggleAudio=()=>{
  const apply=(listening:boolean)=>{
   setMute(!listening);
   void call('listenSave',camera.id,listening).catch(e=>{setMute(listening);notify(e.message);});
  };
  if(!mute&&stream.audio){apply(false);return;}
  if(stream.audio){apply(true);return;}
  stream.listen(available=>available?apply(true):notify('Chưa nhận được âm thanh từ các luồng đã thử của '+camera.name+'.'));
 };
 useEffect(()=>{
  const el=video.current;
  if(el?.videoWidth)setFrame({width:el.videoWidth,height:el.videoHeight});
 },[stream.index]);
 useEffect(()=>{if(wait)change('waiting');},[wait,change]);

 useEffect(()=>{
   if(!container.current)return;
   const observer=new ResizeObserver(([entry])=>setSize({width:entry.contentRect.width,height:entry.contentRect.height}));
   observer.observe(container.current);return ()=>observer.disconnect();
 },[]);
 const crop=region(camera),fit=gridFit||(camera.fitExplicit?camera.fit||'contain':'contain');
 const nativeAspect=frame.width&&frame.height?frame.width*crop.w/(frame.height*crop.h):0;
 useEffect(()=>{if(nativeAspect)onAspect(camera.id,nativeAspect);},[camera.id,nativeAspect,onAspect]);
 const cropped=!!camera.crop||!!camera.lensCrop;
 const imageIdentity=JSON.stringify([camera.deviceId,camera.revision,camera.channel,camera.sourceId,camera.lensCrop]);
 useEffect(()=>{
  if(state!=='online'||!enabled||!activePane)return;
  const capture=()=>{
   const frame=video.current;
   if(!frame?.videoWidth||frame.readyState<2)return;
   const canvas=document.createElement('canvas'),lens=camera.lensCrop||whole;
   canvas.width=288;canvas.height=162;
   const context=canvas.getContext('2d');
   if(!context)return;
   context.drawImage(frame,lens.x*frame.videoWidth,lens.y*frame.videoHeight,lens.w*frame.videoWidth,lens.h*frame.videoHeight,0,0,288,162);
   const colors=context.getImageData(0,0,288,162).data;
   let low=255,high=0;
   for(let i=0;i<colors.length;i+=452){low=Math.min(low,colors[i]);high=Math.max(high,colors[i]);}
   if(high-low>=9)void call('cameraThumbFrame',camera.id,canvas.toDataURL('image/jpeg',.7),imageIdentity).catch(()=>{});
  };
  const first=window.setTimeout(capture,400+(slot%25)*150);
  const timer=window.setInterval(capture,26000+(slot%25)*130);
  return()=>{clearTimeout(first);clearInterval(timer);};
 },[state,enabled,activePane,video,imageIdentity,camera.id,slot]);
 const inputW=frame.width*crop.w,inputH=frame.height*crop.h;
 const scale=inputW&&inputH?(fit==='contain'?Math.min(size.width/inputW,size.height/inputH):Math.max(size.width/inputW,size.height/inputH)):0;
 const sx=fit==='stretch'?size.width/inputW:scale, sy=fit==='stretch'?size.height/inputH:scale;
 const cropStyle=cropped&&inputW&&inputH?{width:frame.width*sx,height:frame.height*sy,left:(size.width-inputW*sx)/2-crop.x*frame.width*sx,
   top:(size.height-inputH*sy)/2-crop.y*frame.height*sy,objectFit:'fill' as const,clipPath:'inset('+crop.y*100+'% '+(1-crop.x-crop.w)*100+'% '+(1-crop.y-crop.h)*100+'% '+crop.x*100+'%)'}:{objectFit:fit==='stretch'?'fill' as const:fit};
 const snapshot=async()=>{
   const el=video.current;
   if(!el?.videoWidth||state!=='online')return notify('Chờ camera phát hình trước khi chụp.');
   const canvas=document.createElement('canvas'),w=el.videoWidth,h=el.videoHeight;
   canvas.width=Math.floor(w*crop.w);canvas.height=Math.floor(h*crop.h);
   canvas.getContext('2d')?.drawImage(el,w*crop.x,h*crop.y,w*crop.w,h*crop.h,0,0,canvas.width,canvas.height);
   await call('snapshot',canvas.toDataURL('image/jpeg',.94));
 };
 const q=quality;
 const factor=(step:number)=>setDigital(old=>{
  if(!step)return {scale:1,x:0,y:0};
  const scale=Math.max(1,Math.min(5,old.scale*(step>0?1.18:1/1.18)));
  return scale<=1?{scale:1,x:0,y:0}:{...old,scale};
 });
 useEffect(()=>{
  const element=container.current;
  if(!element||!selected)return;
  const wheel=(e:WheelEvent)=>{e.preventDefault();factor(e.deltaY<0?1:-1);};
  element.addEventListener('wheel',wheel,{passive:false});
  return ()=>element.removeEventListener('wheel',wheel);
 },[selected]);
 const applyQuality=(next:Quality)=>{
  if(next==='auto'){requestQuality.current=null;setQuality(next);onQuality(camera.id,next);}
  else if(next===stream.quality){setQuality(next);onQuality(camera.id,next);}
  else {requestQuality.current=next;setQuality(next);}
 };
 const switchQuality=()=>{
  const next=stream.quality==='sd'?'hd':'sd';
  applyQuality(next);
 };
 const thumbnail=()=>{
  const el=video.current;if(!el?.videoWidth||state!=='online')return '';
  const c=document.createElement('canvas'),w=el.videoWidth,h=el.videoHeight;
  c.width=280;c.height=Math.max(1,Math.round(280*h*crop.h/(w*crop.w)));
  c.getContext('2d')?.drawImage(el,w*crop.x,h*crop.y,w*crop.w,h*crop.h,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',.75);
 };
 const canRefresh=enabled&&!wait&&state!=='auth';
 const refresh=canRefresh?()=>{
  stream.refresh();
 }:undefined;
 const actions:TileActions={refresh,thumbnail,choices:options,choice:q,setQuality:applyQuality,
  findProfiles:async()=>{await call('resolutionScan117',[camera.id]);notify('Đã xếp lịch nhận diện luồng '+camera.name+'.');},
  snapshot:async()=>{await snapshot();},
  record:async()=>{await call('record',camera.id,!recording);setRecording(!recording);},
  quality:switchQuality,audio:toggleAudio,hasAudio:stream.audio,audioSeeking:stream.audioSeeking,muted:mute||!stream.audio,recording,canCapture:state==='online',transport,digital:factor,
  volume:value=>{setListener(old=>({...old,volume:value}));},
  speaker:async id=>{const el=video.current as (HTMLVideoElement&{setSinkId?:(target:string)=>Promise<void>})|null;
   if(el?.setSinkId){await el.setSinkId(id);setListener(old=>({...old,speaker:id}));}else if(id)throw Error('Trình phát chưa hỗ trợ chọn thiết bị loa.');}};
 useEffect(()=>{register(camera.id,actions);});
 useEffect(()=>()=>register(camera.id,null),[camera.id,register]);

 return <section className={'tile '+(selected?'selected ':'')+(compact?'compact ':'')+(big?'single-tile ':'')+(highlight?'drop-target':'')}
    style={geometry} data-camera={camera.id} data-large={prioritize} data-testid={'tile-'+camera.name} data-slot={slot+1}
    data-highlight={pulse} aria-current={selected||undefined} onPointerEnter={highlightTile} onPointerLeave={stopPulse} onClick={()=>{highlightTile();onSelect();}} onDoubleClick={e=>{e.preventDefault();e.stopPropagation();onZoom();}}
    onDragOver={e=>{if(dragging){e.preventDefault();onHover();}}} onDrop={e=>{if(dragging){e.preventDefault();onDrop(e.dataTransfer.getData('text/plain'));}}}>
   <div className="camera-video-container" ref={container}

    onPointerDown={e=>{if(digital.scale>1){e.currentTarget.setPointerCapture(e.pointerId);panning.current={x:e.clientX,y:e.clientY,ox:digital.x,oy:digital.y};}}}
    onPointerMove={e=>{if(panning.current){const p=panning.current,capX=size.width*(digital.scale-1)/2,capY=size.height*(digital.scale-1)/2;
     setDigital(old=>({...old,x:Math.max(-capX,Math.min(capX,p.ox+e.clientX-p.x)),y:Math.max(-capY,Math.min(capY,p.oy+e.clientY-p.y))}));}}}
    onPointerUp={()=>{panning.current=null;}} onPointerCancel={()=>{panning.current=null;}}>
    {([0,1] as const).map(index=><video key={index} ref={index===0?firstVideo:secondVideo} autoPlay playsInline
     data-active={index===stream.index} muted={index!==stream.index||mute}
     style={{...cropStyle,opacity:index===stream.index?1:0,zIndex:index===stream.index?1:0,pointerEvents:'none',
      transform:digital.scale===1?undefined:'translate('+digital.x+'px,'+digital.y+'px) scale('+digital.scale+')'}}
     onResize={e=>{if(index===stream.index)setFrame({width:e.currentTarget.videoWidth,height:e.currentTarget.videoHeight});}}/>)}</div>
   <div className="tile-top">
     <button type="button" className="icon-button grip" draggable={dragging} disabled={!dragging} title="Kéo camera" onDoubleClick={e=>e.stopPropagation()}
       onDragStart={e=>{e.dataTransfer.setData('text/plain',camera.id);e.dataTransfer.effectAllowed='move';onDrag(camera.id);}} onDragEnd={()=>onDrag('')}><GripVertical/></button>
     <div className="tile-title">{names.normal&&<strong>{camera.name}</strong>}<small>{camera.ip}{camera.source==='nvr'?' / K'+camera.channel:''}</small></div><StatusLabel status={state}/>
   </div>
   {fullscreen&&names.fullscreen&&<div className="fullscreen-camera-name" title={camera.name} style={{fontSize:compact?Math.max(10,names.size-2):names.size,backgroundColor:'rgba(0,0,0,'+names.opacity/100+')'}}>{camera.name}</div>}
   {state!=='online'&&(!fullscreen||big)&&<div className="tile-empty" role={big?'status':undefined}>
    {!compact&&<Video size={30}/>}
    {(!compact||big)&&<span>{!enabled?'Đã tạm dừng':stream.recovering?'Đang kết nối lại…':stream.retryExhausted?'Mất kết nối. Tự thử lại sau khoảng 2 phút.':statusText[state]}</span>}
   </div>}
 </section>;
}
const place=(c:Cell):CSSProperties=>({left:c.x*100+'%',top:c.y*100+'%',width:c.w*100+'%',height:c.h*100+'%'});
const sortNames:Record<Sort,string>={manual:'Thủ công',name:'Theo tên',ip:'Theo IP',brand:'Theo thương hiệu',status:'Theo trạng thái'};
type Screen={kind:'normal'|'grid'|'single';id?:string;back?:'normal'|'grid'};
type ScrollState={node:Element;top:number;left:number};
export function Live({cameras,layout,wall,latency,onLayout,statuses,onStatus,onWall,onAdd,onEdit,notify,activePane,kind,refreshes,onQuality,onSelectCamera,resolutions,names,onOpenArchive}:{
 cameras:Camera[];layout:number;wall:Wall;latency:Latency;onLayout:(v:number)=>void;statuses:Record<string,Status>;onStatus:(id:string,v:Status)=>void;
 onWall:(action:string,index?:number,target?:number,sort?:Sort)=>void;onAdd:()=>void;onEdit:(camera:Camera)=>void;notify:Notify;
 onOpenArchive:(id:string,mode:'videos'|'events')=>void;
 activePane:boolean;kind:'lan'|'nvr';refreshes:Record<string,number>;onQuality:(id:string,q:Quality)=>void;onSelectCamera:(id:string)=>void;resolutions:Resolution117;names:CameraNames;
}) {
 const [screen,setScreen]=useState<Screen>({kind:'normal'}),[selected,setSelected]=useState(''),[page,setPage]=useState(0),[paused,setPaused]=useState(false);
 const [panelId,setPanelId]=useState(''),actionsRef=useRef(new Map<string,TileActions>());
 const closePanel=()=>setPanelId('');
 const togglePanel=()=>setPanelId(old=>old===selected?'':selected);
 const register=useCallback((id:string,value:TileActions|null)=>{if(value)actionsRef.current.set(id,value);else actionsRef.current.delete(id);},[]);
 const [filter,setFilter]=useState(''),[area,setArea]=useState<GridBounds>(()=>({x:0,y:0,width:innerWidth,height:innerHeight,dpr:devicePixelRatio})),[editLayout,setEditLayout]=useState(true);
 const [drag,setDrag]=useState(''),[hover,setHover]=useState(-1),[controls,setControls]=useState(false);
 const [fit,setFit]=useState<FitMode>('contain'),[mode,setMode]=useState<LayoutMode>('auto'),[layoutMenu,setLayoutMenu]=useState(false);
 const [railCollapsed,setRailCollapsed]=useState(false),[toolsOpen,setToolsOpen]=useState(false);
 const layoutPicker=useRef<HTMLDivElement>(null),layoutTrigger=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  if(!layoutMenu)return;
  const outside=(event:PointerEvent)=>{
   if(event.target instanceof Node&&!layoutPicker.current?.contains(event.target))setLayoutMenu(false);
  };
  const escape=(event:KeyboardEvent)=>{
   if(event.key!=='Escape')return;
   event.stopPropagation();setLayoutMenu(false);layoutTrigger.current?.focus();
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('keydown',escape);
  return()=>{
   document.removeEventListener('pointerdown',outside);
   document.removeEventListener('keydown',escape);
  };
 },[layoutMenu]);
 const [aspects,setAspects]=useState<Record<string,number>>({}),[revision,updateToolbar]=useState(0);
 const toolbarSignature=useRef('');
 const reportAspect=useCallback((id:string,ratio:number)=>setAspects(old=>old[id]?old:{...old,[id]:ratio}),[]);
 useEffect(()=>{let current=true;void call<{fit:FitMode;mode:LayoutMode}>('wallPrefs115',kind).then(p=>{if(current){setFit(p.fit);setMode(p.mode);}}).catch(()=>{});return()=>{current=false;};},[kind]);
 const updateWallPrefs=(nextMode:LayoutMode,nextFit:FitMode)=>{
  setFit(nextFit);setMode(nextMode);void call('wallPrefs115',kind,nextMode,nextFit).catch(e=>notify(e.message));
 };
 useEffect(()=>{
  const timer=window.setInterval(()=>{
   const a=actionsRef.current.get(selected),key=JSON.stringify([selected,a?.choice,a?.choices,a?.hasAudio,a?.audioSeeking,a?.muted,a?.recording,a?.canCapture,!!a?.refresh]);
   if(key!==toolbarSignature.current){toolbarSignature.current=key;updateToolbar(n=>n+1);}
  },280);return()=>clearInterval(timer);
 },[selected]);
 const transition=useRef(false),previousWindow=useRef<{scroll:ScrollState[];focus:HTMLElement|null} | null>(null);
 const [quickBridge,setQuickBridge]=useState<{id:string;value:QuickTalk}|null>(null);
 const [ptzCamera,setPtzCamera]=useState<{id:string;mode:'ready'|'check'}>();
 const mouseTimer=useRef(0);
 const monitor=useRef<HTMLElement>(null),grid=useRef<HTMLDivElement>(null);
 const bindTalk=useCallback((id:string,value:QuickTalk|null)=>setQuickBridge(old=>value?{id,value}:old?.id===id?null:old),[]);
 const bindPtz=useCallback((id:string,mode:'ready'|'check'|null)=>setPtzCamera(prior=>mode?{id,mode}:prior?.id===id?undefined:prior),[]);
 const isFull=screen.kind!=='normal';
 const hideControls=useCallback(()=>{
  clearTimeout(mouseTimer.current);
  setControls(false);setLayoutMenu(false);
 },[]);
 const showControls=useCallback(()=>{
  setControls(true);clearTimeout(mouseTimer.current);
  mouseTimer.current=window.setTimeout(hideControls,3000);
 },[hideControls]);
 useEffect(()=>{
  if(!isFull)return;
  window.addEventListener('blur',hideControls);
  return()=>window.removeEventListener('blur',hideControls);
 },[isFull,hideControls]);
 const choose=(id:string)=>{
  setSelected(id);onSelectCamera(id);
  if(isFull)showControls();
 };
 useEffect(()=>{if(!activePane){
  hideControls();
  closePanel();
  if(isFull){setScreen({kind:'normal'});void call('fullscreen',false);}
 }},[activePane]);
 const applyScreen=(next:Screen)=>{setScreen(next);hideControls();};
 const setFull=(next:Screen)=>{
  if(transition.current)return;
  if((next.kind!=='normal')===isFull){applyScreen(next);return;}
  const entering=next.kind!=='normal';
  if(entering){
   const scroll:ScrollState[]=[];
   for(let node:Element|null=monitor.current;node;node=node.parentElement){
    if(node.scrollTop||node.scrollLeft)scroll.push({node,top:node.scrollTop,left:node.scrollLeft});
   }
   previousWindow.current={scroll,focus:document.activeElement instanceof HTMLElement?document.activeElement:null};
  }
  transition.current=true;
  void call<boolean>('fullscreen',entering).then(applied=>{
   applyScreen(next);
   if(applied!==entering)notify(entering?'Windows chưa bật fullscreen hệ thống. Đang xem toàn vùng cửa sổ.':'Windows chưa xác nhận thoát fullscreen hệ thống.');
   if(!entering){
    const prior=previousWindow.current;previousWindow.current=null;
    requestAnimationFrame(()=>{
     prior?.scroll.forEach(p=>{p.node.scrollTop=p.top;p.node.scrollLeft=p.left;});
     if(prior?.focus?.isConnected)prior.focus.focus({preventScroll:true});
     else monitor.current?.focus({preventScroll:true});
    });
   }
  }).catch(error=>notify(error.message)).finally(()=>{transition.current=false;});
 };
 const exit=()=>{if(screen.kind==='single'&&screen.back==='grid')setFull({kind:'grid'});else if(isFull)setFull({kind:'normal'});};
 useEffect(()=>{
  let tick=0;
  const resize=()=>{
   const box=grid.current?.getBoundingClientRect();
   if(!box?.width||!box.height)return;
   const next={x:box.x,y:box.y,width:box.width,height:box.height,dpr:devicePixelRatio||1};
   setArea(old=>old.x===next.x&&old.y===next.y&&old.width===next.width&&old.height===next.height&&old.dpr===next.dpr?old:next);
  };
  const schedule=()=>{cancelAnimationFrame(tick);tick=requestAnimationFrame(resize);};
  const observer=new ResizeObserver(schedule);if(grid.current)observer.observe(grid.current);
  window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true);resize();
  return()=>{observer.disconnect();cancelAnimationFrame(tick);window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);
   clearTimeout(mouseTimer.current);void call('fullscreen',false).catch(()=>{});};
 },[]);
 useEffect(()=>{
   if(!isFull)return;
   const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();exit();}};
   window.addEventListener('keydown',esc);
   return ()=>window.removeEventListener('keydown',esc);
 });
 const byId=new Map(cameras.map(c=>[c.id,c]));
 const active=byId.get(selected);
 const controlled=byId.get(panelId)||active, panel=!!panelId&&controlled?.id===panelId;
 const ordered=cameras.filter(c=>!c.hidden).sort((a,b)=>{
   switch(wall.sort) {
     case 'name':return a.name.localeCompare(b.name,'vi');
     case 'ip':return a.ip.localeCompare(b.ip,undefined,{numeric:true});
     case 'brand':return (a.brand||'').localeCompare(b.brand||'');
     case 'status':return Number(statuses[b.id]==='online')-Number(statuses[a.id]==='online');
     default:return 0;
   }
 });
 const slots=wall.sort==='manual'?wall.slots.map(id=>id&&byId.has(id)&&!byId.get(id)?.hidden?id:null):ordered.map(c=>c.id);
 while(slots.length&&!slots.at(-1))slots.pop();
 const listed=new Set(slots);for(const c of ordered)if(!listed.has(c.id))slots.push(c.id);
 const ratio=area.width/Math.max(100,area.height);
 const initial=solveLayout(layout,ordered.length,mode,ratio,slots.map(id=>id?aspects[id]:0));
 const n=initial.length,pages=Math.max(1,Math.ceil(slots.length/n)),current=Math.min(page,pages-1);
 const initialSlots=slots.slice(current*n,(current+1)*n);
 const geometry=solveLayout(layout,ordered.length,mode,ratio,initialSlots.map(id=>id?aspects[id]:0));
 const canDrag=screen.kind==='normal'&&editLayout&&!wall.locked&&wall.sort==='manual';
 const first=current*n;
 const move=(id:string,to:number)=>{
   const from=wall.slots.indexOf(id);
   if(canDrag&&from>=0&&from!==to)onWall('move',from,to);
   setDrag('');setHover(-1);
 };
 const zoom=(id:string)=>{
   setSelected(id);onSelectCamera(id);
   if(screen.kind==='single'&&screen.id===id){exit();return;}
   setFull({kind:'single',id,back:screen.kind==='grid'?'grid':screen.back||'normal'});
 };
 const navigate=(step:number)=>{
   const ids=slots.filter((id):id is string=>!!id);
   if(!ids.length)return;
   const id=ids[(ids.indexOf(screen.id||'')+step+ids.length)%ids.length];
   setPage(Math.floor(slots.indexOf(id)/n));setSelected(id);onSelectCamera(id);setScreen({...screen,id});showControls();
 };
 const toolbar=actionsRef.current.get(selected);
 const command=(run:(a:TileActions)=>unknown)=>{if(toolbar)void Promise.resolve().then(()=>run(toolbar)).catch(error=>notify(error.message));};
 const fitControl=<select aria-label="Cách hiển thị video" value={fit} onChange={e=>{
  const next=e.target.value as FitMode;updateWallPrefs(mode,next);
  if(next==='stretch')notify('Kéo giãn có thể thay đổi tỷ lệ hình học khi xem.');
 }}><option value="contain">Giữ trọn hình</option><option value="cover">Lấp đầy khung</option><option value="stretch">Kéo giãn lấp đầy</option></select>;
 const selectedResolution=resolutions.cameras[selected];
 const playing=selectedResolution?.playing;
 const qualityControl=<QualitySelector value={toolbar?.choice||selectedResolution?.selected||'auto'} profiles={selectedResolution?.profiles||[]} disabled={!toolbar}
  compact playing={playing}
  onChange={q=>command(a=>a.setQuality?.(q))}/>;
 const chooseLayout=(size:number,nextMode:LayoutMode)=>{
  setPage(0);setLayoutMenu(false);
  if(size!==layout)onLayout(size);
  if(nextMode!==mode)updateWallPrefs(nextMode,fit);
  layoutTrigger.current?.focus();
 };
 const matches=ordered.filter(c=>(c.name+' '+c.ip).toLocaleLowerCase('vi').includes(filter.trim().toLocaleLowerCase('vi')));
 const talk=quickBridge?.id===selected?quickBridge.value:null,ptzMode=ptzCamera?.id===selected?ptzCamera.mode:undefined;
 useEffect(()=>{if(!controls&&isFull)talk?.stop();},[controls,isFull,talk?.running]);
 const controller=controlled&&activePane?<CameraControl key={controlled.id} camera={controlled} fullscreen={isFull} close={closePanel} notify={notify}
   action={()=>actionsRef.current.get(controlled.id)} online={statuses[controlled.id]==='online'} panelOpen={panel} onQuickTalk={bindTalk} onQuickPtz={bindPtz}/>:null;
 return <div className="live">
   <div className={'live-body'+(railCollapsed?' rail-collapsed':'')}>
     <aside className="live-side" aria-label={kind==='lan'?'Camera LAN':'Kênh đầu ghi'}>
      <div className="panel side-panel">
       <div className="side-heading">
        {!railCollapsed&&<h2>{kind==='lan'?'Camera':'Kênh NVR'} <span>{ordered.length}</span></h2>}
        <button className="icon-button" title={railCollapsed?'Mở danh sách camera':'Thu gọn danh sách camera'}
          aria-label={railCollapsed?'Mở danh sách camera':'Thu gọn danh sách camera'} aria-expanded={!railCollapsed} onClick={()=>setRailCollapsed(value=>!value)}>
          {railCollapsed?<PanelLeftOpen/>:<PanelLeftClose/>}
        </button>
       </div>
       {!railCollapsed&&<>
        <label className="search camera-search"><Search size={16}/><input aria-label="Lọc camera" placeholder="Tìm theo tên hoặc IP" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
        <div className="side-list">{matches.map(c=>
          <div className={'side-camera-row '+(selected===c.id?'selected':'')} key={c.id} data-camera={c.id}>
           <button className={'side-camera '+(selected===c.id?'selected':'')} aria-pressed={selected===c.id}
             onClick={()=>{choose(c.id);setPage(Math.floor(Math.max(0,slots.indexOf(c.id))/n));}}>
             <span className="rail-camera-mark"><Video size={18}/></span>
             <span className="rail-camera-details"><strong title={c.name}>{c.name}</strong><small>{c.ip}</small>
              <StatusLabel status={statuses[c.id]||(c.brand==='ezviz'&&!c.hasPassword?'waiting':'pending')}/></span>
           </button>
           <div className="side-camera-actions" role="group" aria-label={'Thao tác '+c.name}>
            <button className="icon-button" title="Lịch sử chuyển động và sự kiện" aria-label={'Sự kiện của '+c.name} onClick={()=>onOpenArchive(c.id,'events')}><History size={15}/></button>
            <button className="icon-button" title="Tất cả video đã ghi" aria-label={'Video của '+c.name} onClick={()=>onOpenArchive(c.id,'videos')}><Film size={15}/></button>
            <button className="icon-button" title="Cài đặt camera" aria-label={'Cài đặt '+c.name} onClick={()=>onEdit(c)}><Settings2 size={15}/></button>
           </div>
          </div>)}
          {!matches.length&&<p className="rail-empty">{ordered.length?'Không tìm thấy camera phù hợp.':'Chưa có camera trong danh sách.'}</p>}
        </div>
        <div className="rail-actions"><button className="primary" data-dialog-trigger="add-camera" disabled={isFull}
          onClick={e=>{if(!isFull&&!transition.current&&e.detail<2)onAdd();}}><Plus size={16}/> {kind==='lan'?'Thêm camera':'Thêm đầu ghi'}</button></div>
       </>}
      </div>
     </aside>
     <section ref={monitor} tabIndex={-1} className={'monitor '+(isFull?'screen screen-'+screen.kind+(controls?' show-controls':''):'')} onPointerMove={isFull?showControls:undefined} onPointerLeave={isFull?hideControls:undefined} onFocusCapture={isFull?showControls:undefined} onClick={e=>{if(isFull){e.stopPropagation();showControls();}}}>
       <div className="monitor-bar">
        <span className="monitor-caption"><Video size={16}/> {kind==='lan'?'Xem trực tiếp':'Xem qua đầu ghi'}</span>
        <div className="layout-tabs">
         {railCollapsed&&<button title={kind==='lan'?'Thêm camera':'Thêm đầu ghi'} aria-label={kind==='lan'?'Thêm camera':'Thêm đầu ghi'}
           data-dialog-trigger="add-camera" disabled={isFull} onClick={e=>{if(!isFull&&!transition.current&&e.detail<2)onAdd();}}><Plus size={16}/></button>}
         {fitControl}<button title="Tùy chỉnh sắp xếp"  aria-expanded={toolsOpen} aria-controls={'wall-tools-'+kind}
          onClick={()=>setToolsOpen(value=>!value)}><SlidersHorizontal size={15}/> Sắp xếp</button></div>
       </div>
       <div className="wall-tools" id={'wall-tools-'+kind} hidden={!toolsOpen}>
         <button title="Sắp xếp camera" aria-pressed={editLayout} onClick={()=>setEditLayout(!editLayout)}><GripVertical size={15}/> Sắp xếp</button>
         <button title={wall.locked?'Mở khóa bố cục':'Khóa bố cục'} onClick={()=>onWall('lock')}>{wall.locked?<Unlock size={15}/>:<Lock size={15}/>}</button>
         <button title="Lưu bố cục" onClick={()=>onWall('save')}><Save size={15}/></button>
         <button title="Hoàn tác sắp xếp" disabled={wall.locked||!wall.undo} onClick={()=>onWall('undo')}><Undo2 size={15}/></button>
         <button title="Khôi phục mặc định" disabled={wall.locked} onClick={()=>onWall('reset')}><RotateCcw size={15}/></button>
         <button disabled={!active||!canDrag} onClick={()=>{if(active){move(active.id,first);updateWallPrefs('priority',fit);}}}><ArrowUp size={15}/> Đưa camera chọn vào ô ưu tiên</button>
         <select title="Tự động sắp xếp" aria-label="Thứ tự camera" value={wall.sort} disabled={wall.locked} onChange={e=>onWall('sort',undefined,undefined,e.target.value as Sort)}>
           {Object.entries(sortNames).map(([value,name])=><option key={value} value={value}>{name}</option>)}
         </select>
       </div>
       <div ref={grid} className="camera-grid smart-grid" data-count={n} data-template={geometry.length===13&&geometry[0].large?'mixed-13':mode}>
         {geometry.map((cell,index)=>{
           const position=first+index,id=slots[position],camera=id?byId.get(id):undefined;
           return camera ? <Tile key={camera.id} camera={camera} slot={position} latency={latency} activePane={activePane} refreshCount={refreshes[camera.id]||0} onQuality={onQuality} register={register} compact={!cell.large} enabled={!paused}
             big={screen.kind==='single'&&screen.id===id} fullscreen={screen.kind==='grid'||screen.kind==='single'&&screen.id===id} selected={activePane&&selected===id} dragging={canDrag}
             geometry={pixelRect(cell,area)} prioritize={cell.large} onAspect={reportAspect}
             highlight={!!drag&&hover===position} gridFit={fit} onSelect={()=>choose(camera.id)} onZoom={()=>zoom(camera.id)}
             onDrag={newId=>{setDrag(newId);setHover(-1);}} onHover={()=>setHover(position)} onDrop={source=>move(source,position)}
             onStatus={onStatus} resolution={resolutions.cameras[camera.id]} names={names} notify={notify}/>
             : <div key={'empty'+position} data-slot={position+1} style={pixelRect(cell,area)} className={'empty-slot '+(drag&&hover===position?'drop-target':'')}
                 aria-label={'Ô trống '+(position+1)} onDragOver={e=>{if(canDrag){e.preventDefault();setHover(position);}}}
                 onDrop={e=>{if(canDrag){e.preventDefault();move(e.dataTransfer.getData('text/plain'),position);}}}><Video size={n>=16?16:22}/></div>;
         })}
       </div>
       <div className={'live-toolbar camera-command-bar'+(isFull?' screen-controls':'')} data-revision={revision}
         hidden={isFull&&!controls} aria-label="Thanh điều khiển camera" onDoubleClick={e=>e.stopPropagation()}>
        <div className="camera-command-source">
         <strong title={active?.name}>{active?.name||'Chọn camera'}</strong>
         <button className="icon-button" title={paused?'Phát lại lưới':'Tạm dừng lưới'} onClick={()=>setPaused(!paused)}>{paused?<Play/>:<Pause/>}</button>
         <button className="icon-button" disabled={!toolbar?.canCapture||toolbar.audioSeeking} title={toolbar?.audioSeeking?'Đang tìm luồng âm thanh':!toolbar?.canCapture?'Chọn camera đang phát':toolbar.muted?'Bật âm thanh':'Tắt âm thanh'} aria-pressed={!!toolbar?.hasAudio&&!toolbar.muted} onClick={()=>command(a=>a.audio())}>{!toolbar||toolbar.muted?<VolumeX/>:<Volume2/>}</button>
         {qualityControl}
        </div>
        <div className="camera-command-actions">
         {active&&<>
          <button className="icon-button" disabled={!toolbar?.refresh} title="Làm mới camera" aria-label="Làm mới camera" onClick={()=>command(a=>a.refresh?.())}><RefreshCw/></button>
          <button className="icon-button" disabled={!toolbar?.canCapture} title="Chụp ảnh" onClick={()=>command(a=>a.snapshot())}><CameraIcon/></button>
          <button className={'icon-button '+(toolbar?.recording?'on-record':'')} disabled={!toolbar} title={toolbar?.recording?'Dừng ghi hình thủ công':'Ghi hình thủ công'}
            aria-pressed={!!toolbar?.recording} onClick={()=>command(a=>a.record())}><Video/></button>
          {talk&&<button className="icon-button" title="Giữ microphone để nói" aria-pressed={talk.running}
            onPointerDown={e=>{if(e.button!==0||!e.isPrimary)return;e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);talk.start();}}
            onPointerUp={talk.stop} onPointerCancel={talk.stop} onLostPointerCapture={talk.stop} onBlur={talk.stop}
            onKeyDown={e=>{if(e.key===' '&&!e.repeat){e.preventDefault();talk.start();}}}
            onKeyUp={e=>{if(e.key===' '){e.preventDefault();talk.stop();}}}>{talk.running?<MicOff/>:<Mic/>}</button>}
          {ptzMode&&<button className="icon-button ptz-direction" title={ptzMode==='ready'?'PTZ':'Kiểm tra PTZ'} aria-pressed={panelId===selected} onClick={togglePanel}><span><Move size={14}/></span></button>}
          {!ptzMode&&!isFull&&<button className="icon-button" title="Công cụ camera" aria-pressed={panelId===selected} onClick={togglePanel}><Settings2/></button>}
          {screen.kind!=='single'&&<button className="icon-button" title="Phóng to camera" onClick={()=>zoom(active.id)}><Maximize/></button>}
          {!isFull&&<button disabled={!toolbar} title="Xác minh các profile thực tế" onClick={()=>command(a=>a.findProfiles?.())}>Tìm luồng</button>}
         </>}
        </div>
         <div className="wall-view-actions">
          {screen.kind==='single'&&<><button className="icon-button" title="Camera trước" onClick={()=>navigate(-1)}><ChevronLeft/></button>
           <button className="icon-button" title="Camera sau" onClick={()=>navigate(1)}><ChevronRight/></button></>}
          {pages>1&&screen.kind!=='single'&&<><button className="icon-button" title="Trang trước" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft/></button>
            <span className="wall-page" aria-label="Trang hiện tại">{current+1}/{pages}</span>
            <button className="icon-button" title="Trang sau" disabled={current+1>=pages} onClick={()=>setPage(current+1)}><ChevronRight/></button></>}
          {screen.kind!=='single'&&<div className="layout-picker" ref={layoutPicker}>
           <button ref={layoutTrigger} className="layout-trigger" title="Chọn bố cục" aria-label="Chọn bố cục" aria-controls={'layout-palette-'+kind}
             aria-expanded={layoutMenu} onClick={()=>setLayoutMenu(value=>!value)}><Grid2X2 size={17}/> {layout===0&&mode!=='thirteen'?'Tự động':n+' ô'} <ChevronDown size={14}/></button>
           {layoutMenu&&<div className="layout-palette" id={'layout-palette-'+kind} role="group" aria-label="Mẫu bố cục">
            <div className="layout-palette-title">Số ô hiển thị</div>
            <div className="layout-preview-list">
             {[0,1,2,4,6,7,8,9,10,13,16,25,36].map(size=>{
              const chosenMode=size===13?'thirteen':'auto',cells=solveLayout(size,ordered.length,chosenMode,16/9);
              return <button key={size} aria-pressed={size===13?mode==='thirteen'||layout===13:layout===size&&mode!=='thirteen'}
               aria-label={size?'Bố cục '+size+' ô':'Bố cục tự động'} onClick={()=>chooseLayout(size,chosenMode)}>
                <span aria-hidden="true" className="layout-mini">{cells.map((cell,index)=><i key={index} style={place(cell)}/>)}</span>
                {size||'Tự động'}
              </button>;
             })}
            </div>
            <label className="layout-custom">Tùy chỉnh <select aria-label="Số ô camera" value={mode==='thirteen'?13:layout} onChange={e=>{
             const size=Number(e.target.value);chooseLayout(size,size===13?'thirteen':'auto');
            }}><option value={0}>Tự động</option>{Array.from({length:25},(_,i)=><option key={i+1} value={i+1}>{i+1} ô</option>)}
              <option value={36}>36 ô</option></select></label>
            <label className="layout-custom">Cách chia <select aria-label="Kiểu bố cục" value={mode} onChange={e=>{
             const next=e.target.value as LayoutMode;chooseLayout(next==='thirteen'?13:layout,next);
            }}>{(Object.keys(layoutNames) as LayoutMode[]).map(item=><option key={item} value={item}>{layoutNames[item]}</option>)}</select></label>
           </div>}
          </div>}
          {isFull?<button className="icon-button" title="Thoát toàn màn hình" onClick={exit}><X/></button>:
           <button className="icon-button" title="Toàn màn hình lưới" aria-label="Toàn màn hình lưới" onClick={()=>setFull({kind:'grid'})}><ScanLine/></button>}
         </div>
       </div>
       {controller&&controlled&&<PtzDock scope={kind} fullscreen={isFull} open={panel} name={controlled.name} close={closePanel}>{controller}</PtzDock>}
     </section>
   </div>

 </div>;
}
