import {useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {Camera as CameraIcon,Download,Film,FolderOpen,Play,ExternalLink,ChevronLeft,ChevronRight,RefreshCw} from 'lucide-react';
import {call} from './types';
import type {Notify} from './live';

export const timeZone='Asia/Ho_Chi_Minh';
export const dateInput=()=>new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const dateTime=(date:string,time:string)=>Date.parse(date+'T'+time+'+07:00');
export const clock=(time:number)=>new Intl.DateTimeFormat('vi-VN',{timeZone,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(time);
export const dateLabel=(time:number)=>new Intl.DateTimeFormat('vi-VN',{timeZone,day:'2-digit',month:'2-digit',year:'numeric'}).format(time);
const types={always:'Liên tục',event:'Theo sự kiện',manual:'Thủ công',legacy:'Đoạn ghi cũ'};
type Item={id:string;cameraId:string;name:string;start:number;duration:number;bytes:number;scope:string;kind:keyof typeof types;eventKind?:string;telegram?:string};
type Content={rows:Item[]};
type Selection={url:string;duration:number;compatible:boolean;pending?:string};
export function PlaybackVideo({id,notify}:{id:string;notify:Notify}){
 const [result,setResult]=useState<Selection>(),[error,setError]=useState(''),[compat,setCompat]=useState(false),[speed,setSpeed]=useState(1);
 const [elapsed,setElapsed]=useState(0);
 const nativeHevc=!!document.createElement('video').canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"');
 const video=useRef<HTMLVideoElement>(null),resume=useRef<{time:number;paused:boolean;muted:boolean;volume:number}|undefined>(undefined);
 useEffect(()=>{
  const timer=setTimeout(()=>setElapsed(n=>n+1),1000);return()=>clearTimeout(timer);
 },[elapsed]);
 useEffect(()=>{
  let alive=true;setResult(undefined);setError('');setElapsed(0);
  void call<Selection>('archiveOpen',id,compat,nativeHevc,true).then(value=>{if(alive)setResult(value);}).catch(e=>{if(alive)setError(e.message);});
  return()=>{alive=false;};
 },[id,compat]);
 useEffect(()=>{
  const ticket=result?.pending;if(!ticket)return;
  let active=true;
  const load=()=>void call<string>('archiveProgress',id,ticket).then(state=>{
   if(!active)return;
   if(state==='failed'){setError('Chưa hoàn tất chuyển mã. Kiểm tra tệp hoặc mở lại video.');return;}
   if(state==='ready'){
    const el=video.current;
    if(el)resume.current={time:el.currentTime,paused:el.paused,muted:el.muted,volume:el.volume};
    setError('');
    setResult(old=>old?{...old,url:'app://fire/archive-cache/'+ticket,pending:undefined}:old);
   }
  }).catch(e=>{if(active)setError(e.message);});
  const timer=setInterval(load,1300);
  return()=>{active=false;clearInterval(timer);};
 },[id,result?.pending]);
 const seek=(value:number)=>{
  const el=video.current;
  if(el&&Number.isFinite(el.duration)&&el.duration>0)el.currentTime=Math.max(0,Math.min(el.duration,value));
 };
 const capture=async()=>{
  const el=video.current;if(!el?.videoWidth)return;
  const canvas=document.createElement('canvas');canvas.width=el.videoWidth;canvas.height=el.videoHeight;
  canvas.getContext('2d')?.drawImage(el,0,0);await call('snapshot',canvas.toDataURL('image/jpeg',.94));
 };
 if(error)return <div className="notice error" role="alert">{error}</div>;
 if(!result)return <div className="empty-state player-empty" role="status">{elapsed<2?'Đang mở video…':'Đang chuẩn bị bản phát tương thích nếu tệp cần chuyển mã… '+elapsed+' giây'}</div>;
 return <><video ref={video} autoPlay playsInline controls src={result.url}
   onLoadedMetadata={e=>{
    const el=e.currentTarget;el.playbackRate=speed;
    const prior=resume.current;resume.current=undefined;
    if(prior){
     el.muted=prior.muted;el.volume=prior.volume;
     if(prior.time>0&&Number.isFinite(el.duration))el.currentTime=Math.min(prior.time,Math.max(0,el.duration-.05));
     if(prior.paused&&prior.time>0)el.pause();else void el.play().catch(()=>{});
    }
   }}
   onError={()=>{if(result.pending)return;if(!compat&&!result.compatible)setCompat(true);else setError('Không phát được video. Kiểm tra ổ lưu hoặc xác minh lại tệp.');}}/>
  <div className="actions playback-actions">
   <button onClick={()=>seek((video.current?.currentTime||0)-10)}>−10 giây</button>
   <button onClick={()=>seek((video.current?.currentTime||0)+10)}>+10 giây</button>
   <select aria-label="Tốc độ phát" value={speed} onChange={e=>{const next=Number(e.target.value);setSpeed(next);if(video.current)video.current.playbackRate=next;}}>{[.5,1,2,4].map(v=><option key={v} value={v}>{v}×</option>)}</select>
   <button title="Chụp khung hình" onClick={()=>void capture().catch(e=>notify(e.message))}><CameraIcon size={16}/></button>
   <button onClick={()=>void call('archiveExport',id).catch(e=>notify(e.message))}><Download size={16}/> Xuất MP4</button>
   <button onClick={()=>void call('archiveReveal',id).catch(e=>notify(e.message))}><FolderOpen size={16}/> Vị trí tệp</button>
   {result.compatible&&<small>{result.pending?'Đang phát dần. Tua đầy đủ khi chuẩn bị xong.':'Đang phát bản tương thích H.264'}</small>}
  </div>
 </>;
}
export function UnifiedPlayback({camera,notify,children}:{camera:string;notify:Notify;children:ReactNode}){
 const [date,setDate]=useState(dateInput),[from,setFrom]=useState('00:00'),[to,setTo]=useState('23:59');
 const [scope,setScope]=useState(''),[kind,setKind]=useState(''),[eventKind,setEventKind]=useState(''),[data,setData]=useState<{query:string;rows:Item[]}>();
 const [order,setOrder]=useState('new'),[page,setPage]=useState(0);
 const [warning,setWarning]=useState('');
 const start=dateTime(date,from),end=dateTime(date,to)+60000;
 const source=camera?'':scope,query=JSON.stringify([start,end,camera,source,kind,eventKind]);
 const loading=useRef(0);
 const load=useCallback(async()=>{
  const request=++loading.current;
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){setWarning('Chọn khoảng giờ hợp lệ.');return;}
  try{
   const result=await call<Content>('archiveList',start,end,camera,source,kind,eventKind);
   if(request===loading.current){setData({query,rows:result.rows});setWarning('');}
  }catch(e){if(request===loading.current)setWarning((e as Error).message);}
 },[start,end,camera,source,kind,eventKind,query]);
 useEffect(()=>{void load();const timer=setInterval(()=>void load(),5000);return()=>{clearInterval(timer);loading.current++;};},[load]);
 useEffect(()=>setPage(0),[start,end,camera,scope,kind,eventKind,order]);
 const pick=(item:Item,separate=false)=>void call('archiveViewer',item.id,[],separate).catch(e=>notify(e.message));
 const rows=data?.query===query?data.rows:[];
 const sorted=order==='new'?rows:[...rows].reverse(),size=24,max=Math.max(1,Math.ceil(sorted.length/size)),at=Math.min(page,max-1);
 const labels:Record<string,string>={motion:'Chuyển động',person:'Phát hiện người',fall:'Nghi vấn té ngã',intrusion:'Xâm nhập vùng',offline:'Mất kết nối',online:'Kết nối lại',
  car:'Ô tô',motorcycle:'Xe máy',bicycle:'Xe đạp',dog:'Chó',cat:'Mèo',tripwire:'Qua đường ảo',loiter:'Hiện diện lâu',immobile:'Bất động',covered:'Camera bị che'};

 const dayMs=86400000;
 const selectedDay=dateTime(date,'12:00'),validDay=Number.isFinite(selectedDay);
 const monday=validDay?selectedDay-(new Date(selectedDay).getUTCDay()+6)%7*dayMs:0;
 const inputFormat=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
 const weekdayFormat=new Intl.DateTimeFormat('vi-VN',{timeZone,weekday:'short'});
 const groups=new Map<string,Item[]>();
 for(const item of sorted.slice(at*size,(at+1)*size)){
  const hour=clock(item.start).slice(0,2)+':00';
  const group=groups.get(hour);
  if(group)group.push(item);else groups.set(hour,[item]);
 }

 return <>
  <section className="panel archive-calendar" aria-label="Lịch xem lại">
   <div className="calendar-date"><label>Ngày <input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
    <button title="Tuần trước" aria-label="Tuần trước" disabled={!validDay} onClick={()=>setDate(inputFormat.format(selectedDay-7*dayMs))}><ChevronLeft size={16}/></button></div>
   <div className="calendar-week">{validDay&&Array.from({length:7},(_,i)=>{
    const day=monday+i*dayMs,value=inputFormat.format(day);
    return <button key={value} aria-pressed={date===value} aria-label={dateLabel(day)} onClick={()=>setDate(value)}>
     <strong>{Number(value.slice(-2))}</strong><span>{weekdayFormat.format(day)}</span>
    </button>;
   })}</div>
   <div className="calendar-next"><button title="Tuần sau" aria-label="Tuần sau" disabled={!validDay} onClick={()=>setDate(inputFormat.format(selectedDay+7*dayMs))}><ChevronRight size={16}/></button>
    <button onClick={()=>void load()}><RefreshCw size={16}/> Làm mới</button></div>
  </section>
  <div className="panel section filters archive-filters">
   <label>Từ giờ<input type="time" value={from} onChange={e=>setFrom(e.target.value)}/></label>
   <label>Đến giờ<input type="time" value={to} onChange={e=>setTo(e.target.value)}/></label>
   {!camera&&<label>Nguồn<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">Tất cả</option><option value="lan">LAN</option><option value="nvr">NVR</option></select></label>}
   <label>Loại sự kiện<select value={eventKind} onChange={e=>setEventKind(e.target.value)}><option value="">Tất cả</option>{Object.entries(labels).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
   <label>Loại ghi<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">Tất cả</option>{Object.entries(types).map(([v,name])=><option key={v} value={v}>{name}</option>)}</select></label>
  </div>
  {warning&&<div className="notice error" role="alert">{warning}</div>}
  {children}
  <section className="panel section"><div className="section-head"><h2>Thư viện video <small className="count">{rows.length}</small></h2>
    <label>Sắp xếp<select value={order} onChange={e=>setOrder(e.target.value)}><option value="new">Mới nhất trước</option><option value="old">Cũ nhất trước</option></select></label>
   </div>
   {groups.size?[...groups].map(([hour,items])=><div className="archive-hour" key={hour}>
    <div className="archive-hour-heading"><time>{hour}</time></div>
    <div className="media-gallery">{items.map(item=><VideoCard key={item.id} item={item} kind={types[item.kind]}
      event={labels[item.eventKind||'']} open={separate=>pick(item,separate)}/>)}</div>
   </div>):
    <p className="empty-state">Không có video trong thời gian và bộ lọc đã chọn.</p>}
   {max>1&&<div className="section-head gallery-pagination"><button disabled={!at} onClick={()=>setPage(at-1)}>Trang trước</button><span>Trang {at+1}/{max}</span>
    <button disabled={at+1>=max} onClick={()=>setPage(at+1)}>Trang sau</button></div>}
  </section>
 </>;
}
type Thumb={url:string;duration:number;codec:string;audio:string;status:string};
const thumbs=new Map<string,Thumb>();
const fileSize=(bytes:number)=>bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toLocaleString('vi-VN',{maximumFractionDigits:1})+' KB':(bytes/1048576).toLocaleString('vi-VN',{maximumFractionDigits:2})+' MB';
export function VideoCard({item,kind,event,open}:{item:Pick<Item,'id'|'name'|'start'|'duration'|'bytes'|'cameraId'|'telegram'>;kind:string;event?:string;open:(separate?:boolean)=>void}){
 const target=useRef<HTMLElement>(null);
 const [thumb,setThumb]=useState(()=>thumbs.get(item.id)),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  if(!target.current||thumb)return;
  let active=true;setError('');
  const observer=new IntersectionObserver(entries=>{
   if(!entries.some(x=>x.isIntersecting))return;
   observer.disconnect();
   void call<Thumb>('archiveThumb',item.id).then(value=>{
    if(thumbs.size>=400)thumbs.delete(thumbs.keys().next().value!);
    thumbs.set(item.id,value);if(active)setThumb(value);
   }).catch(e=>{if(active)setError(e.message);});
  },{rootMargin:'100px'});
  observer.observe(target.current);
  return()=>{active=false;observer.disconnect();};
 },[item.id,retry,thumb]);
 const duration=thumb?.duration||item.duration;
 return <article ref={target} className="media-card" data-camera={item.cameraId}>
  <button className="media-preview" aria-label={'Phát video '+item.name+' '+clock(item.start)} onClick={e=>open(e.shiftKey)}>
   {thumb?<img src={thumb.url} alt="" onError={()=>{thumbs.delete(item.id);setThumb(undefined);}} loading="lazy"/>:
    <span className="media-placeholder"><Film size={25}/>{error?'Chưa có ảnh từ video':'Đang lấy khung hình'}</span>}
   <span className="play-icon"><Play size={19}/></span><time className="media-frame-time">{clock(item.start)}</time>
  </button>
  <div className="media-meta"><strong title={item.name}>{item.name}</strong><time>{clock(item.start)}{duration?' – '+clock(item.start+duration*1000):''}</time>
   <small>{kind}{event?' · '+event:''}</small><small>{duration?Math.round(duration)+' giây · ':''}{fileSize(item.bytes)}{thumb?' · '+thumb.codec.toUpperCase():''}</small>
   {item.telegram&&<small title={'Telegram · '+item.telegram}>Telegram · {item.telegram}</small>}
   {error&&<small className="error-text" title={error}>{error}</small>}
   <button className="icon-button" title="Mở cửa sổ mới" onClick={()=>open(true)}><ExternalLink size={14}/></button>
   {error&&<button onClick={()=>setRetry(x=>x+1)}>Tải lại ảnh</button>}
  </div>
 </article>;
}

type Totals={known:number;valid:number;invalid:number;orphan:number;ready:number;recovered:number;incomplete:number;missing:number};
export function RecoveryPanel({root,notify}:{root:string;notify:Notify}){
 const [busy,setBusy]=useState(false),[data,setData]=useState<Totals>();
 const go=(method:string,apply=false)=>{
  setBusy(true);
  void (async()=>{
   if(method==='archiveScan')setData(await call<Totals>(method,apply));
   else {await call(method);if(method==='archiveWrite')notify('Thư mục cho phép tạo và xóa tệp kiểm tra.');}
  })().catch(e=>notify(e.message)).finally(()=>setBusy(false));
 };
 return <section className="panel section"><div className="section-head"><h2>Kiểm tra dữ liệu ghi hình</h2></div>
 <div className="prefs-body"><p>{root||'Chưa chọn thư mục lưu'}</p><div className="actions">
  <button disabled={busy} onClick={()=>go('archiveScan')}>Quét và kiểm tra phát video</button>
  <button disabled={busy} onClick={()=>go('archiveScan',true)}>Khôi phục chỉ mục video xác định được</button>
  <button disabled={!root||busy} onClick={()=>go('archiveFolder')}>Mở thư mục ghi hình</button>
  <button disabled={!root||busy} onClick={()=>go('archiveWrite')}>Kiểm tra quyền ghi</button>
 </div>{busy&&<p role="status">Đang kiểm tra tệp bằng FFprobe và FFmpeg…</p>}
 {data&&<p role="status">Đã có chỉ mục {data.known} · Phát được {data.valid} · Thiếu hoặc lỗi {data.invalid+data.missing} · Có thể phục hồi {data.ready} · Đã phục hồi {data.recovered} · Chưa rõ nguồn {data.orphan} · Đoạn tạm {data.incomplete}</p>}</div></section>;
}
