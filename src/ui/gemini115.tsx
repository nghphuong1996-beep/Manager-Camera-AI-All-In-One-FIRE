import {useEffect,useRef,useState} from 'react';
import {BookOpen,Check,ExternalLink,Eye,EyeOff,KeyRound,FlaskConical,X} from 'lucide-react';
import {call,type Camera} from './types';
import type {Notify} from './live';

type Scope='all'|'selected';
type Prefs={enabled:boolean;scope:Scope;autoNew:boolean;mode:'auto'|'image'|'video';notify:boolean;allowFlash:boolean;daily:number;perCamera:number;concurrent:number;cooldown:number;videoDaily:number;maxTokens:number};
type Analysis={status:string;result?:{vietnameseSummary:string;evidenceDescription:string;uncertainty:string;possibleFalseAlarm:boolean};error?:string;ms:number;tokens:number;calls:number;model:string};
type State={settings:Prefs;hasKey:boolean;allowed:string[];connection:string;lastError:string;requests:number;tokens:number;images:number;videos:number;work:number;pending:number;pausedUntil:number;
 completed:number;failed:number;average:number;pendingCameras:string[];perCamera:{id:string;calls:number}[];recent:(Analysis&{id:string;time:number;kind:string})[]};
type Asset={id:string;type:'jpg'|'mp4';time:number;kind:string};
type HelpPage='setup'|'key'|'pricing'|'quota'|'terms';
const stamp=(time:number)=>new Date(time).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
const helpLinks:{id:HelpPage;title:string}[]=[
 {id:'setup',title:'Tạo API Key'},{id:'key',title:'Tài liệu API Key'},{id:'pricing',title:'Bảng giá'},{id:'quota',title:'Hạn mức API'},{id:'terms',title:'Điều khoản và quyền riêng tư'},
];
const guide=[
 'Mở Google AI Studio bằng nút Lấy Gemini API Key.',
 'Đăng nhập bằng tài khoản Google trong trình duyệt.',
 'Mở API Keys và chọn Create API key.',
 'Chọn Project hiện có hoặc tạo Project mới nếu cần.',
 'Đặt tên khóa Manager Camera AI All In One.',
 'Sao chép API Key. Khóa mới có thể bắt đầu bằng AQ và chứa dấu chấm.',
 'Quay lại phần mềm.',
 'Mở tab Telegram & Gemini AI.',
 'Dán khóa vào ô Gemini API Key.',
 'Bấm Kiểm tra API Key.',
 'Bật Gemini AI.',
 'Chọn toàn bộ camera hoặc các camera được phép gửi dữ liệu.',
 'Bấm Lưu và áp dụng rồi xác nhận quyền gửi.',
 'Phân tích thử từ một camera thực tế đã được cấp quyền.',
];
const errors=[
 ['Khóa không hợp lệ hoặc thiếu quyền','Sao chép lại khóa đang hoạt động. Kiểm tra khóa đã được cấp quyền cho Gemini API trong Project.'],
 ['Project chưa cấu hình hoặc thanh toán','Mở Project trong AI Studio để kiểm tra trạng thái, quyền truy cập và phương thức thanh toán nếu gói yêu cầu.'],
 ['Hết hạn mức','Xem mục Hạn mức API. Giảm số lượt hoặc đợi hạn mức Google được làm mới.'],
 ['Model không khả dụng','Kiểm tra lại khóa và Project. FIRE tự chọn Flash-Lite ổn định và chỉ dùng Flash chuẩn khi bạn cho phép.'],
 ['Mất Internet hoặc dịch vụ chậm','Thử lại khi kết nối ổn định. Hệ thống tiếp tục dùng AI cục bộ.'],
];

