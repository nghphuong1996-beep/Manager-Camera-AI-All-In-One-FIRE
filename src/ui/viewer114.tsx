import {useEffect,useState} from 'react';
import {ChevronLeft,ChevronRight,Download,Maximize,Minus,Plus,X} from 'lucide-react';
import {call} from './types';
import {clock,dateLabel,PlaybackVideo} from './playback113';

type Pick={id:string;name:string;start:number;type:'jpg'|'mp4';count:number;index:number};
export function LocalViewer(){
 const [item,setItem]=useState<Pick>(),[notice,setNotice]=useState(''),[zoom,setZoom]=useState(1);
 const move=(step:number)=>void call<Pick>('viewerNavigate',step).then(next=>{setItem(next);setZoom(1);setNotice('');}).catch(error=>setNotice(error.message));
 useEffect(()=>{
  let active=true;
  void call<Pick>('viewerState').then(next=>{if(active)setItem(next);}).catch(e=>{if(active)setNotice(e.message);});
  return()=>{active=false;};
 },[]);
 useEffect(()=>{
  const keys=(e:KeyboardEvent)=>{if(e.key==='ArrowLeft'&&item?.type==='jpg'&&item.index>0)move(-1);
   if(e.key==='ArrowRight'&&item?.type==='jpg'&&item.index+1<item.count)move(1);};
  window.addEventListener('keydown',keys);return()=>window.removeEventListener('keydown',keys);
 },[item]);
 return <main className="local-viewer">
  <header><div><h1>{item?.name||'Xem lại camera'}</h1>{item&&<small>{dateLabel(item.start)} · {clock(item.start)}</small>}</div>
   <button title="Đóng cửa sổ phát" aria-label="Đóng cửa sổ phát" onClick={()=>void call('viewerClose')}><X size={18}/></button>
  </header>
  {item?.type==='mp4'&&<PlaybackVideo key={item.id} id={item.id} notify={setNotice}/>}
  {item?.type==='jpg'&&<>
   <div className="photo-stage" onWheel={e=>setZoom(z=>Math.min(4,Math.max(1,z+(e.deltaY<0?.25:-.25))))}>
    <img alt={'Ảnh '+item.name} src={'app://fire/events/media/'+item.id} style={{width:zoom*100+'%',height:zoom*100+'%'}}
     onError={()=>setNotice('Tệp ảnh thiếu hoặc ổ lưu không còn truy cập được.')}/>
   </div>
   <div className="actions playback-actions">
    <button title="Ảnh trước" disabled={item.index<=0} onClick={()=>move(-1)}><ChevronLeft size={17}/></button>
    <small>{item.index>=0?item.index+1+' / '+item.count:'Ảnh đã chọn'}</small>
    <button title="Ảnh sau" disabled={item.index<0||item.index+1>=item.count} onClick={()=>move(1)}><ChevronRight size={17}/></button>
    <button title="Thu nhỏ ảnh" onClick={()=>setZoom(z=>Math.max(1,z-.25))}><Minus size={16}/></button>
    <button onClick={()=>setZoom(1)}>{Math.round(zoom*100)}%</button>
    <button title="Phóng to ảnh" onClick={()=>setZoom(z=>Math.min(4,z+.25))}><Plus size={16}/></button>
    <button title="Toàn màn hình" onClick={()=>void document.querySelector('.photo-stage')?.requestFullscreen()}><Maximize size={16}/></button>
    <button onClick={()=>void call('eventExport',item.id).catch(e=>setNotice(e.message))}><Download size={16}/> Lưu bản sao</button>
   </div>
  </>}
  {!item&&!notice&&<div className="empty-state" role="status">Đang mở tệp…</div>}
  {notice&&<div role="alert" className="notice error">{notice}</div>}
 </main>;
}
