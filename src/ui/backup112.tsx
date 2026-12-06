import {useEffect,useState} from 'react';
import {ArchiveRestore,FolderOpen,LockKeyhole,Save} from 'lucide-react';
import {call} from './types';
import type {Notify} from './live';

const labels:Record<string,string>={
 cameras:'Camera LAN và thông tin xác thực',nvr:'Đầu ghi NVR, kênh và thông tin xác thực',views:'Bố cục LAN/NVR',controls:'PTZ, âm thanh và cảnh yêu thích',
 ai:'AI và vùng giám sát',gemini:'Cài đặt Gemini và quyền camera',geminiKey:'API Key Gemini mã hóa trong bản sao',recording:'Thiết lập ghi hình',telegram:'Telegram, Token và quyền chat',
 history:'Lịch sử sự kiện và thông báo',media:'Tệp video và ảnh đã lập chỉ mục',app:'Cài đặt ứng dụng',
};
type Prefs={folder:string;period:'off'|'day'|'week'|'month'|'exit';hour:number;retain:number;days:number;groups:string[];last:number;error:string};
type Status={lastSaved?:number;lastManual?:number;state:'idle'|'export'|'inspect'|'restore';bytes:number;total:number;prefs:Prefs;hasPassword:boolean;history:{path:string;time:number;bytes:number}[]};
type Preview={schema:number;version:number;created:string;groups:string[];counts:Record<string,number>;files:number;bytes:number;missing:number;telegram:boolean};
const tables:Record<string,string>={physical_devices:'Thiết bị',logical_channels:'Kênh',nvr_devices:'Đầu ghi',events:'Sự kiện',event_media:'Ảnh / clip sự kiện',recordings:'Đoạn ghi',authorized_chats:'Chat được cấp quyền'};
const size=(n:number)=>new Intl.NumberFormat('vi-VN',{maximumFractionDigits:1}).format(n/(1024*1024))+' MiB';
function Checklist({available,chosen,change}:{available:string[];chosen:string[];change:(keys:string[])=>void}){
 return <div className="backup-checklist">{available.map(key=><label key={key} className="toggle-row"><span>{labels[key]}</span><input type="checkbox" checked={chosen.includes(key)} onChange={e=>change(e.target.checked?[...chosen,key]:chosen.filter(k=>k!==key))}/></label>)}</div>;
}
export function BackupPanel({notify}:{notify:Notify}){
 const [mode,setMode]=useState('config'),[chosen,setChosen]=useState(Object.keys(labels).filter(key=>key!=='media'&&key!=='geminiKey'));
 const [pass,setPass]=useState(''),[confirm,setConfirm]=useState(''),[importPass,setImportPass]=useState('');
 const [file,setFile]=useState(''),[status,setStatus]=useState<Status>(),[preview,setPreview]=useState<Preview>();
 const [restore,setRestore]=useState<string[]>([]),[target,setTarget]=useState(''),[restoreMode,setRestoreMode]=useState<'merge'|'replace'>('merge');
 const [prefs,setPrefs]=useState<Prefs>(),[autoPass,setAutoPass]=useState(''),[estimate,setEstimate]=useState(0);
 const [busy,setBusy]=useState(false),[autoState,setAutoState]=useState('');
 const run=(work:()=>Promise<unknown>)=>{setBusy(true);void work().catch(error=>notify(error.message)).finally(()=>setBusy(false));};
 useEffect(()=>{
  const load=()=>void call<Status>('backupState').then(s=>{setStatus(s);setPrefs(old=>old||s.prefs);}).catch(()=>{});
  load();const timer=setInterval(load,600);return ()=>clearInterval(timer);
 },[]);
 useEffect(()=>{let active=true;void call<{bytes:number}>('backupEstimate',mode,chosen).then(s=>{if(active)setEstimate(s.bytes);}).catch(()=>{});return()=>{active=false;};},[mode,chosen]);
 const selection=restore.includes('media')&&!!preview?.files;
 const folder=()=>call<string>('backupFolder');
 const schedule=(next:Prefs)=>setPrefs(next);
 const scheduleSignature=prefs?JSON.stringify({...prefs,last:0,error:''}):'';
 const stored=status?JSON.stringify({...status.prefs,last:0,error:''}):'';
 useEffect(()=>{
  if(!prefs||!stored||stored===scheduleSignature||![prefs.hour,prefs.retain,prefs.days].every(Number.isInteger))return;
  if(prefs.period!=='off'&&(!prefs.folder||!status?.hasPassword))return;
  setAutoState('Đang lưu…');
  const timer=setTimeout(()=>void call<Status>('backupConfigure',prefs).then(s=>{setStatus(s);setAutoState('Đã lưu');}).catch(e=>setAutoState(e.message)),450);
  return ()=>clearTimeout(timer);
 },[scheduleSignature,stored,status?.hasPassword]);
 return <section className="panel section backup-panel">
  <div className="section-head"><div className="section-heading"><LockKeyhole/><div><h2>Sao lưu và chuyển máy</h2><p>Bản sao .firebackup được mã hóa. Cần giữ mật khẩu bản sao để chuyển máy hoặc khôi phục.</p></div></div></div>
  {status&&(!!status.lastSaved||!!status.lastManual)&&<div className="prefs-body">
    {!!status.lastSaved&&<small>Lưu cấu hình gần nhất {new Date(status.lastSaved).toLocaleString('vi-VN')}</small>}
    {!!status.lastManual&&<small>Sao lưu thủ công gần nhất {new Date(status.lastManual).toLocaleString('vi-VN')}</small>}
  </div>}
  {status?.state!=='idle'&&status&&<div className="actions backup-progress" role="status">
    <span>{status.state==='export'?'Đang mã hóa và kiểm tra':status.state==='restore'?'Đang xác thực và chuẩn bị khôi phục':'Đang xác thực'}</span>
    {status.total>0&&<progress value={status.bytes} max={status.total}/>}<button onClick={()=>void call('backupCancel')}>Hủy tác vụ</button></div>}
  <div className="prefs-body backup-columns">
   <form onSubmit={e=>{e.preventDefault();run(async()=>{
    if(pass!==confirm)throw Error('Hai mật khẩu sao lưu cần giống nhau.');
    const result=await call<{assets:number;missing:number}|null>('backupExport',pass,mode,chosen);
    if(result){setPass('');setConfirm('');notify('Đã tạo và xác thực bản sao. '+result.assets+' tệp media'+(result.missing?', '+result.missing+' tệp nguồn thiếu hoặc không hợp lệ.':'.'));}
   });}}>
    <h3>Tạo bản sao</h3>
    <label>Nội dung<select value={mode} onChange={e=>setMode(e.target.value)}><option value="config">Toàn bộ cấu hình</option><option value="custom">Tùy chọn nhóm</option><option value="data">Cấu hình, lịch sử và tệp media</option></select></label>
    {mode==='custom'?<Checklist available={Object.keys(labels)} chosen={chosen} change={setChosen}/>:
     <Checklist available={['geminiKey']} chosen={chosen} change={setChosen}/>}
    {estimate>0&&<small>Dữ liệu media ước tính {size(estimate)}</small>}
    <label>Mật khẩu bản sao<input type="password" minLength={10} maxLength={1024} required autoComplete="new-password" value={pass} onChange={e=>setPass(e.target.value)}/></label>
    <label>Xác nhận mật khẩu<input type="password" minLength={10} maxLength={1024} required autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label>
    <button className="primary" disabled={busy||status?.state!=='idle'}><Save size={16}/> Chọn vị trí và sao lưu</button>
   </form>
   <form onSubmit={e=>{e.preventDefault();run(async()=>{
    setPreview(undefined);const value=await call<Preview>('backupInspect',importPass);setPreview(value);setRestore(value.groups);
   });}}>
    <h3>Khôi phục từ bản sao</h3><small>Khi thay cấu hình, chọn lại đường dẫn ghi hình và thiết bị âm thanh trên máy đích.</small>
    <button type="button" disabled={busy} onClick={()=>run(async()=>{setFile(await call<string>('backupChoose'));setPreview(undefined);setTarget('');setImportPass('');})}><FolderOpen size={16}/> Chọn tệp .firebackup</button>
    {file&&<small>{file}</small>}
    <label>Mật khẩu bản sao<input type="password" required autoComplete="off" value={importPass} onChange={e=>{setImportPass(e.target.value);setPreview(undefined);}}/></label>
    <button disabled={!file||busy||status?.state!=='idle'}>Kiểm tra bản sao và xem trước</button>
    {preview&&<div className="backup-preview">
      <p>Ngày tạo {new Date(preview.created).toLocaleString('vi-VN')} · Schema {preview.schema}</p>
      <p>{Object.entries(preview.counts).filter(([key,n])=>tables[key]&&n>0).map(([key,n])=>tables[key]+' '+n).join(' · ')}</p>
      <p>{preview.files} tệp media · {size(preview.bytes)}{preview.missing>0&&' · '+preview.missing+' tệp nguồn thiếu hoặc bị loại'}</p>
      {preview.telegram&&<p>Token và quyền chat sẽ được nhập. Bật bot ở mục Telegram sau khi dừng polling trên máy cũ.</p>}
      <Checklist available={preview.groups} chosen={restore} change={setRestore}/>
      {selection&&<button type="button" disabled={busy} onClick={()=>run(async()=>{const path=await folder();if(path)setTarget(path);})}><FolderOpen size={16}/> Chọn thư mục chứa media</button>}
      {selection&&target&&<small>{target}</small>}
      <label>Cách nhập<select value={restoreMode} onChange={e=>setRestoreMode(e.target.value as typeof restoreMode)}><option value="merge">Hợp nhất nhóm đã chọn</option><option value="replace">Thay thế nhóm đã chọn</option></select></label>
      <button type="button" className="primary" disabled={!restore.length||busy||(selection&&!target)} onClick={()=>run(async()=>{
       await call('backupRestore',importPass,restoreMode,restore,selection?target:'');
      })}><ArchiveRestore size={16}/> Khôi phục và mở lại FIRE</button>
    </div>}
   </form>
  </div>
  {prefs&&<form className="prefs-body backup-schedule" onSubmit={e=>{e.preventDefault();run(async()=>{const st=await call<Status>('backupConfigure',prefs,autoPass||undefined);setStatus(st);setPrefs(st.prefs);setAutoPass('');setAutoState('Đã lưu');});}}>
   <h3>Sao lưu tự động</h3>
   <div className="actions"><button type="button" onClick={()=>run(async()=>{const path=await folder();if(path)schedule({...prefs,folder:path});})}><FolderOpen size={16}/> Chọn thư mục</button><small>{prefs.folder||'Chưa chọn thư mục'}</small></div>
   <div className="form-grid three">
    <label>Lịch<select value={prefs.period} onChange={e=>schedule({...prefs,period:e.target.value as Prefs['period']})}><option value="off">Tắt</option><option value="day">Hằng ngày</option><option value="week">Hằng tuần</option><option value="month">Hằng tháng</option><option value="exit">Khi thoát FIRE</option></select></label>
    <label>Giờ chạy (0–23)<input type="number" min={0} max={23} required value={prefs.hour} onChange={e=>schedule({...prefs,hour:e.target.valueAsNumber})}/></label>
    <label>Giữ tối đa số bản<input type="number" min={1} max={100} required value={prefs.retain} onChange={e=>schedule({...prefs,retain:e.target.valueAsNumber})}/></label>
    <label>Giữ tối đa số ngày<input type="number" min={1} max={730} required value={prefs.days} onChange={e=>schedule({...prefs,days:e.target.valueAsNumber})}/></label>
    <label>Mật khẩu tự động<input type="password" minLength={10} maxLength={1024} placeholder={status?.hasPassword?'Đã lưu bằng DPAPI':'Ít nhất 10 ký tự'} autoComplete="new-password" value={autoPass} onChange={e=>setAutoPass(e.target.value)}/></label>
   </div>
   <details><summary>Nhóm dữ liệu tự động</summary><Checklist available={Object.keys(labels)} chosen={prefs.groups} change={groups=>schedule({...prefs,groups})}/><small>Để trống để sao lưu toàn bộ cấu hình.</small></details>
   <div className="actions"><button disabled={busy||status?.state!=='idle'}><Save size={16}/> Lưu lịch và mật khẩu</button><span role="status">{autoState}</span></div>
   {status?.prefs.last&&<small>Lần gần nhất {new Date(status.prefs.last).toLocaleString('vi-VN')}</small>}
   {status?.prefs.error&&<div className="form-error">{status.prefs.error}</div>}
   {!!status?.history.length&&<details><summary>Lịch sử sao lưu tự động</summary>{status.history.slice(0,15).map(item=><p key={item.path}>{new Date(item.time).toLocaleString('vi-VN')} · {size(item.bytes)} · {item.path}</p>)}</details>}
  </form>}
 </section>;
}
