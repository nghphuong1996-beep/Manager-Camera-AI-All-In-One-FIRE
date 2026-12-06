import { useCallback,useEffect,useRef,useState,type ReactNode } from 'react';
import { Shield,Camera as CameraIcon,Film,Download,Save,Send,Trash2,HardDrive,Plus,Eye,EyeOff,KeyRound } from 'lucide-react';
import { call,Camera,Crop,Settings } from './types';
import { Notify } from './live';
import {useAutoSave} from './autosave112';
import {clock,dateInput,dateTime,VideoCard} from './playback113';
import {AiPreview} from './ai-preview114';

type Zone={name:string;rect:Crop;type:'ignore'|'include'|'privacy'|'tripwire';start:string;end:string};
type Ai={personConfidence?:number;personFrames?:number;personLost?:number;personMinArea?:number;personSeconds?:number;level:'off'|'motion'|'person'|'full';sensitivity:number;minArea:number;minDuration:number;fps:number;confidence:number;presence:number;cooldown:number;
 classes:string[];zones:Zone[];fall:boolean;confirmSeconds:number;immobileSeconds:number;night:boolean;loiterSeconds:number;notify:string[];media:boolean;sendPhoto?:boolean;sendVideo?:boolean;telegram?:boolean};
const events:Record<string,string>={motion:'Chuyển động',person:'Phát hiện người',car:'Ô tô',motorcycle:'Xe máy',bicycle:'Xe đạp',dog:'Chó',cat:'Mèo',fall:'Nghi vấn té ngã',
 intrusion:'Xâm nhập vùng',tripwire:'Qua đường ảo',loiter:'Lưu lại lâu',night:'Ban đêm',immobile:'Bất động lâu',tamper:'Thay đổi góc nhìn',covered:'Camera có thể bị che',offline:'Offline',online:'Online',storage:'Ổ lưu gần đầy',recording:'Lỗi ghi'};
