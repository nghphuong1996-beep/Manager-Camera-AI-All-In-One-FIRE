
import {useEffect,useRef,useState} from 'react';
import {ArrowDown,ArrowDownLeft,ArrowDownRight,ArrowLeft,ArrowRight,ArrowUp,ArrowUpLeft,ArrowUpRight,Home,Mic,MicOff,Square,X,Settings2,Star,Volume2} from 'lucide-react';
import {call,Camera,Quality} from './types';
import type {Notify} from './live';
import type {Profile117} from './resolution117';

type Mapping={owner:string;profile:string;source:string;node:string;confirmed:boolean};
type Candidate={profile:string;source:string;node:string;name:string};
type Prefs={physical?:'auto'|'fixed'|'pending'|'verified';mapping?:Mapping;speed:number;home:string;returnAfter:number;patrol:{id:string;seconds:number}[];loop:boolean;start:string;end:string;mode:'hold'|'toggle';
 mic:string;speaker:string;gain:number;volume:number;resume:boolean;protocol:'auto'|'onvif'|'linked'|'off'};
type Scene={id:string;name:string;thumbnail?:string;owned?:boolean;missing?:boolean};
type State={preferences:Prefs;owners:{id:string;name:string;channel:number}[];scenes:Scene[];capabilities:{checked:number;diagnostic:string;candidates:Candidate[];mappingRequired:boolean;pan:boolean;tilt:boolean;zoom:boolean;continuous:boolean;relative:boolean;absolute:boolean;
 preset:boolean;home:boolean;nativePatrol:boolean;audioIn:boolean;audioOut:boolean;twoWay:boolean;codecs:string[]};patrol:string;state:string;controlCamera:string};
export type TileActions={refresh?:()=>void;snapshot:()=>Promise<void>;thumbnail:()=>string;record:()=>Promise<void>;quality:()=>void;audio:()=>void;hasAudio?:boolean;audioSeeking?:boolean;muted?:boolean;recording?:boolean;canCapture?:boolean;transport?:string;
 choices?:Profile117[];choice?:Quality;setQuality?:(value:Quality)=>void;findProfiles?:()=>Promise<void>;
 digital:(step:number)=>void;volume:(value:number)=>void;speaker:(id:string)=>Promise<void>};
const arrows=[[-1,1,ArrowUpLeft,'Trái lên'],[0,1,ArrowUp,'Lên'],[1,1,ArrowUpRight,'Phải lên'],[-1,0,ArrowLeft,'Trái'],[0,0,Square,'Dừng'],
 [1,0,ArrowRight,'Phải'],[-1,-1,ArrowDownLeft,'Trái xuống'],[0,-1,ArrowDown,'Xuống'],[1,-1,ArrowDownRight,'Phải xuống']] as const;