export function GeminiPanel({camera,cameras,notify}:{camera:string;cameras:Camera[];notify:Notify}){
 const [state,setState]=useState<State>(),[draft,setDraft]=useState<Prefs>();
 const [key,setKey]=useState(''),[show,setShow]=useState(false),[busy,setBusy]=useState(false),[selected,setSelected]=useState<string[]>([]);
 const [current,setCurrent]=useState(camera||cameras[0]?.id||'');
 const [assets,setAssets]=useState<Asset[]>([]),[asset,setAsset]=useState(''),[result,setResult]=useState<Analysis>();
 const guideDialog=useRef<HTMLDialogElement>(null),keyField=useRef<HTMLInputElement>(null);
 const own=state?.allowed.includes(current);
 useEffect(()=>{
  setResult(undefined);setAsset('');setAssets([]);
  let active=true;
  const fetchState=()=>void call<State>('geminiState115',current).then(value=>{
   if(active){setState(value);setDraft(old=>old||value.settings);}
  }).catch(()=>{});
  fetchState();const timer=window.setInterval(fetchState,2300);
  return()=>{active=false;clearInterval(timer);};
 },[current]);
 const refresh=()=>void call<State>('geminiState115',current).then(setState).catch(()=>{});
 const act=(action:()=>Promise<unknown>)=>{
  setBusy(true);void action().catch(error=>notify(error.message)).finally(()=>{setBusy(false);refresh();});
 };
 const open=(page:HelpPage)=>void call('geminiHelp116',page).catch(error=>notify(error.message));
 const combine=()=>{
  if(!draft)return;
  const ids=draft.scope==='all'?cameras.map(c=>c.id):selected;
  if(!ids.length){notify('Chọn ít nhất một camera để cấp quyền Gemini.');return;}
  if(!window.confirm('Cấp quyền cho '+ids.length+' camera? Ảnh hoặc video sự kiện đã xử lý vùng riêng tư từ các camera này sẽ được gửi tới Google khi Gemini được bật.'))return;
  const grant={scope:draft.scope,ids,confirmed:true};
  save(grant);
 };
 const save=(grant?:{scope:Scope;ids:string[];confirmed:boolean})=>act(async()=>{
  if(!draft)return;
  const value=await call<State>('geminiSave115',draft,key.trim()||undefined,grant);
  setState(value);setDraft(value.settings);setKey('');setShow(false);
  notify(grant?'Đã lưu và cấp quyền '+grant.ids.length+' camera.':'Đã lưu cấu hình Gemini.');
 });
 const permit=(ids:string[],allowed:boolean)=>{
  if(allowed&&!window.confirm('Cho phép gửi ảnh hoặc clip ngắn từ '+ids.length+' camera đã chọn tới Google Gemini?'))return;
  act(async()=>{const value=await call<State>('geminiAllow115',ids,allowed,allowed);setState(value);notify(allowed?'Đã cấp quyền camera.':'Đã thu hồi quyền camera.');});
 };
 if(!state||!draft)return <div className="panel section prefs-body">Đang tải cấu hình Gemini…</div>;
 const change=<K extends keyof Prefs>(k:K,v:Prefs[K])=>setDraft({...draft,[k]:v});
 const granted=cameras.filter(c=>state.allowed.includes(c.id)).length;
 const offered=draft.scope==='all'?cameras: cameras.filter(c=>selected.includes(c.id));
 const newGrants=offered.filter(c=>!state.allowed.includes(c.id)).length;
 const pending=cameras.filter(c=>state.pendingCameras.includes(c.id));
 return <section className="panel section gemini115" id="gemini-config">
  <div className="section-head"><div className="section-heading"><KeyRound size={19}/><div><h2>Gemini AI</h2>
   <p>Một API Key dùng chung cho camera LAN, NVR và từng mắt đã cấp quyền.</p></div></div>
   <label className="toggle-row">Bật Gemini AI<input type="checkbox" checked={draft.enabled} onChange={e=>change('enabled',e.target.checked)}/></label>
  </div>
  <div className="prefs-body gemini-form">
   <label className="gemini-key">Gemini API Key<div className="path-input">
    <input ref={keyField} autoComplete="off" spellCheck={false} aria-label="Gemini API Key" type={show?'text':'password'} value={key}
     onChange={e=>setKey(e.target.value)} placeholder={state.hasKey?'Đã lưu API Key · nhập khóa mới để thay đổi':'Dán nguyên API Key từ Google AI Studio'}/>
    <button type="button" className="icon-button" title={show?'Ẩn khóa vừa nhập':'Hiện khóa vừa nhập'} onClick={()=>setShow(!show)}>{show?<EyeOff/>:<Eye/>}</button>
   </div></label>
   <div className="actions gemini-key-actions">
    <button type="button" onClick={()=>open('setup')}><ExternalLink size={16}/> Lấy Gemini API Key</button>
    <button type="button" onClick={()=>guideDialog.current?.showModal()}><BookOpen size={16}/> Hướng dẫn sử dụng Gemini AI</button>
    <button type="button" disabled={busy||!key.trim()&&!state.hasKey} onClick={()=>act(async()=>{
     const result=await call<{state:string}>('geminiVerify115',key.trim()||undefined);notify(result.state);
    })}>Kiểm tra API Key</button>
    <button type="button" disabled={!state.hasKey||busy} onClick={()=>{setKey('');setShow(false);keyField.current?.focus();notify('Đang dùng khóa đã lưu.');}}>Dùng lại khóa đã lưu</button>
    <button type="button" disabled={!state.hasKey||busy} onClick={()=>{if(window.confirm('Xóa API Key dùng chung và tắt Gemini cho hệ thống?'))act(async()=>{
     const value=await call<State>('geminiDelete115');setState(value);setDraft(value.settings);setKey('');setShow(false);
    });}}>Xóa khóa</button>
   </div>
   <div className="gemini-status" role="status">
    <span>{state.hasKey?'Đã lưu API Key':'Chưa lưu API Key'}</span>
    <span>{!state.settings.enabled?'Gemini đang tắt':state.work?'Đang xác minh '+state.work+' sự kiện':Date.now()<state.pausedUntil?'Đang chờ hạn mức API':state.connection}</span>
    <span>{granted}/{cameras.length} camera đã cấp quyền</span>
    <span>{state.requests}/{state.settings.daily} lượt hôm nay</span>
   </div>
   {state.lastError&&<small className="error-text" role="status">{state.lastError}</small>}
   <button type="button" onClick={()=>act(async()=>{await call('geminiCopy117');notify('Đã sao chép chẩn đoán Gemini đã ẩn khóa.');})}>Sao chép chẩn đoán Gemini</button>
   <fieldset className="gemini-scope"><legend>Phạm vi sử dụng camera</legend>
    <label><input type="radio" name="gemini-scope" checked={draft.scope==='all'} onChange={()=>change('scope','all')}/> Áp dụng cho toàn bộ camera</label>
    <label><input type="radio" name="gemini-scope" checked={draft.scope==='selected'} onChange={()=>change('scope','selected')}/> Chỉ áp dụng cho camera đã chọn</label>
    <small>{cameras.length} camera hiện có · {offered.length} được chọn · {newGrants} sẽ được cấp quyền mới.</small>
    <p className="muted">Google nhận ảnh hoặc clip sự kiện của camera đã cấp quyền khi Gemini được bật. Clip phân tích bỏ âm thanh.</p>
    {draft.scope==='selected'&&<>
     <div className="actions"><button onClick={()=>setSelected(cameras.map(c=>c.id))}>Chọn tất cả</button><button onClick={()=>setSelected([])}>Bỏ chọn tất cả</button>
      <button disabled={busy||!selected.length} onClick={()=>permit(selected,false)}>Thu hồi quyền camera đã chọn</button></div>
     <div className="gemini-camera-list">{cameras.map(c=><label key={c.id}><input type="checkbox" checked={selected.includes(c.id)}
      onChange={e=>setSelected(old=>e.target.checked?[...old,c.id]:old.filter(id=>id!==c.id))}/> <span>{c.name}</span><small>{state.allowed.includes(c.id)?'Đã cấp':'Chưa cấp'} · {state.perCamera.find(s=>s.id===c.id)?.calls||0} lượt</small></label>)}</div>
    </>}
    <label className="toggle-row">Tự áp dụng Gemini cho camera thêm mới
     <input type="checkbox" checked={draft.autoNew} onChange={e=>change('autoNew',e.target.checked)}/></label>
    <small>Camera thêm mới sẽ hiện trong danh sách chờ. Bạn xác nhận riêng trước lần gửi đầu tiên.</small>
    {!!pending.length&&<div className="notice actions"><span>{pending.length} camera mới chờ xác nhận · {pending.map(c=>c.name).join(', ')}</span>
     <button disabled={busy} onClick={()=>permit(pending.map(c=>c.id),true)}>Xác nhận cấp quyền camera mới</button></div>}
   </fieldset>
   <div className="actions"><button className="primary" disabled={busy||!offered.length} onClick={combine}><Check size={16}/> Lưu và áp dụng {draft.scope==='all'?'toàn bộ camera':'camera đã chọn'}</button>
    <button disabled={busy} onClick={()=>save()}>Chỉ lưu cấu hình</button></div>
   <details><summary>Hạn mức dùng chung và thông số</summary>
    <p>{state.images} lượt ảnh · {state.videos} lượt video · {state.tokens} token ghi nhận · {state.pending} đang chờ · {state.completed} hoàn thành · {state.failed} lỗi · Trung bình {state.average} ms</p>
    <p className="muted">Các giới hạn dưới đây áp dụng trong FIRE. Hạn mức của Google áp dụng theo Project và gói dịch vụ.</p>
    <div className="form-grid">
     <label>Phân tích<select value={draft.mode} onChange={e=>change('mode',e.target.value as Prefs['mode'])}><option value="auto">Tự động · Ảnh rồi clip khi cần</option><option value="image">Chỉ ảnh</option><option value="video">Ưu tiên clip</option></select></label>
     {([['daily','Lượt/ngày toàn hệ thống',1,2500],['perCamera','Lượt/ngày mỗi camera',1,1000],['concurrent','Tác vụ song song',1,4],['cooldown','Nghỉ giữa sự kiện (giây)',0,3600],['videoDaily','Lượt video/ngày',0,500],['maxTokens','Token đầu ra mỗi yêu cầu',256,2048]] as const).map(([k,label,min,max])=>
      <label key={k}>{label}<input type="number" min={min} max={max} value={draft[k]} onChange={e=>change(k,e.target.valueAsNumber)}/></label>)}
    </div>
    <label className="toggle-row">Cho phép Flash chuẩn khi Flash-Lite không phù hợp<input type="checkbox" checked={draft.allowFlash} onChange={e=>change('allowFlash',e.target.checked)}/></label>
    <label className="toggle-row">Bổ sung phân tích vào cảnh báo Telegram<input type="checkbox" checked={draft.notify} onChange={e=>change('notify',e.target.checked)}/></label>
    <div className="actions"><button onClick={()=>open('quota')}>Hạn mức Google</button><button onClick={()=>open('pricing')}>Bảng giá Google</button></div>
   </details>
   <details><summary>Phân tích thử và đối chiếu kết quả</summary>
    <div className="actions">
     <select aria-label="Camera thử Gemini" value={current} onChange={e=>setCurrent(e.target.value)}><option value="">Chọn camera</option>{cameras.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
     <button disabled={!own||!state.settings.enabled||busy} onClick={()=>act(async()=>setAssets(await call<Asset[]>('geminiEvidence115',current)))}>Tải ảnh / video sự kiện</button>
     <select aria-label="Nguồn thử Gemini" value={asset} onChange={e=>setAsset(e.target.value)}><option value="">Khung hình hiện tại</option>
      {assets.map(item=><option key={item.id} value={item.id}>{item.type==='jpg'?'Ảnh':'Video'} · {stamp(item.time)} · {item.kind}</option>)}</select>
     <button disabled={busy||!own||!state.settings.enabled} onClick={()=>act(async()=>setResult(await call<Analysis>('geminiTest115',current,asset)))}><FlaskConical size={16}/> Phân tích thử bằng Gemini</button>
    </div>
    {result&&<AnalysisSummary value={result}/>}
    {state.recent.map(item=><div key={item.id}><small>{stamp(item.time)} · AI cục bộ {item.kind}</small><AnalysisSummary value={item}/></div>)}
   </details>
  </div>
  <dialog ref={guideDialog} className="gemini-guide" aria-labelledby="gemini-guide-title">
   <header><h2 id="gemini-guide-title">Lấy API Key và kết nối Gemini</h2><button className="icon-button" aria-label="Đóng hướng dẫn" onClick={()=>guideDialog.current?.close()}><X/></button></header>
   <div className="gemini-guide-body">
    <ol>{guide.map(step=><li key={step}>{step}</li>)}</ol>
    <h3>Xử lý lỗi thường gặp</h3>
    <dl>{errors.map(([title,description])=><div key={title}><dt>{title}</dt><dd>{description}</dd></div>)}</dl>
    <p>Khóa AQ và các ký tự bên trong được giữ nguyên. Dán khóa trực tiếp vào FIRE. Nếu đã lộ khóa, thu hồi trong Google AI Studio và tạo khóa mới. Giữ API Key ngoài ảnh chụp, Telegram, source code và cuộc trò chuyện.</p>
    <div className="actions">{helpLinks.map(link=><button key={link.id} onClick={()=>open(link.id)}><ExternalLink size={15}/> {link.title}</button>)}</div>
   </div>
  </dialog>
 </section>;
}
function AnalysisSummary({value}:{value:Analysis}){
 return <div className="gemini-result"><strong>{value.status}</strong><span>{value.result?.vietnameseSummary||value.error}</span>
  {value.result?.evidenceDescription&&<small>{value.result.evidenceDescription}</small>}
  <small>{value.model||'AI cục bộ'} · {value.ms} ms · {value.calls} lượt · {value.tokens} token</small></div>;
}