const isoDate=dateInput;
const gb=(n:number)=>(n/1024**3).toLocaleString('vi-VN',{maximumFractionDigits:2})+' GB';
type Snapshot={id:string;eventId:string;cameraId:string;type:'jpg'|'mp4';bytes:number;time:number};
type Event={id:string;cameraId:string;name:string;kind:string;start:number;severity:string;state:string;protected:number;recording?:boolean;data?:string};
type SecurityPrefs={interval:number;jpeg:number;pre:number;post:number;freeGb:number;snapshotDays:number;eventDays:number;emergencyDays:number;keepAwake:boolean};
type SecurityInfo={settings:SecurityPrefs;storage:{total:number;free:number;low:boolean;ringBytes:number;images:{cameraId:string;bytes:number}[];clips:{cameraId:string;bytes:number}[];recordings:{cameraId:string;bytes:number}[]};telemetry:{provider:string;aiMs:number;lastError:string}};
const assetURL=(id:string)=>'app://fire/events/media/'+id;
export function AiPanel({cameras,notify,preferred,onSelect,openGemini}:{cameras:Camera[];notify:Notify;preferred:string;onSelect:(id:string)=>void;openGemini:()=>void}) {
 const [bot,setBot]=useState<{enabled:boolean;media:boolean;hasToken:boolean}>();
 const [gemini,setGemini]=useState<{settings:{enabled:boolean};allowed:string[]}>();
 const [id,setId]=useState(preferred||cameras[0]?.id||''),[data,setData]=useState<Ai>(),[info,setInfo]=useState<SecurityInfo>(),[shot,setShot]=useState('');
 const [rect,setRect]=useState<Crop>(),begin=useRef<{x:number;y:number}|undefined>(undefined);
 const [loaded,setLoaded]=useState('');
 const [profile,setProfile]=useState('balanced'),[feedback,setFeedback]=useState<{kind:string;feedback:string;period:'day'|'night';total:number}[]>([]);
 useEffect(()=>{
  let alive=true;
  if(id){
   void call<string>('aiProfile120',id).then(value=>{if(alive)setProfile(value);}).catch(()=>{});
   setFeedback([]);
   void call<typeof feedback>('aiFeedback120',id).then(value=>{if(alive)setFeedback(value);}).catch(()=>{});
  }
  return()=>{alive=false;};
 },[id]);
 const applyProfile=(value:string,all=false)=>void call<string>('aiProfile120',id,value,all).then(setProfile).catch(error=>notify(error.message));
 const [falseRows,setFalseRows]=useState<{id:string;name:string;kind:string;start:number;data:string}[]>([]);
 useEffect(()=>{
  if(preferred)return;
  let current=true;
  void call<{aiCamera:string}>('livePrefs114').then(value=>{
   if(current&&cameras.some(c=>c.id===value.aiCamera))setId(value.aiCamera);
  }).catch(()=>{});
  return()=>{current=false;};
 },[]);
 useEffect(()=>{setFalseRows([]);},[id]);
 const [kind,setKind]=useState<Zone['type']>('include');
 useEffect(()=>{
  let active=true;setShot('');setRect(undefined);
  if(id)void call<Ai>('ai',id).then(next=>{if(active){setData(next);setLoaded(id);}}).catch(e=>notify(e.message));
  return()=>{active=false;};
 },[id,notify]);
 useEffect(()=>{const load=()=>{void call<SecurityInfo>('security').then(setInfo).catch(()=>{});void call<typeof bot>('telegramState').then(setBot).catch(()=>{});void call<typeof gemini>('geminiState115').then(setGemini).catch(()=>{});};load();const timer=setInterval(load,4000);return ()=>clearInterval(timer);},[]);
 const ready=!!data&&loaded===id;
 const save=useAutoSave({id,data},ready&&Object.values(data||{}).every(value=>typeof value!=='number'||Number.isFinite(value)),
  async draft=>{if(draft.data)await call('saveAi',draft.id,draft.data);},ready);
 if(!data||!ready)return <div className="empty-state">Thêm và chọn camera để cấu hình AI.</div>;
 const set=<K extends keyof Ai>(key:K,value:Ai[K])=>setData({...data,[key]:value});
 const toggle=(key:'classes'|'notify',value:string)=>set(key,data[key].includes(value)?data[key].filter(v=>v!==value):[...data[key],value]);
 const n=(name:keyof Ai,label:string,min:number,max:number,step=1)=><label key={name}>{label}<input type="number" min={min} max={max} step={step} value={Number(data[name])} onChange={e=>setData({...data,[name]:e.target.valueAsNumber})}/></label>;
 const advancedDefaults={personConfidence:.65,personFrames:3,personLost:6,personMinArea:.003,personSeconds:.65,minArea:2,minDuration:2,fps:2,confidence:.45,presence:2,cooldown:25,confirmSeconds:4,immobileSeconds:12,loiterSeconds:20};
 const zone=(i:number,value:Partial<Zone>)=>set('zones',data.zones.map((z,index)=>index===i?{...z,...value}:z));
 const current=cameras.find(c=>c.id===id);
 const permanent=!!current&&current.mode!=='off'&&current.recordEnabled!==false;
 const telegram=bot?.enabled===true&&bot.hasToken&&data.telegram!==false;
 const temporary=telegram&&bot?.media===true&&(!!(data.sendPhoto??data.media)||!!(data.sendVideo??data.media));
 const total=feedback.reduce((sum,row)=>sum+row.total,0);
 const reviewed=feedback.filter(row=>row.feedback!=='pending').reduce((sum,row)=>sum+row.total,0);
 const falseCount=feedback.filter(row=>row.feedback==='Báo động nhầm').reduce((sum,row)=>sum+row.total,0);
 return <>
  <div className="page-head"><div><h1>AI An ninh</h1><p>Phân tích cục bộ theo camera. Kết quả té ngã là tín hiệu nghi vấn.</p></div><button className="primary" onClick={()=>void save.flush()}><Save size={17}/> Lưu cấu hình AI</button><small role="status">{save.label}</small></div>
  <div className="ai-status115" role="status"><span>AI · {data.level==='off'?'Tắt':'Bật'}</span><span>Ghi hình vào ổ cứng · {permanent?'Bật':'Tắt'}</span><span>Telegram · {telegram?'Bật':'Tắt'}</span><span>Media tạm · {temporary?'Hoạt động':'Không hoạt động'}</span></div>
  {!permanent&&temporary&&<p className="notice">AI vẫn hoạt động khi được bật. Ảnh và video sự kiện chỉ được lưu tạm để gửi Telegram, sau đó tự giải phóng.</p>}
  <div className="ai-compact115">
  <div className="ai-config115">
  <div className="panel section"><div className="section-head"><div className="section-heading"><Shield/><div><h2>Cài đặt cơ bản</h2></div></div>
    <select aria-label="Camera AI" value={id} onChange={e=>{const next=e.target.value;void save.flush();setId(next);onSelect(next);}}>{cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
   <div className="prefs-body"><div className="form-grid three">
      <label className="toggle-row">Bật AI<input type="checkbox" checked={data.level!=='off'} onChange={e=>set('level',e.target.checked?'motion':'off')}/></label>
      <label>Chế độ<select value={data.level} onChange={e=>set('level',e.target.value as Ai['level'])}><option value="off">Tắt AI</option><option value="motion">Phát hiện chuyển động</option><option value="person">Phát hiện người</option><option value="full">Giám sát thông minh toàn diện</option></select></label>
      <label>Độ nhạy<select value={data.sensitivity<43?25:data.sensitivity>70?85:55} onChange={e=>set('sensitivity',Number(e.target.value))}><option value={25}>Thấp</option><option value={55}>Trung bình</option><option value={85}>Cao</option></select></label>
    </div>
    <div className="actions ai-profiles120">
     <label>Hồ sơ phân tích <select aria-label="Hồ sơ phân tích" value={profile} onChange={e=>applyProfile(e.target.value)}>
      <option value="balanced">Tối ưu thông minh</option><option value="accurate">Chính xác cao</option>
      <option value="efficient">Tiết kiệm tài nguyên</option><option value="custom">Tùy chỉnh</option>
     </select></label>
     <button onClick={()=>{if(window.confirm('Áp dụng hồ sơ phân tích cho toàn bộ camera?'))applyProfile(profile,true);}}>Áp dụng hồ sơ cho tất cả</button>
    </div>
    <div className="check-row">
      <label><input type="checkbox" checked={data.classes.includes('person')} onChange={()=>toggle('classes','person')}/>Phát hiện người</label>
      <label><input type="checkbox" checked={['car','motorcycle','bicycle'].some(k=>data.classes.includes(k))} onChange={e=>set('classes',[...data.classes.filter(k=>!['car','motorcycle','bicycle'].includes(k)),...(e.target.checked?['car','motorcycle','bicycle']:[])])}/>Phát hiện phương tiện</label>
      <label><input type="checkbox" checked={data.fall} onChange={e=>set('fall',e.target.checked)}/>Nghi vấn té ngã</label>
    </div>
    <details><summary>Phản hồi 30 ngày</summary>
     <p>{total} sự kiện · {reviewed} đã phản hồi · {falseCount} báo động nhầm đã xác nhận.</p>
     {!!falseCount&&<p>Xem lại loại sự kiện, giờ xảy ra và vùng giám sát trước khi điều chỉnh độ nhạy của camera này.</p>}
     {feedback.length>0&&<ul>{feedback.map(row=><li key={[row.kind,row.feedback,row.period].join(':')}>{events[row.kind]||row.kind} · {row.period==='day'?'Ngày (06–18 giờ)':'Đêm (18–06 giờ)'} · {row.feedback==='pending'?'Chưa phản hồi':row.feedback} · {row.total}</li>)}</ul>}
    </details>
    <details><summary>Cài đặt nâng cao</summary>
    <p>Độ tin cậy cao giảm nhận diện nhầm. Tốc độ phân tích lớn cần thêm tài nguyên. Các mốc thời gian dùng để lọc tín hiệu ngắn và gom cảnh báo.</p>
    <p>{info?.telemetry.provider||'Chưa chạy'} · Xử lý khung gần nhất {info?.telemetry.aiMs||0} ms {info?.telemetry.lastError}</p>
    <div className="form-grid three">
      {n('personConfidence','Độ tin cậy người',.3,.95,.01)}{n('personFrames','Số khung xác nhận người',3,8)}
      {n('personSeconds','Thời gian xác nhận người (giây)',.5,5,.1)}{n('personLost','Thời gian mất dấu (giây)',2,20)}
      {n('personMinArea','Diện tích người tối thiểu (tỉ lệ)',.0005,.12,.0005)}
      {n('sensitivity','Độ nhạy chuyển động',1,100)}{n('minArea','Vùng thay đổi tối thiểu (%)',.1,70,.1)}{n('minDuration','Thời gian chuyển động (giây)',.5,60,.5)}
      {n('fps','Tốc độ phân tích (khung/giây)',.5,5,.5)}{n('confidence','Độ tin cậy nhận diện',.15,.95,.05)}{n('presence','Hiện diện tối thiểu (giây)',.5,60,.5)}
      {n('cooldown','Khoảng cách thông báo (giây)',2,3600)}{n('loiterSeconds','Lưu lại lâu (giây)',5,300)}
    </div>
    <div className="check-row">{['person','car','motorcycle','bicycle','dog','cat'].map(value=><label key={value}><input type="checkbox" checked={data.classes.includes(value)} onChange={()=>toggle('classes',value)}/>{events[value]}</label>)}</div>
    <div className="check-row"><label><input type="checkbox" checked={data.night} onChange={e=>set('night',e.target.checked)}/>Chuyển động ban đêm</label>
    <label><input type="checkbox" checked={data.fall} onChange={e=>set('fall',e.target.checked)}/>Xác nhận tư thế trong chế độ toàn diện</label></div>
    {data.fall&&<div className="form-grid">{n('confirmSeconds','Xác nhận tư thế (giây)',1,30)}{n('immobileSeconds','Bất động (giây)',3,180)}</div>}
    <div className="actions"><button onClick={()=>setData({...data,...advancedDefaults,sensitivity:55})}>Khôi phục thông số khuyến nghị</button>
    <button onClick={()=>{if(window.confirm('Áp dụng ngưỡng nhận diện và độ nhạy này cho toàn bộ camera? Trạng thái AI, vùng giám sát và quyền gửi được giữ theo từng camera.'))void save.flush().then(()=>call('aiApplyBasic',id)).then(()=>notify('Đã lưu thông số chung.')).catch(e=>notify(e.message));}}>Áp dụng thông số chung</button></div>
    </details>
   </div></div>
  <div className="panel section"><div className="section-head"><h2>Thông báo Telegram theo camera</h2></div><div className="prefs-body">
   <label className="toggle-row"><span>Gửi thông báo Telegram</span><input type="checkbox" checked={data.telegram!==false} onChange={e=>set('telegram',e.target.checked)}/></label>
   <label className="toggle-row"><span>Gửi video sự kiện</span><input type="checkbox" checked={data.sendVideo??data.media} onChange={e=>set('sendVideo',e.target.checked)}/></label>
   <label className="toggle-row"><span>Báo chuyển động đã xác minh</span><input type="checkbox" checked={data.notify.includes('motion')} onChange={()=>toggle('notify','motion')}/></label>
   <label className="toggle-row"><span>Báo phát hiện người</span><input type="checkbox" checked={data.notify.includes('person')} onChange={()=>toggle('notify','person')}/></label>
   <details><summary>Loại cảnh báo khác và ảnh sự kiện</summary>
    <div className="check-row">{Object.entries(events).filter(([k])=>k!=='motion'&&k!=='person').map(([k,label])=><label key={k}><input type="checkbox" checked={data.notify.includes(k)} onChange={()=>toggle('notify',k)}/>{label}</label>)}</div>
    <label className="toggle-row"><span>Gửi ảnh sự kiện</span><input type="checkbox" checked={data.sendPhoto??data.media} onChange={e=>set('sendPhoto',e.target.checked)}/></label>
   </details>
   <div className="actions">
    <button onClick={()=>{if(window.confirm('Áp dụng quyền gửi Telegram của camera này cho tất cả camera đã lưu?'))void save.flush().then(()=>call('telegramApplyAll',id)).then(()=>notify('Đã lưu quyền Telegram cho các camera.')).catch(e=>notify(e.message));}}>Áp dụng tuỳ chọn gửi cho tất cả</button>
    <button onClick={()=>void save.flush().then(()=>call('telegramTestCamera','jpg',id)).then(()=>notify('Telegram đã nhận ảnh từ camera đã chọn.')).catch(e=>notify(e.message))}>Gửi ảnh thử</button>
    <button onClick={()=>void save.flush().then(()=>call('telegramTestCamera','mp4',id)).then(()=>notify('Telegram đã nhận video của camera đã chọn.')).catch(e=>notify(e.message))}>Gửi video thử</button>
   </div>
  </div></div>
  <section className="panel section"><div className="section-head"><div><h2>Gemini AI</h2><small>{gemini?.allowed.includes(id)?gemini.settings.enabled?'Camera đã cấp quyền · Gemini bật':'Camera đã cấp quyền · Gemini tắt':'Camera chưa cấp quyền'}</small></div>
   <button onClick={openGemini}>Mở cài đặt Gemini</button></div></section>
  </div>
  <div className="ai-preview115">
  {current&&<AiPreview key={id} camera={current} region={rect} onRegion={setRect} notify={notify}/>}
  <div className="panel section"><div className="section-head"><h2>Vùng giám sát</h2><button onClick={()=>void call<string>('aiSnapshot115',id).then(id=>id?setShot(id):notify('Bật phân tích và đợi camera có khung hình.')).catch(e=>notify(e.message))}><CameraIcon size={16}/> Lấy khung hình</button></div>
   <div className="prefs-body">
     {shot&&<div className="zone-canvas" onPointerDown={e=>{const r=e.currentTarget.getBoundingClientRect();begin.current={x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height};e.currentTarget.setPointerCapture(e.pointerId);}}
       onPointerMove={e=>{if(!begin.current)return;const r=e.currentTarget.getBoundingClientRect(),x=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),y=Math.min(1,Math.max(0,(e.clientY-r.top)/r.height)),a=begin.current;
        setRect({x:Math.min(x,a.x),y:Math.min(y,a.y),w:Math.abs(x-a.x),h:Math.abs(y-a.y)});}} onPointerUp={()=>{begin.current=undefined;}}>
        <img src={shot} draggable={false} alt="Khung hình để đặt vùng giám sát"/>
        {[...data.zones.map(z=>z.rect),...(rect?[rect]:[])].map((r,i)=><span key={i} style={{left:r.x*100+'%',top:r.y*100+'%',width:r.w*100+'%',height:r.h*100+'%'}}/>)}
     </div>}
     <div className="actions"><select value={kind} onChange={e=>setKind(e.target.value as Zone['type'])}><option value="include">Vùng quan sát</option><option value="ignore">Vùng bỏ qua</option><option value="privacy">Vùng riêng tư</option><option value="tripwire">Đường ảo giữa vùng</option></select>
       <button disabled={!rect||rect.w<.02||rect.h<.02||data.zones.length>=12} onClick={()=>{if(rect)set('zones',[...data.zones,{name:'Vùng '+(data.zones.length+1),rect,type:kind,start:'00:00',end:'00:00'}]);setRect(undefined);}}><Plus size={16}/> Thêm vùng đã vẽ</button></div>
     {data.zones.map((z,i)=><div className="actions" key={i}><input aria-label="Tên vùng" value={z.name} onChange={e=>zone(i,{name:e.target.value})}/><small>{{include:'Vùng giám sát',ignore:'Vùng bỏ qua',privacy:'Vùng riêng tư',tripwire:'Đường ảo'}[z.type]}</small>
       <input type="time" aria-label="Bắt đầu vùng" value={z.start} onChange={e=>zone(i,{start:e.target.value})}/><input type="time" aria-label="Kết thúc vùng" value={z.end} onChange={e=>zone(i,{end:e.target.value})}/>
       <button title="Bỏ vùng" onClick={()=>set('zones',data.zones.filter((_,index)=>index!==i))}><Trash2 size={15}/></button></div>)}
   </div></div>
  </div>
  </div>
  <section className="panel section"><div className="section-head"><h2>Báo động nhầm</h2>
   <button onClick={()=>void call<typeof falseRows>('aiFalse114',id).then(setFalseRows).catch(e=>notify(e.message))}>Xem phản hồi đã lưu</button></div>
   <div className="prefs-body"><small>Dùng phản hồi để đối chiếu vùng bỏ qua, kích thước và độ tin cậy. Các thông số do bạn xác nhận.</small>
   {falseRows.map(row=><div key={row.id} className="actions"><span>{clock(row.start)} · {row.name} · {events[row.kind]||row.kind}</span><EvidenceSummary data={row.data}/></div>)}</div>
  </section>

 </>;
}
export function EventTimeline({cameras,notify,camera,children}:{cameras:Camera[];notify:Notify;camera:string;children:ReactNode}) {
 const [date,setDate]=useState(isoDate),[kind,setKind]=useState(''),[scope,setScope]=useState('');
 const [result,setResult]=useState<{query:string;events:Event[];files:Snapshot[]}>(),[page,setPage]=useState(0),[order,setOrder]=useState('new');
 const [falseOnly,setFalseOnly]=useState(false),[lo,setLo]=useState('00:00'),[hi,setHi]=useState('23:59');
 const from=dateTime(date,lo),to=dateTime(date,hi)+60000;
 const query=JSON.stringify([from,to,camera,kind,falseOnly]),sequence=useRef(0);
 const refresh=useCallback(()=>{
  const request=++sequence.current;
  if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from)return;
  void Promise.all([call<Event[]>('eventList',from,to,camera,kind,falseOnly),call<Snapshot[]>('eventMedia',from,to,camera)])
   .then(([events,files])=>{if(request===sequence.current)setResult({query,events,files});})
   .catch(e=>{if(request===sequence.current)notify(e.message);});
 },[from,to,camera,kind,falseOnly,query,notify]);
 useEffect(()=>{refresh();const timer=setInterval(refresh,4500);return()=>{clearInterval(timer);sequence.current++;};},[refresh]);
 const rows=result?.query===query?result.events:[],files=result?.query===query?result.files:[];
 useEffect(()=>setPage(0),[date,camera,kind,scope,order,falseOnly,lo,hi]);
 const sources=new Map(cameras.map(c=>[c.id,c.source==='camera'?'lan':c.source]));
 const allow=(id:string)=>(!camera||camera===id)&&(camera||!scope||sources.get(id)===scope);
 const bucket=new Map<string,Snapshot[]>();
 for(const file of files)if(file.eventId){const items=bucket.get(file.eventId)||[];items.push(file);bucket.set(file.eventId,items);}
 const snapshots=files.filter(f=>!f.eventId&&f.type==='jpg'&&allow(f.cameraId));
 const filtered=rows.filter(e=>allow(e.cameraId)&&kind!=='snapshot'&&(!kind||e.kind===kind)&&(!falseOnly||e.state==='Báo động nhầm'));
 const cards=[...filtered.map(event=>({time:event.start,key:event.id,event})),
  ...(!falseOnly&&(!kind||kind==='snapshot')?snapshots.map(image=>({time:image.time,key:image.id,image})):[])].sort((a,b)=>order==='new'?b.time-a.time:a.time-b.time);
 const photos=files.filter(file=>file.type==='jpg'&&allow(file.cameraId)).map(file=>file.id);
 const show=(id:string)=>void call('archiveViewer',id,photos).catch(e=>notify(e.message));
 const max=Math.max(1,Math.ceil(cards.length/24)),at=Math.min(page,max-1);
 return <>
  <div className="panel section filters"><label>Ngày<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
   <label>Từ giờ<input type="time" value={lo} onChange={e=>setLo(e.target.value)}/></label><label>Đến giờ<input type="time" value={hi} onChange={e=>setHi(e.target.value)}/></label>
   {!camera&&<label>Nguồn<select value={scope} onChange={e=>setScope(e.target.value)}><option value="">Tất cả</option><option value="lan">LAN</option><option value="nvr">NVR</option></select></label>}
   <label>Loại<select value={kind} onChange={e=>setKind(e.target.value)}><option value="">Tất cả</option><option value="snapshot">Ảnh định kỳ</option>{Object.entries(events).map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>
   <label>Thứ tự<select value={order} onChange={e=>setOrder(e.target.value)}><option value="new">Mới nhất trước</option><option value="old">Cũ nhất trước</option></select></label>
   <label><input type="checkbox" checked={falseOnly} onChange={e=>setFalseOnly(e.target.checked)}/> Báo động nhầm</label>
   <button onClick={refresh}>Làm mới</button><button onClick={()=>void call('eventReport',from,to,camera,kind,falseOnly).catch(e=>notify(e.message))}><Download size={16}/> Báo cáo</button>
  </div>
  {children}
  <section className="panel section"><div className="section-head"><h2>Sự kiện và ảnh tĩnh</h2><span>{cards.length} mục</span></div>
   <div className="media-gallery">{cards.slice(at*24,(at+1)*24).map(card=>{
    const event='event' in card?card.event:undefined;
    const media=event?bucket.get(event.id)||[]:[('image' in card?card.image:undefined)].filter((x):x is Snapshot=>!!x);
    const pic=media.find(x=>x.type==='jpg'),clip=media.find(x=>x.type==='mp4');
    const name=event?.name||cameras.find(c=>c.id===pic?.cameraId)?.name||'Camera đã lưu';
    if(!pic&&clip)return <VideoCard key={card.key} item={{...clip,name,start:card.time,duration:0}} kind="Video sự kiện" event={event&&events[event.kind]} open={separate=>void call('archiveViewer',clip.id,[],separate===true).catch(e=>notify(e.message))}/>;
    return <article className="media-card event-entry" data-camera={event?.cameraId||pic?.cameraId} key={card.key}>
     {pic?<button className="media-preview" aria-label={'Xem ảnh '+name} onClick={()=>show(pic.id)}><img src={assetURL(pic.id)} alt="" loading="lazy"/></button>:
      <div className="media-preview"><div className="media-placeholder"><CameraIcon size={24}/>{event?.recording?'Đang ghi video sự kiện':'Sự kiện chưa có ảnh'}</div></div>}
     <div className="media-meta"><strong>{name}</strong><span>{clock(card.time)} · {event?events[event.kind]||event.kind:'Ảnh định kỳ'}</span>
      {event&&<small>{severityVi[event.severity]||event.severity} · {event.state||'Chưa xác nhận'}{event.protected?' · Đang bảo vệ':''}</small>}
      {event?.recording&&<small>Đang ghi video sự kiện</small>}
      {event?.data&&<EvidenceSummary data={event.data}/>}
      <div className="actions">{clip&&<button onClick={()=>void call('archiveViewer',clip.id).catch(e=>notify(e.message))}>Xem video</button>}
       {event&&<button onClick={()=>void call('eventMark',event.id,event.state||'Đã kiểm tra',!event.protected).then(refresh).catch(e=>notify(e.message))}>{event.protected?'Bỏ bảo vệ':'Bảo vệ'}</button>}</div>
     </div>
    </article>;
   })}</div>
   {!cards.length&&<p className="empty-state">Không tìm thấy sự kiện hoặc ảnh trong khoảng đã chọn.</p>}
   {max>1&&<div className="section-head gallery-pagination"><button disabled={!at} onClick={()=>setPage(at-1)}>Trang trước</button><span>Trang {at+1}/{max}</span>
     <button disabled={at+1>=max} onClick={()=>setPage(at+1)}>Trang sau</button></div>}
  </section>
 </>;
}
function EvidenceSummary({data}:{data:string}){
 try{
  const {evidence}=JSON.parse(data);
  if(!evidence)return null;
  return <small>{evidence.label?events[evidence.label]||evidence.label:'Khung AI'}{typeof evidence.confidence==='number'?' · '+Math.round(evidence.confidence*100)+'%':''} · Khung {clock(evidence.frameTime)}</small>;
 }catch{return null;}
}
type DeliveryStats={cameras:{id:string;name:string;reasons:string[];types:string[];samples:number;verified:number;sent:number;last:number;clip:string;capture?:{lastFrame:number;bufferReady:boolean;clipActive:boolean}}[];queued:number;events:number;media:{event:string;camera:string;name:string;type:string;state:string;bytes:number;at:number}[];grouped:{type:string;status:string;count:number;sendMs:number;waitMs:number}[];
 recent:{event:string;type:string;queued:number;started:number;finished:number;occurred:number;retry:number;status:string;name:string;brand:string;kind:string;camera:string;snapshot?:number;video?:number}[]};