const keepCodecs=(codecs:RTCRtpCodec[],allowed:string[])=>codecs.filter(codec=>allowed.includes(codec.mimeType.split('/')[1]?.toUpperCase()));
export type QuickTalk={running:boolean;start:()=>void;stop:()=>void};
type TalkLink={test?:boolean;ws?:WebSocket;pc?:RTCPeerConnection;audio?:MediaStream;context?:AudioContext;beat?:number;meter?:number;timeout?:number;serial:number};
export function CameraControl({camera,close,notify,action,fullscreen,online,panelOpen,onQuickTalk,onQuickPtz}:{camera:Camera;close:()=>void;notify:Notify;action:()=>TileActions|undefined;fullscreen:boolean;online:boolean;panelOpen:boolean;onQuickTalk:(id:string,talk:QuickTalk|null)=>void;onQuickPtz:(id:string,mode:'ready'|'check'|null)=>void}){
 const [data,setData]=useState<State>(),[problem,setProblem]=useState(''),[loading,setLoading]=useState(false),[sceneName,setSceneName]=useState(''),[scene,setScene]=useState('');
 const [devices,setDevices]=useState<MediaDeviceInfo[]>([]),[talk,setTalk]=useState<'idle'|'pending'|'live'>('idle'),[level,setLevel]=useState(0);
 const panelVisible=useRef(panelOpen);panelVisible.current=panelOpen;
 const full=useRef(fullscreen);full.current=fullscreen;
 const bridge=useRef({start:()=>{},stop:()=>{}});
 const ptzBeat=useRef(0),latestStore=useRef<TalkLink>({serial:0}),talkRef=useRef(false),mouseScene=useRef('');
 const root=useRef<HTMLElement>(null);
 const [advanced,setAdvanced]=useState(false),[favorites,setFavorites]=useState(false);

 const [owner,setOwner]=useState(''),[profileToken,setProfileToken]=useState('');
 useEffect(()=>{
  setAdvanced(false);setFavorites(false);setOwner('');setProfileToken('');
 },[camera.id]);
 function report(error:unknown){setProblem(error instanceof Error?error.message:String(error));}
 function apply(value:State){setData(value);setProblem('');}
 const read=()=>call<State>('controlState',camera.id).then(apply);
 const sync=(command:string,...args:unknown[])=>call<State>(command,camera.id,...args).then(apply).catch(report);
 const operate=(f:()=>Promise<unknown>)=>void f().catch(report);
 function stopMove(){
  const wasHeld=!!ptzBeat.current;
  clearInterval(ptzBeat.current);ptzBeat.current=0;
  if(wasHeld)void call('ptzEnd',camera.id);
 }
 useEffect(()=>{if(!panelOpen||!online)stopMove();},[panelOpen,online]);
 function endTalk(server=true){
  const old=latestStore.current;
  latestStore.current={serial:old.serial+1};talkRef.current=false;
  clearInterval(old.beat);clearInterval(old.meter);clearTimeout(old.timeout);
  old.ws?.close();old.pc?.close();old.audio?.getTracks().forEach(track=>track.stop());
  void old.context?.close().catch(()=>{});
  if(server)void call('talkStop').catch(()=>{});
  setTalk('idle');setLevel(0);
 }
 useEffect(()=>{
  let alive=true;
  setData(undefined);setProblem('');setScene('');setSceneName('');
  void call<State>('controlState',camera.id).then(async v=>{
   if(!alive)return;
   apply(v);
   if(camera.hasPassword&&(!v.capabilities.checked||v.capabilities.checked<Date.now()-1800000)){
    setLoading(true);
    try{const discovered=await call<State>('controlInspect',camera.id);if(alive)apply(discovered);}
    catch(e){if(alive)report(e);}
    finally{if(alive)setLoading(false);}
   }
  }).catch(e=>{if(alive)report(e);});
  const blur=()=>{stopMove();void call('controlClose',camera.id).catch(()=>{});if(talkRef.current)endTalk();};
  const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!full.current&&(panelVisible.current||talkRef.current)){e.stopImmediatePropagation();e.preventDefault();blur();close();}};
  window.addEventListener('blur',blur);window.addEventListener('keydown',esc,true);
  return ()=>{alive=false;blur();window.removeEventListener('blur',blur);window.removeEventListener('keydown',esc,true);};
 },[camera.id]);
 useEffect(()=>{
  if(!data||data.patrol==='stopped')return;
  const timer=setInterval(()=>void read().catch(()=>{}),2200);
  return ()=>clearInterval(timer);
 },[camera.id,data?.patrol]);
 async function inspect(){
  setLoading(true);
  try{await sync('controlInspect');}
  finally{setLoading(false);}
 }
 function startMove(e:React.PointerEvent<HTMLButtonElement>,x:number,y:number,z:number) {
  if(!data||!online||!panelOpen||e.button!==0)return;
  e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
  if(!x&&!y&&!z){stopMove();void call('ptzEnd',camera.id);return;}
  stopMove();
  const speed=data.preferences.speed;
  ptzBeat.current=window.setInterval(()=>void call('ptzTouch',camera.id).catch(()=>{}),310);
  void call('ptzHold',camera.id,x,y,z,speed).catch(error=>{stopMove();report(error);});
 }
 async function startTalk(){
  if(!data?.capabilities.checked||!data.capabilities.twoWay||!online)return;
  if(talkRef.current){endTalk();return;}
  talkRef.current=true;
  const local:TalkLink={serial:latestStore.current.serial+1};
  latestStore.current=local;setTalk('pending');setProblem('');
  const current=()=>latestStore.current===local;
  try{
   const plan=await call<{ws:string;codecs:string[]}>('talkStart',camera.id);
   if(!current())return;
   local.beat=window.setInterval(()=>void call('talkTouch',camera.id).catch(()=>{}),700);
   const input=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true,
    deviceId:data.preferences.mic?{exact:data.preferences.mic}:undefined}});
   if(!current()){input.getTracks().forEach(t=>t.stop());return;}
   local.audio=input;
   void navigator.mediaDevices.enumerateDevices().then(setDevices).catch(()=>{});
   const ctx=local.context=new AudioContext();await ctx.resume();
   if(!current())return;
   const src=ctx.createMediaStreamSource(input),gain=ctx.createGain(),meter=ctx.createAnalyser(),destination=ctx.createMediaStreamDestination();
   gain.gain.value=data.preferences.gain;src.connect(gain);gain.connect(meter);meter.connect(destination);
   const waveform=new Float32Array(meter.fftSize);
   local.meter=window.setInterval(()=>{meter.getFloatTimeDomainData(waveform);const max=waveform.reduce((m,x)=>Math.max(m,Math.abs(x)),0);setLevel(max);},110);
   const ws=local.ws=new WebSocket(plan.ws),pc=local.pc=new RTCPeerConnection({iceServers:[],bundlePolicy:'max-bundle'});
   const codec=keepCodecs(RTCRtpSender.getCapabilities('audio')?.codecs||[],plan.codecs);
   if(!codec.length)throw Error('Windows/WebRTC chưa có codec microphone tương thích với camera.');
   const track=destination.stream.getAudioTracks()[0];input.getTracks().forEach(t=>t.addEventListener('ended',()=>{if(current())endTalk();},{once:true}));
   const tx=pc.addTransceiver(track,{direction:'sendonly'});tx.setCodecPreferences(codec);
   const send=(type:string,value:string)=>{if(current()&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({type,value}));};
   const fail=(text:string)=>{if(current()){endTalk();setProblem(text);}};
   let answered=false;const candidates:string[]=[];
   pc.onicecandidate=e=>{if(e.candidate)send('webrtc/candidate',e.candidate.candidate);};
   pc.onconnectionstatechange=()=>{
    if(pc.connectionState==='connected'){
     if(tx.currentDirection==='sendonly'||tx.currentDirection==='sendrecv'){clearTimeout(local.timeout);setTalk('live');}
     else fail('Camera không thương lượng được luồng microphone.');
    }
    if(['failed','disconnected','closed'].includes(pc.connectionState))fail('Đàm thoại đã dừng do mất kết nối.');
   };
   local.timeout=window.setTimeout(()=>fail('Hết thời gian kết nối loa camera.'),8500);
   ws.onopen=()=>void (async()=>{await pc.setLocalDescription(await pc.createOffer());if(pc.localDescription)send('webrtc/offer',pc.localDescription.sdp);})().catch(()=>fail('Không tạo được kết nối microphone.'));
   ws.onmessage=e=>void (async()=>{
    const msg=JSON.parse(String(e.data));
    if(msg.type==='error')fail('Go2rtc không mở được kênh audio backchannel.');
    if(msg.type==='webrtc/answer'){
     await pc.setRemoteDescription({type:'answer',sdp:msg.value});answered=true;
     for(const value of candidates)await pc.addIceCandidate({candidate:value,sdpMid:'0'}).catch(()=>{});
    }
    if(msg.type==='webrtc/candidate'){
     if(answered)await pc.addIceCandidate({candidate:msg.value,sdpMid:'0'}).catch(()=>{});
     else candidates.push(msg.value);
    }
   })().catch(()=>fail('Đàm thoại không hoàn tất thương lượng.'));
   ws.onerror=()=>fail('Mất kết nối tới Audio Backchannel.');
   ws.onclose=()=>fail('Kênh đàm thoại đã đóng.');
  }catch(e){if(current()){endTalk();report(e);notify((e as Error).message);}}
 }
 async function testMic(){
  if(!data||talkRef.current)return;
  talkRef.current=true;setTalk('pending');
  const local:TalkLink={serial:latestStore.current.serial+1,test:true};latestStore.current=local;
  const current=()=>latestStore.current===local;
  try{
   await call('micTest',camera.id);
   if(!current())return;
   const audio=await navigator.mediaDevices.getUserMedia({video:false,audio:{echoCancellation:true,noiseSuppression:true,
    deviceId:data.preferences.mic?{exact:data.preferences.mic}:undefined}});
   if(!current()){audio.getTracks().forEach(track=>track.stop());return;}
   local.audio=audio;
   const ctx=local.context=new AudioContext();await ctx.resume();
   if(!current())return;
   const source=ctx.createMediaStreamSource(audio),meter=ctx.createAnalyser(),samples=new Float32Array(meter.fftSize);
   source.connect(meter);
   setTalk('live');
   local.meter=window.setInterval(()=>{meter.getFloatTimeDomainData(samples);setLevel(samples.reduce((m,x)=>Math.max(m,Math.abs(x)),0));},120);
   local.timeout=window.setTimeout(()=>endTalk(),5500);
   void navigator.mediaDevices.enumerateDevices().then(setDevices).catch(()=>{});
  }catch(error){if(current()){endTalk();report(error);}}
 }
 const change=(prefs:Partial<Prefs>)=>{if(data)void sync('controlPrefs',{...data.preferences,...prefs});};
 const current=data?.scenes.find(s=>s.id===scene),cap=data?.capabilities;
 bridge.current={start:()=>{if(!talkRef.current)void startTalk();},stop:()=>{if(talkRef.current)endTalk();}};
 useEffect(()=>{
  if(!online){bridge.current.stop();onQuickTalk(camera.id,null);return;}
  const available=cap?.checked&&cap.twoWay;
  onQuickTalk(camera.id,available?{running:talk!=='idle',start:()=>bridge.current.start(),stop:()=>bridge.current.stop()}:null);
  return()=>onQuickTalk(camera.id,null);
 },[camera.id,cap?.checked,cap?.twoWay,talk,online,onQuickTalk]);
 const physical=data?.preferences.physical;
 const ready=!!(online&&cap?.checked&&!cap.mappingRequired&&(cap.pan||cap.tilt||cap.zoom||cap.preset||cap.home));
 const canCheck=!!data&&!camera.lensCrop&&physical!=='fixed'&&data.preferences.protocol!=='off'&&
  (physical==='pending'||physical==='verified'||cap?.mappingRequired||camera.ptz||camera.brand==='ezviz');
 const ptzMode=ready?'ready':canCheck?'check':null;
 useEffect(()=>{
  onQuickPtz(camera.id,ptzMode);
  return()=>onQuickPtz(camera.id,null);
 },[camera.id,ptzMode,onQuickPtz]);
 const sceneAvailable=cap?.preset||cap?.absolute;
 function dragScene(target:string){
  if(!data||!mouseScene.current||mouseScene.current===target)return;
  const ordered=data.scenes.map(s=>s.id),from=ordered.indexOf(mouseScene.current),to=ordered.indexOf(target);
  if(from>=0&&to>=0){ordered.splice(from,1);ordered.splice(to,0,mouseScene.current);void sync('sceneOrder',ordered);}
  mouseScene.current='';
 }
 const round=cap?.pan&&<div className="joystick joystick-round">{arrows.map(([x,y,Icon,label])=><button type="button" key={label} title={label} disabled={!!y&&!cap.tilt}
     onPointerDown={e=>startMove(e,x,y,0)} onPointerUp={stopMove} onPointerCancel={stopMove} onLostPointerCapture={stopMove} onBlur={stopMove}><Icon size={15}/></button>)}</div>;
 const chosen=data?.capabilities.candidates?.find(p=>p.profile===profileToken);
 const mappedOwner=owner||data?.preferences.mapping?.owner||camera.id;
 async function mapController(confirm:boolean){
  if(!data)return;
  stopMove();
  const mapping:Mapping|undefined=confirm&&chosen?{owner:mappedOwner,profile:chosen.profile,source:chosen.source,node:chosen.node,confirmed:true}:
   chosen?{owner:mappedOwner,profile:chosen.profile,source:chosen.source,node:chosen.node,confirmed:false}:
   {owner:mappedOwner,profile:'@detect',source:'',node:'',confirmed:false};
  await sync('controlPrefs',{protocol:'onvif',mapping});await inspect();
 }
 if(!advanced)return <section className={'panel camera-control compact-control '+(fullscreen?'control-full':'')}
   aria-label={'Điều khiển '+camera.name} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
   {!cap?.pan&&<small>{data?.preferences.physical==='fixed'?'Camera cố định':data?.preferences.physical==='pending'?'PTZ cần chẩn đoán':'Chưa có điều khiển xoay'}</small>}
   {round}
   {canCheck&&!ready&&<div className="compact-actions">
    <button disabled={loading||!camera.hasPassword} onClick={()=>void inspect().catch(report)}>{loading?'Đang đọc ONVIF…':'Kiểm tra PTZ'}</button>
   </div>}
   {canCheck&&!ready&&cap?.diagnostic&&<small className="ptz-route-note">{cap.diagnostic.split('\n').at(-1)}</small>}
   {cap?.zoom&&data&&<div className="compact-actions" aria-label="Zoom quang học">{[-1,1].map(z=><button key={z}
    title={z===1?'Zoom PTZ vào':'Zoom PTZ ra'} onPointerDown={e=>startMove(e,0,0,z)} onPointerUp={stopMove} onPointerCancel={stopMove}
    onLostPointerCapture={stopMove}>{z===1?'+':'−'}</button>)}</div>}
   {favorites&&<div className="compact-scenes">
    {data?.scenes.length?data.scenes.filter(s=>!s.missing).map(item=><button key={item.id} onClick={()=>void sync('sceneGo',item.id)}>
     {item.thumbnail&&<img src={item.thumbnail} alt=""/>}<span>{item.name}</span></button>):<small>Chưa có cảnh đã lưu</small>}
    <button onClick={()=>{setAdvanced(true);setFavorites(false);}}>Quản lý cảnh</button>
   </div>}
   <div className="compact-actions">
    {(sceneAvailable||!!data?.scenes.length)&&<button title="Cảnh yêu thích" aria-pressed={favorites} onClick={()=>setFavorites(!favorites)}><Star size={15}/></button>}
    <button title="Mở điều khiển nâng cao" onClick={()=>setAdvanced(true)}><Settings2 size={15}/></button>
   </div>
   {problem&&<small className="error-text" role="alert">{problem}</small>}
 </section>;
 return <section ref={root} className={'panel camera-control '+(fullscreen?'control-full':'')} role="dialog" aria-label={'Điều khiển nâng cao '+camera.name}
    onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
  <div className="section-head"><div><h2>{camera.name}</h2><p>{camera.source==='nvr'?(camera.nvrName||'NVR')+' · Kênh '+camera.channel:camera.ip}</p></div>
   <button className="icon-button" title="Đóng bảng điều khiển" onClick={()=>setAdvanced(false)}><X/></button></div>
  <div className="control-body">
   <div className="actions"><strong>Zoom kỹ thuật số</strong><button onClick={()=>action()?.digital(1)}>+</button>
    <button onClick={()=>action()?.digital(-1)}>−</button><button onClick={()=>action()?.digital(0)}>100%</button></div>
   {data&&<label>Khả năng xoay vật lý<select value={data.preferences.physical||'auto'} onChange={e=>{
    const physical=e.target.value as Prefs['physical'];stopMove();
    if(physical==='verified'&&!window.confirm('Bạn đã kiểm tra motor của đúng camera và lệnh dừng?'))return;
    void sync('controlPrefs',{physical});
   }}>
    <option value="auto">Tự động nhận diện</option><option value="fixed">Camera cố định</option>
    <option value="pending">Có PTZ, cần kiểm tra</option><option value="verified">Giao thức đã xác minh</option>
   </select></label>}
   {data&&<label>Giao thức điều khiển<select value={data.preferences.protocol} onChange={e=>{
    stopMove();const value=e.target.value as Prefs['protocol'];
    operate(async()=>{await sync('controlPrefs',{protocol:value});await inspect();});
   }}><option value="auto">Tự động</option><option value="onvif">ONVIF trên kênh hiện tại</option><option value="linked">Qua kênh liên kết đã chọn</option><option value="off">Tắt PTZ vật lý</option></select></label>}
   <button disabled={loading} onClick={()=>void inspect()}>{loading?'Đang kiểm tra…':'Kiểm tra khả năng điều khiển'}</button>
   {data&&<details><summary>Ánh xạ bộ điều khiển PTZ</summary>
    <p>Video kênh {camera.channel}. Chọn profile PTZ từ đúng thiết bị sau khi đối chiếu nguồn và motor.</p>
    <label>Kênh điều khiển<select value={mappedOwner} onChange={e=>{setOwner(e.target.value);setProfileToken('');}}>
     {data.owners.map(c=><option key={c.id} value={c.id}>{c.name} · Kênh {c.channel}</option>)}</select></label>
    <button disabled={loading} onClick={()=>operate(()=>mapController(false))}>Đọc profile của bộ điều khiển</button>
    {!!cap?.candidates.length&&<label>Profile PTZ<select value={profileToken} onChange={e=>setProfileToken(e.target.value)}>
     <option value="">Chọn profile đã đối chiếu</option>{cap.candidates.map(p=><option key={p.source+' '+p.profile} value={p.profile}>{p.name||p.profile} · Nguồn {p.source} · Nút {p.node||'—'}</option>)}</select></label>}
    <div className="actions"><button disabled={!chosen||loading} onClick={()=>{if(window.confirm('Xác nhận profile đã chọn điều khiển đúng motor của camera này?'))operate(()=>mapController(true));}}>Xác nhận ánh xạ</button>
    <button onClick={()=>operate(async()=>{await sync('controlPrefs',{mapping:null,protocol:'auto'});await inspect();})}>Dùng ánh xạ tự động</button></div>
   </details>}
   {cap?.pan&&cap.continuous&&<button onClick={()=>{if(!window.confirm('Thử xoay phải nhẹ trên đúng mắt đã xác minh, sau đó gửi lệnh dừng?'))return;
    operate(async()=>{const result=await call<{accepted:boolean;stopped:boolean;positionChanged:boolean}>('ptzTest115',camera.id);
     notify('Đã thử ONVIF: '+(result.accepted?'thiết bị nhận Move':'Move lỗi')+' · '+(result.stopped?'thiết bị nhận Stop':'Stop lỗi')+' · '+(result.positionChanged?'tọa độ thay đổi':'chưa xác nhận thay đổi tọa độ')+'. Kiểm tra hình ảnh để xác nhận motor.');});
   }}>Thử xoay ngắn và dừng</button>}
   {cap?.diagnostic&&<details className="control-diagnostics"><summary>Chẩn đoán ONVIF / PTZ</summary><pre>{cap.diagnostic}</pre>
    <button onClick={()=>operate(async()=>{await call('copyPtzDiagnostic',camera.id);notify('Đã sao chép chẩn đoán PTZ.');})}>Sao chép chẩn đoán</button></details>}
   {data?.controlCamera&&data.controlCamera!==camera.name&&<small>Điều khiển qua LAN đã liên kết · {data.controlCamera}</small>}
   {problem&&<p className="error-text" role="alert">{problem}</p>}
   {cap?.checked&&!cap.pan&&!cap.zoom&&!cap.twoWay&&!sceneAvailable&&<p>Kênh chưa công bố PTZ hoặc đàm thoại tương thích qua LAN.</p>}
   {cap&&(cap.pan||cap.zoom)&&data&&<>
    <div className="control-section"><h2>PTZ</h2>
     {cap.pan&&<div className="joystick">{arrows.map(([x,y,Icon,label])=><button type="button" key={label} title={label} disabled={!!y&&!cap.tilt}
       onPointerDown={e=>startMove(e,x,y,0)} onPointerUp={stopMove} onPointerCancel={stopMove} onLostPointerCapture={stopMove}><Icon size={17}/></button>)}</div>}
     <label>Tốc độ <input type="range" min=".1" max="1" step=".05" value={data.preferences.speed} onChange={e=>change({speed:Number(e.target.value)})}/></label>
     {cap.zoom&&<div className="actions"><strong>Zoom PTZ</strong>{([1,-1] as const).map(n=><button key={n} onPointerDown={e=>startMove(e,0,0,n)}
      onPointerUp={stopMove} onPointerCancel={stopMove} onLostPointerCapture={stopMove}>{n>0?'+':'−'}</button>)}</div>}
    </div>
   </>}
   {sceneAvailable&&data&&<div className="control-section">
    <h2>Cảnh yêu thích</h2><div className="actions"><input aria-label="Tên cảnh" placeholder="Tên góc quay" value={sceneName} onChange={e=>setSceneName(e.target.value)}/>
      <button disabled={!sceneName.trim()} onClick={()=>void sync('sceneSave',sceneName,action()?.thumbnail()||'')}>Lưu vị trí</button></div>
    <div className="control-scenes">{data.scenes.map(s=><button key={s.id} className={scene===s.id?'active':''} draggable
      onDragStart={e=>{mouseScene.current=s.id;e.dataTransfer.setData('application/fire-scene',s.id);}} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();dragScene(s.id);}}
      onClick={()=>{setScene(s.id);setSceneName(s.name);void sync('sceneGo',s.id);}} title={s.missing?'Preset đã mất khỏi thiết bị':s.name}>
      {s.thumbnail&&<img src={s.thumbnail} alt=""/>}<span>{s.name}{s.missing?' · Thiếu preset':''}</span></button>)}</div>
    <div className="actions"><button disabled={!cap.preset} onClick={()=>void sync('sceneSync')}>Đồng bộ preset</button>
     <button disabled={!current||!sceneName.trim()} onClick={()=>void sync('sceneRename',scene,sceneName)}>Đổi tên</button>
     <button disabled={!current||!sceneName.trim()} onClick={()=>void sync('sceneSave',sceneName,action()?.thumbnail()||'',scene)}>Cập nhật vị trí</button>
     <button disabled={!current} onClick={()=>{void sync('sceneRemove',scene,false);setScene('');}}>Bỏ khỏi danh sách</button>
     {current?.owned&&<button onClick={()=>{if(window.confirm('Xóa preset do FIRE đã tạo trên thiết bị?')){void sync('sceneRemove',scene,true);setScene('');}}}>Xóa preset trên thiết bị</button>}
     <button disabled={!current} onClick={()=>void sync('sceneZones',scene)}>Lưu vùng AI hiện tại</button>
    </div>
    <label>Home<select value={data.preferences.home} onChange={e=>change({home:e.target.value})}><option value="">Home từ thiết bị</option>{data.scenes.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <div className="actions"><button disabled={!data.preferences.home&&!cap.home} onClick={()=>void sync('sceneHome')}><Home size={14}/> Trở về Home</button>
    <label>Tự trở về <select value={data.preferences.returnAfter} onChange={e=>change({returnAfter:Number(e.target.value)})}>{[0,30,60,180,300,600,900].map(n=><option key={n} value={n}>{n?n+' giây':'Tắt'}</option>)}</select></label></div>
    <details><summary>Tuần tra theo cảnh</summary>
     {data.scenes.map(s=>{const step=data.preferences.patrol.find(p=>p.id===s.id);return <div className="actions" key={s.id}>
      <label className="inline-check"><input type="checkbox" checked={!!step} onChange={e=>change({patrol:e.target.checked?[...data.preferences.patrol,{id:s.id,seconds:15}]:data.preferences.patrol.filter(p=>p.id!==s.id)})}/>{s.name}</label>
      {step&&<><input type="number" min={3} max={600} value={step.seconds} aria-label={'Giây dừng '+s.name} onChange={e=>change({patrol:data.preferences.patrol.map(p=>p.id===s.id?{...p,seconds:Number(e.target.value)}:p)})}/>
       <button title="Tăng thứ tự tuần tra" onClick={()=>{const list=[...data.preferences.patrol],i=list.findIndex(p=>p.id===s.id);if(i>0){[list[i-1],list[i]]=[list[i],list[i-1]];change({patrol:list});}}}>↑</button></>}
     </div>;})}
     <div className="actions"><label>Bắt đầu<input type="time" value={data.preferences.start} onChange={e=>change({start:e.target.value})}/></label>
      <label>Kết thúc<input type="time" value={data.preferences.end} onChange={e=>change({end:e.target.value})}/></label></div>
     <label className="inline-check"><input type="checkbox" checked={data.preferences.loop} onChange={e=>change({loop:e.target.checked})}/> Lặp vòng</label>
     <label className="inline-check"><input type="checkbox" checked={data.preferences.resume} onChange={e=>change({resume:e.target.checked})}/> Tiếp tục 30 giây sau điều khiển tay</label>
     <div className="actions">{(['start','pause','resume','stop'] as const).map((cmd,i)=><button key={cmd} onClick={()=>void sync('patrol',cmd)}>{['Bắt đầu','Tạm dừng','Tiếp tục','Dừng'][i]}</button>)}</div>
    </details>
    {data.state&&<small>{data.state}</small>}
   </div>}
   {data&&<div className="control-section">
    <h2>Âm thanh</h2>
    <label>Âm lượng nghe<input type="range" min="0" max="1" step=".05" value={data.preferences.volume} onChange={e=>{const value=Number(e.target.value);action()?.volume(value);change({volume:value});}}/></label>
    <label>Loa Windows<select value={data.preferences.speaker} onChange={e=>{const id=e.target.value;operate(async()=>action()?.speaker(id));change({speaker:id});}}>
      <option value="">Mặc định</option>{devices.filter(d=>d.kind==='audiooutput'&&d.deviceId).map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||d.deviceId}</option>)}</select></label>
    {cap?.twoWay&&<>
     <label>Microphone<select value={data.preferences.mic} onChange={e=>change({mic:e.target.value})}><option value="">Mặc định</option>{devices.filter(d=>d.kind==='audioinput'&&d.deviceId).map(d=><option key={d.deviceId} value={d.deviceId}>{d.label||d.deviceId}</option>)}</select></label>
     <label>Gain microphone<input type="range" min="0" max="2" step=".05" disabled={talk!=='idle'} value={data.preferences.gain} onChange={e=>change({gain:Number(e.target.value)})}/></label>
     <label>Đàm thoại<select value={data.preferences.mode} onChange={e=>change({mode:e.target.value as Prefs['mode']})}><option value="hold">Giữ để nói</option><option value="toggle">Bấm bật/tắt</option></select></label>
     <button disabled={talk!=='idle'} onClick={()=>void testMic()}>Kiểm tra microphone cục bộ</button>
     <button disabled={latestStore.current.test===true} className={talk==='live'?'on-record':''}
      onPointerDown={e=>{if(data.preferences.mode==='hold'){e.currentTarget.setPointerCapture(e.pointerId);void startTalk();}}}
      onPointerUp={()=>{if(data.preferences.mode==='hold')endTalk();}} onPointerCancel={()=>endTalk()} onLostPointerCapture={()=>{if(data.preferences.mode==='hold')endTalk();}}
      onClick={()=>{if(data.preferences.mode==='toggle')void startTalk();}}>{talk==='idle'?<Mic/>:<MicOff/>}{talk==='idle'?data.preferences.mode==='hold'?'Giữ để nói':'Bắt đầu nói':talk==='live'?(latestStore.current.test?'Đang đo microphone cục bộ':'Microphone đang truyền'):'Đang nối microphone'}</button>
     {talk!=='idle'&&<><meter min="0" max="1" value={level}/><button onClick={()=>endTalk()}>Dừng microphone</button></>}
     <small>{cap.codecs.join(' / ')} · Mức microphone chỉ đo khi bạn bắt đầu đàm thoại.</small>
    </>}
   </div>}
  </div>
 </section>;
}