const severityVi:Record<string,string>={Info:'Thông tin',Low:'Thấp',Medium:'Trung bình',High:'Cao',Emergency:'Khẩn cấp'};
type DeliveryEvent={id:string;camera:string;name:string;kind:string;start:number;verified:boolean;evidence?:number;clip:string;path:string;gemini:string;delivery:string;retry:number;reason:string;retryable:boolean};
const jobLabels:Record<string,string>={message:'Văn bản',jpg:'Ảnh',mp4:'Video',reminder:'Nhắc lại',gemini:'Phân tích Gemini'};
function TelegramDiagnostics({notify}:{notify:Notify}){
 const [info,setInfo]=useState<DeliveryStats>(),[which,setWhich]=useState(''),[cameras,setCameras]=useState<Camera[]>([]);
 useEffect(()=>{void call<{cameras:Camera[]}>('state').then(value=>setCameras(value.cameras)).catch(()=>{});},[]);
 const [date,setDate]=useState(dateInput),[scope,setScope]=useState(''),[details,setDetails]=useState<DeliveryEvent[]>([]);
 const load=()=>void call<DeliveryStats>('telegramDiagnostics').then(setInfo).catch(e=>notify(e.message));
 const loadEvents=()=>{
  const from=dateTime(date,'00:00');
  if(Number.isFinite(from))void call<DeliveryEvent[]>('telegramEventDiagnostics',which,from,from+86400000,scope).then(setDetails).catch(e=>notify(e.message));
 };
 useEffect(load,[]);
 useEffect(loadEvents,[date,which,scope]);
 return <section className="panel section"><div className="section-head"><h2>Chẩn đoán gửi Telegram</h2><div className="actions">
  <button onClick={()=>{load();loadEvents();}}>Làm mới</button>
  <button onClick={()=>void call('telegramCopyDiagnostic').then(()=>notify('Đã sao chép báo cáo Telegram.')).catch(e=>notify(e.message))}>Sao chép báo cáo</button>
 </div></div><div className="actions batch115">
 <select aria-label="Camera cần chẩn đoán Telegram" value={which} onChange={e=>setWhich(e.target.value)}><option value="">Chọn camera</option>{cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
 <button disabled={!which} onClick={()=>void call('telegramTestCamera','jpg',which).then(()=>{notify('Telegram đã nhận ảnh thử.');load();}).catch(e=>notify(e.message))}>Gửi ảnh thử</button>
 <button disabled={!which} onClick={()=>void call('telegramTestCamera','mp4',which).then(()=>{notify('Telegram đã nhận video thử.');load();}).catch(e=>notify(e.message))}>Gửi video thử</button>
 <button disabled={!which} onClick={()=>{if(window.confirm('Gửi lại các clip bị lỗi còn hợp lệ của camera đã chọn?'))void call<number>('telegramRetry115',which).then(n=>{notify(n?'Đã xếp hàng '+n+' mục.':'Không còn media lỗi có thể gửi lại.');load();loadEvents();}).catch(e=>notify(e.message));}}>Thử lại media lỗi</button>
 </div>{info&&<div className="prefs-body"><p>{info.events} sự kiện · {info.queued} mục đang chờ</p>
 <div className="table-scroll"><table><thead><tr><th>Camera</th><th>Điều kiện gửi video</th><th>7 ngày gần nhất</th><th>Clip gần đây</th></tr></thead>
 <tbody>{info.cameras.filter(row=>!which||row.id===which).map(row=><tr key={row.id}>
  <td>{row.name}</td><td>{row.reasons.length?row.reasons.map(reason=><small key={reason}>{reason}</small>):<strong>Đủ cài đặt gửi clip</strong>}<small>{row.types.join(', ')}</small></td>
  <td>{row.samples} sự kiện video · {row.verified} đủ bằng chứng · {row.sent} đã gửi{row.last>0&&<small>Gần nhất {clock(row.last)}</small>}</td>
  <td>{row.clip||'Chưa có clip được xử lý'}{row.capture&&<small>
   {row.capture.clipActive?'Đang tạo hoặc chờ clip':row.capture.bufferReady?'Bộ đệm clip đã sẵn sàng':'Bộ đệm chưa nhận video'} · {row.capture.lastFrame?'Khung AI lúc '+clock(row.capture.lastFrame):'Chưa nhận khung AI'}
  </small>}</td>
 </tr>)}</tbody></table></div>
 {info.grouped.map(item=><small key={item.type+item.status}>{jobLabels[item.type]||item.type} · {item.status} · {item.count} mục · Gửi trung bình {item.sendMs} ms · Chờ trung bình {item.waitMs} ms</small>)}
 {info.media?.filter(item=>!which||item.camera===which).slice(0,12).map(item=><small key={item.event+item.type}>{item.name} · {clock(item.at)} · {jobLabels[item.type]} · {item.state} {item.bytes>0&&' · '+(item.bytes/1024).toFixed(1)+' KB'}</small>)}
 <div className="table-scroll"><table><thead><tr><th>Camera / sự kiện</th><th>Ảnh / video</th><th>Hàng đợi</th><th>Trạng thái</th></tr></thead>
 <tbody>{info.recent.filter(row=>!which||row.camera===which).map(row=><tr key={row.event+row.type+row.started}><td>{row.name||row.camera} {row.brand&&'· '+row.brand} <small>{events[row.kind]||row.kind} · {row.occurred?clock(row.occurred):'—'}</small></td>
 <td>{row.snapshot?clock(row.snapshot):'—'} / {row.video?clock(row.video):'—'}</td>
 <td>{clock(row.queued)} · {clock(row.started)} → {clock(row.finished)}</td><td>{jobLabels[row.type]} · {row.status} · Thử lại {row.retry}</td></tr>)}</tbody></table></div>
 </div>}
 <div className="prefs-body">
  <div className="actions"><label>Ngày <input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>
   <label>Trạng thái <select value={scope} onChange={e=>setScope(e.target.value)}>
    <option value="">Tất cả</option><option value="verified">Đã xác minh</option><option value="review">Nghi vấn</option><option value="failed">Lỗi</option><option value="sent">Đã gửi</option>
   </select></label></div>
  {details.length>0&&<div className="table-scroll"><table><thead><tr><th>Sự kiện</th><th>AI và Gemini</th><th>Video</th><th>Lần gửi</th></tr></thead>
  <tbody>{details.map(item=><tr key={item.id}><td>{item.name} · {events[item.kind]||item.kind}<small>{clock(item.start)} · {item.id}</small></td>
   <td>{item.verified?'Đã xác minh':'Nghi vấn'} {item.evidence!==undefined&&' · '+item.evidence+'%'}<small>Gemini · {item.gemini}</small></td>
   <td>{item.clip}{item.path&&<small title={item.path}>{item.path}</small>}</td><td>{item.delivery} · Thử lại {item.retry}<small>{item.reason}</small>
    {item.retryable&&<button onClick={()=>{if(window.confirm('Gửi lại clip của đúng sự kiện này?'))void call<number>('telegramRetry115',item.camera,item.id).then(n=>{notify(n?'Đã xếp lại clip.':'Clip đã hết hạn hoặc đã được gửi.');loadEvents();}).catch(e=>notify(e.message));}}>Gửi lại clip</button>}</td>
  </tr>)}</tbody></table></div>}
 </div></section>;
}
type Bot={enabled:boolean;name:string;chat:string;media:boolean;hasToken:boolean;lastError:string;lastMessage:string;queued:number;authorized:{id:string;name:string}[];reminder:number;clipSeconds:number;verifiedFallback?:boolean;needsActivation?:boolean;botId?:string;botUsername?:string;pairingReset?:boolean};
export function BotPanel({notify}:{notify:Notify}) {
 const [bot,setBot]=useState<Bot>(),[token,setToken]=useState(''),[code,setCode]=useState(''),[chat,setChat]=useState(''),[username,setUsername]=useState('');
 const [pairUntil,setPairUntil]=useState(0),[showDiagnostics,setShowDiagnostics]=useState(false),[showToken,setShowToken]=useState(false),[saving,setSaving]=useState(false),[saveStatus,setSaveStatus]=useState('');
 const refresh=()=>void call<Bot>('telegramState').then(next=>{
  setBot(next);setUsername(next.botUsername||'');
  setChat(previous=>next.authorized.some(entry=>entry.id===next.chat)?next.chat:next.authorized.some(entry=>entry.id===previous)?previous:'');
 }).catch(e=>notify(e.message));
 useEffect(refresh,[]);
 useEffect(()=>{
  if(!pairUntil)return;
  const timer=window.setInterval(refresh,2500);
  const expires=window.setTimeout(()=>{setCode('');setPairUntil(0);},Math.max(0,pairUntil-Date.now()));
  return()=>{clearInterval(timer);clearTimeout(expires);};
 },[pairUntil]);
 const settings=bot&&{enabled:bot.enabled,name:bot.name,chat:bot.chat,media:bot.media,reminder:bot.reminder,clipSeconds:bot.clipSeconds,verifiedFallback:bot.verifiedFallback===true};
 const fingerprint=JSON.stringify(settings??null),baseline=useRef<string|undefined>(undefined);
 useEffect(()=>{if(!bot)return;if(baseline.current===undefined)baseline.current=fingerprint;else if(baseline.current!==fingerprint)setSaveStatus('Có thay đổi chưa lưu');},[fingerprint,!!bot]);
 const save=useAutoSave(settings,!!settings&&(!settings.chat||/^-?\d{3,25}$/.test(settings.chat))&&Number.isInteger(settings.reminder)&&settings.reminder>=0&&settings.reminder<=600,
  async next=>{if(next&&!bot?.needsActivation){setSaveStatus('Đang lưu…');try{await call('telegramPrefs112',next);baseline.current=JSON.stringify(next);setSaveStatus('Đã lưu');}catch(error){setSaveStatus('Lưu thất bại · '+(error instanceof Error?error.message:'Lỗi không xác định'));throw error;}}},!!bot);
 if(!bot)return <div className="empty-state">Đang mở cấu hình Telegram…</div>;
 const update=(value:Partial<Bot>)=>setBot({...bot,...value});
 const execute=(f:()=>Promise<unknown>)=>void f().catch(e=>notify(e.message));
 const saveManual=async()=>{
  setSaving(true);setSaveStatus('Đang lưu…');
  try{
   await save.flush();
   const value={enabled:bot.enabled,name:bot.name,chat:bot.chat,media:bot.media,reminder:bot.reminder,clipSeconds:bot.clipSeconds,verifiedFallback:bot.verifiedFallback===true,token:token.trim()||undefined};
   const result=await call<Bot>('telegramSave',value);
   baseline.current=JSON.stringify({enabled:result.enabled,name:result.name,chat:result.chat,media:result.media,reminder:result.reminder,clipSeconds:result.clipSeconds,verifiedFallback:result.verifiedFallback===true});
   setBot(old=>old?{...old,...result}:result);if(result.pairingReset)setChat('');setToken('');setShowToken(false);setSaveStatus(result.pairingReset?'Token thuộc Bot khác. Đã bỏ các Chat ghép nối cũ; hãy ghép nối Bot mới.':'Đã lưu cấu hình Telegram');
  }catch(error){setSaveStatus('Lưu thất bại · '+(error instanceof Error?error.message:'Lỗi không xác định'));throw error;}
  finally{setSaving(false);}
 };
 return <>
  <div className="page-head"><div><h1>Telegram Bot</h1><p>FIRE gửi cảnh báo hình ảnh khi AI cục bộ đã xác minh và video sự kiện đã hoàn tất.</p></div></div>
  <section className="panel section telegram-guide"><div className="section-head"><h2>Hướng dẫn kết nối và lấy ID Telegram chính</h2></div>
   <div className="prefs-body">
    <ol>
     <li><strong>Tạo bot.</strong> Mở @BotFather chính thức, gửi <code>/newbot</code>, đặt tên và username kết thúc bằng <code>bot</code>.</li>
     <li><strong>Kết nối vào ứng dụng.</strong> Dán Bot Token vào ô bên dưới. Bấm <strong>Xác minh getMe</strong> để kiểm tra username bot, bật bot rồi bấm <strong>Lưu cấu hình</strong>. Giữ Bot Token riêng.</li>
     <li><strong>Ghép nối tài khoản chính.</strong> Trên Telegram, đăng nhập bằng nick bạn muốn nhận cảnh báo. Mở chat riêng với bot vừa tạo, nhấn Start, rồi bấm <strong>Tạo mã ghép nối</strong> trong ứng dụng và gửi <code>/pair MÃ</code> cho bot.</li>
     <li><strong>Lấy và dùng ID.</strong> Bot trả về ID dạng số. Có thể gửi <code>/id</code> trong chat riêng để xem lại. Trong <strong>Chat đã cấp quyền</strong>, bấm <strong>Sao chép ID</strong> hoặc <strong>Dùng làm chat chính</strong>. ID này khác username <code>@ten</code>, số điện thoại và ID của bot.</li>
     <li><strong>Kiểm tra nhận tin.</strong> Chọn chat chính ở mục thử nghiệm và bấm <strong>Gửi tin thử</strong>. Muốn nhận video sự kiện tự động, bật gửi video và chọn loại sự kiện của từng camera trong AI An ninh.</li>
    </ol>
    <div className="actions"><button onClick={()=>execute(()=>call('telegramBotFather'))}>Mở @BotFather</button>
    {username&&<span role="status">Bot đã xác minh @{username}{bot.botId?' · ID '+bot.botId:''}</span>}</div>
   </div>
  </section>
  <section className="panel section"><div className="section-head"><div className="section-heading"><Send/><div><h2>Bot API</h2><p>Dữ liệu gửi đến Telegram qua Internet. Hội thoại bot không phải Secret Chat mã hóa đầu cuối.</p></div></div></div>
   <div className="prefs-body"><div className="form-grid">
    <label>Tên bot<input value={bot.name} onChange={e=>update({name:e.target.value})}/></label>
    <label>Bot Token<div className="path-input"><input aria-label="Bot Token" type={showToken?'text':'password'} autoComplete="new-password" spellCheck={false} value={token} placeholder={bot.hasToken?'Đã lưu an toàn · để trống để giữ Token':''} onChange={e=>setToken(e.target.value)}/><button type="button" aria-label={showToken?'Ẩn Bot Token':'Hiện Bot Token'} title={showToken?'Ẩn Bot Token':'Hiện Bot Token'} onClick={()=>setShowToken(v=>!v)}>{showToken?<EyeOff size={16}/>:<Eye size={16}/>}</button></div></label>
    <label>Chat ID nhận tự động<input value={bot.chat} onChange={e=>update({chat:e.target.value})} placeholder="Để trống để dùng các chat đã ghép nối"/></label>
    <label>Độ dài clip Telegram (giây)<select value={bot.clipSeconds} onChange={e=>update({clipSeconds:Number(e.target.value)})}>{[10,15,20,30,60].map(n=><option key={n}>{n}</option>)}</select></label>
    <label>Nhắc lại khẩn cấp sau (giây, 0 để tắt)<input type="number" min={0} max={600} value={bot.reminder} onChange={e=>update({reminder:Number(e.target.value)})}/></label>
   </div>
   {bot.needsActivation&&<p className="notice">Bot đã được nhập. Dừng worker trên máy cũ, xác minh getMe, sau đó bật bot và bấm Lưu cấu hình để chuyển máy.</p>}
   <small role="status">{saveStatus||save.label}</small>
   <label className="toggle-row"><span>Bật bot</span><input type="checkbox" checked={bot.enabled} onChange={e=>update({enabled:e.target.checked})}/></label>
   <label className="toggle-row"><span>Nhắn dự phòng khi AI đã xác minh và video xử lý thất bại</span><input type="checkbox" checked={bot.verifiedFallback===true} onChange={e=>update({verifiedFallback:e.target.checked})}/></label>
   <label className="toggle-row"><span>Bật gửi phương tiện cho các camera đã cho phép</span><input type="checkbox" checked={bot.media} onChange={e=>update({media:e.target.checked})}/></label>
   <div className="actions"><button onClick={()=>execute(async()=>{const reply=await call<{id:string;username:string;saved:boolean}>('telegramVerify',token);setUsername(reply.username);refresh();notify('Đã xác minh @'+reply.username+' · ID '+reply.id+(reply.saved?' · đã lưu định danh Bot':''));})}>Xác minh getMe</button>
    <button disabled={!bot.enabled||!bot.hasToken||!!bot.needsActivation} onClick={()=>execute(async()=>{const pair=await call<{code:string;until:number}>('telegramPair');setCode(pair.code);setPairUntil(pair.until);})}>Tạo mã ghép nối</button><button onClick={refresh}>Làm mới trạng thái</button></div>
   {code&&<div className="notice">Mở hội thoại riêng với bot và gửi <strong>/pair {code}</strong>. Mã có hiệu lực 5 phút.</div>}
   <small>{bot.queued} mục chờ gửi · {bot.lastError||bot.lastMessage||'Chưa có lần gửi'}</small>
   {bot.chat&&!bot.authorized.some(entry=>entry.id===bot.chat)&&<p className="notice" role="status">Chat ID chính đã lưu nhưng chưa có trong danh sách được cấp quyền. FIRE không tự cấp quyền theo ID; hãy ghép nối lại bằng bot này rồi chọn chat chính.</p>}
   <div className="actions telegram-save-row"><button type="button" disabled={saving||!bot.hasToken} onClick={()=>{setToken('');setShowToken(false);setSaveStatus('Sẽ dùng Token đã lưu bằng DPAPI.');}}><KeyRound size={16}/> Dùng lại Token đã lưu</button><button type="button" className="primary" disabled={saving} onClick={()=>execute(saveManual)}><Save size={16}/> {saving?'Đang lưu…':'Lưu cấu hình Telegram'}</button><span role="status">{saveStatus||save.label}</span></div>
  </div></section>
  <section className="panel section"><div className="section-head"><h2>Chat đã cấp quyền</h2></div><div className="prefs-body">
    {!bot.authorized.length&&<small>Chưa ghép nối. Dùng tài khoản Telegram chính gửi mã ghép nối cho bot.</small>}
    {bot.authorized.map(c=><div className="actions" key={c.id}><strong>{c.name}</strong><code>{c.id}</code>
      <button onClick={()=>execute(async()=>{await call('telegramCopyId',c.id);notify('Đã sao chép ID Telegram.');})}>Sao chép ID</button>
      <button disabled={bot.chat===c.id} onClick={()=>execute(async()=>{await call('telegramUsePrimary',c.id);setChat(c.id);refresh();notify('Đã lưu chat chính.');})}>{bot.chat===c.id?'Chat chính':'Dùng làm chat chính'}</button>
      <button onClick={()=>execute(async()=>{await call('telegramRevoke',c.id);refresh();})}>Thu hồi</button></div>)}
    <div className="actions"><select value={chat} onChange={e=>setChat(e.target.value)}><option value="">Chọn chat thử nghiệm</option>{bot.authorized.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
      {(['message','jpg','mp4'] as const).map((k,i)=><button key={k} disabled={!chat} onClick={()=>execute(async()=>{await call('telegramTest',k,chat);notify('Telegram xác nhận đã nhận.');refresh();})}>{['Gửi tin thử','Gửi ảnh thử','Gửi video thử'][i]}</button>)}</div>
  </div></section><details className="panel section settings-disclosure" onToggle={e=>setShowDiagnostics(e.currentTarget.open)}><summary>Lịch sử gửi của camera</summary>{showDiagnostics&&<TelegramDiagnostics notify={notify}/>}</details>
 </>;
}
export function StoragePanel({settings,notify}:{settings:Settings;notify:Notify}) {
 const [info,setInfo]=useState<SecurityInfo>(),[value,setValue]=useState<SecurityPrefs>();
 const load=()=>void call<SecurityInfo>('security').then(v=>{setInfo(v);setValue(v.settings);}).catch(e=>notify(e.message));
 useEffect(load,[]);
 if(!info||!value)return <div className="empty-state">Đang đọc thông tin ổ lưu…</div>;
 const storage=info.storage, sum=(items:{bytes:number}[])=>items.reduce((a,o)=>a+o.bytes,0);
 return <section className="panel section"><div className="section-head"><div className="section-heading"><HardDrive/><div><h2>Ghi hình thông minh và ổ lưu</h2><p>{settings.root||'AppData'} · Còn {gb(storage.free)} / {gb(storage.total)}</p></div></div><button onClick={load}>Làm mới</button></div>
  <div className="prefs-body"><p>Ảnh {gb(sum(storage.images))} · Video sự kiện {gb(sum(storage.clips))} · Đoạn ghi {gb(sum(storage.recordings))} · Bộ đệm RAM {gb(storage.ringBytes)}</p>
   {storage.low&&<p className="error-text">Ổ lưu dưới ngưỡng dung lượng trống.</p>}
   <div className="form-grid three"><label>Chu kỳ ảnh tĩnh (giây)<select value={value.interval} onChange={e=>setValue({...value,interval:Number(e.target.value)})}>{[5,10,15,30,60,120,300].map(i=><option key={i}>{i}</option>)}</select></label>
    {([['jpeg','Chất lượng JPEG'],['pre','Trước sự kiện (giây)'],['post','Sau sự kiện (giây)'],['freeGb','Ổ trống tối thiểu (GB)'],['snapshotDays','Ngày lưu ảnh'],['eventDays','Ngày lưu sự kiện'],['emergencyDays','Ngày lưu khẩn cấp']] as const).map(([k,t])=>
      <label key={k}>{t}<input type="number" value={value[k]} onChange={e=>setValue({...value,[k]:Number(e.target.value)})}/></label>)}
   </div><label className="toggle-row"><span>Giữ máy thức khi FIRE giám sát nền</span><input type="checkbox" checked={value.keepAwake} onChange={e=>setValue({...value,keepAwake:e.target.checked})}/></label>
   <button type="button" onClick={()=>void call<SecurityPrefs>('securitySettings',value).then(v=>{setValue(v);notify('Đã lưu chính sách ghi thông minh.');}).catch(e=>notify(e.message))}><Save size={16}/> Lưu chính sách</button>
  </div></section>;
}
