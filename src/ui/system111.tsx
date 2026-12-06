
import {useEffect,useState} from 'react';
import {Check,Database,FolderOpen,HardDrive,RefreshCw,Video,X} from 'lucide-react';
import {blank,Brand,brandNames,call,Camera,Found,Input,NvrDevice,Status} from './types';
import {Notify,statusText} from './live';
import type {RemoteCamera} from './vpn121';
import {DeviceThumbnail,useDeviceThumbnails} from './device-thumbnail';

type StreamCheck={ok:boolean;reason:string;video?:string;width?:number;height?:number};
type Channel={number:number;name:string;method:'rtsp'|'onvif';hd:StreamCheck;sd:StreamCheck;existing:boolean;hidden:boolean;removed:boolean};
type Scan={id:string;done:boolean;total:number;rows:Channel[];error:string;tcp:string;onvif:string;model:string;firmware:string};
type NvrSeed={device?:NvrDevice;found?:Found;remote?:RemoteCamera};
function initial(seed:NvrSeed):Input {
 const d=seed.device,f=seed.found;
 return {...blank,name:d?.name||f?.model||'',deviceId:d?.id,ip:d?.ip||f?.ip||seed.remote?.ip||'',model:d?.model||f?.model||'',brand:d?.brand||'auto',
  username:d?.username||'admin',rtspPort:d?.rtspPort||seed.remote?.rtspPort||554,onvifPort:d?.onvifPort||f?.port||seed.remote?.onvifPort||80,onvifPath:d?.onvifPath||f?.path||blank.onvifPath,source:'nvr'};
}
function parseChannels(raw:string){
 const set=new Set<number>();
 if(!raw.trim())return [];
 for(const value of raw.trim().split(/[\s,]+/)){
  const match=/^(\d{1,3})(?:-(\d{1,3}))?$/.exec(value);
  if(!match)throw Error('Nhập danh sách như 1-8 hoặc 1,3,5.');
  const a=Number(match[1]),b=Number(match[2]||match[1]);
  if(a<1||b>256||b<a||b-a>=64)throw Error('Mỗi lượt kiểm tra hỗ trợ tối đa 64 kênh trong khoảng 1–256.');
  for(let n=a;n<=b;n++)set.add(n);
 }
 if(set.size>64)throw Error('Chỉ chọn tối đa 64 kênh trong một lượt.');
 return [...set];
}
export function NvrWizard({seed,close,saved}:{seed:NvrSeed;close:()=>void;saved:()=>void}){
 const [input,setInput]=useState(()=>initial(seed)),[numbers,setNumbers]=useState(''),[auto,setAuto]=useState(true),[main,setMain]=useState(''),[sub,setSub]=useState('');
 const [id,setId]=useState(''),[scan,setScan]=useState<Scan>(),[chosen,setChosen]=useState<number[]>([]),[restore,setRestore]=useState(false);
 const [preview,setPreview]=useState(''),[problem,setProblem]=useState(''),[busy,setBusy]=useState(false);
 const update=<K extends keyof Input>(key:K,v:Input[K])=>{setInput({...input,[key]:v});};
 useEffect(()=>{
  if(!id)return;
  let current=true;
  const poll=()=>void call<Scan>('nvrStatus',id).then(value=>{if(current){setScan(value);if(value.done&&value.error)setProblem(value.error);}}).catch(e=>{if(current)setProblem(e.message);});
  poll();const timer=setInterval(poll,500);
  return ()=>{current=false;clearInterval(timer);};
 },[id]);
 const start=async()=>{
  setBusy(true);setProblem('');setPreview('');setChosen([]);setScan(undefined);
  try{
   if(id)await call('nvrCancel',id);
   setId(await call<string>('nvrBegin',input,{name:input.name,numbers:parseChannels(numbers),useOnvif:auto,mainTemplate:main.trim(),subTemplate:sub.trim()}));
  }catch(e){setId('');setProblem((e as Error).message);}
  finally{setBusy(false);}
 };
 const stop=()=>{if(id)void call('nvrCancel',id);close();};
 const valid=(scan?.rows||[]).filter(row=>row.hd.ok&&!row.existing&&(restore||!row.removed));
 const all=valid.map(c=>c.number);
 const commit=async(useAll:boolean)=>{
  try{
   const result=await call<{added:number;skipped:number}>('nvrCommit',id,useAll?all:chosen,restore,seed.remote&&{method:seed.remote.method,site:seed.remote.site});
   saved();setProblem('Đã thêm '+result.added+' kênh. '+result.skipped+' kênh đã tồn tại hoặc đã xóa.');
   close();
  }catch(e){setProblem((e as Error).message);}
 };
 const active=busy||!!id&&!scan?.done;
 return <div className="modal-bg"><form className="modal panel nvr-wizard" onSubmit={e=>{e.preventDefault();void start();}} aria-label="Thêm hoặc đồng bộ đầu ghi">
  <header><div className="section-heading"><HardDrive/><div><h2>{seed.device?'Đồng bộ đầu ghi':'Thêm đầu ghi NVR'}</h2><p>Một tài khoản dùng chung cho các kênh đã xác minh.</p></div></div><button type="button" className="icon-button" aria-label="Đóng" onClick={stop}><X/></button></header>
  <div className="form-body">
   <fieldset className="form-grid" disabled={active}>
    <label>Tên đầu ghi<input value={input.name} onChange={e=>update('name',e.target.value)} required/></label>
    <label>IP đầu ghi<input value={input.ip} onChange={e=>update('ip',e.target.value)} required/></label>
    <label>Thương hiệu<select value={input.brand} onChange={e=>update('brand',e.target.value as Brand)}>{Object.entries(brandNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
    <label>Model<input value={input.model} onChange={e=>update('model',e.target.value)}/></label>
    <label>Username<input value={input.username} onChange={e=>update('username',e.target.value)}/></label>
    <label>Mật khẩu đầu ghi<input type="password" autoComplete="new-password" value={input.password} placeholder={seed.device?.hasPassword?'Dùng mật khẩu đã lưu':''} onChange={e=>update('password',e.target.value)}/></label>
    <label>Cổng RTSP<input type="number" min={1} max={65535} value={input.rtspPort} onChange={e=>update('rtspPort',Number(e.target.value))}/></label>
    <label>Cổng ONVIF<input type="number" min={1} max={65535} value={input.onvifPort} onChange={e=>update('onvifPort',Number(e.target.value))}/></label>
    <label>Đường dẫn ONVIF<input value={input.onvifPath} onChange={e=>update('onvifPath',e.target.value)}/></label>
    <label>Danh sách kênh<input value={numbers} placeholder="Tự phát hiện, hoặc 1-8,12" onChange={e=>setNumbers(e.target.value)}/></label>
    <label>Mẫu HD tùy chỉnh<input value={main} placeholder="/live/{channel}/main" onChange={e=>setMain(e.target.value)}/></label>
    <label>Mẫu SD tùy chỉnh<input value={sub} placeholder="/live/{channel}/sub" onChange={e=>setSub(e.target.value)}/></label>
    <label className="inline-check"><input type="checkbox" checked={auto} onChange={e=>setAuto(e.target.checked)}/> Auto Detect bằng ONVIF</label>
   </fieldset>
   {active&&<div className="notice">Đang kiểm tra {scan?.rows.length||0}/{scan?.total||'…'} kênh. Mỗi kênh cần nhận khung hình trước khi thêm.</div>}
   {problem&&<div className="notice error" role="alert">{problem}</div>}
   {scan&&<><p>{scan.tcp} · {scan.onvif}{scan.model?' · '+scan.model:''}{scan.firmware?' · '+scan.firmware:''}</p>
    <div className="table-scroll nvr-results"><table><thead><tr><th><input type="checkbox" aria-label="Chọn tất cả kênh khả dụng" disabled={!all.length} checked={all.length>0&&all.every(n=>chosen.includes(n))} onChange={e=>setChosen(e.target.checked?all:[])}/></th><th>Kênh</th><th>HD / SD</th><th>Xem trước</th></tr></thead>
      <tbody>{scan.rows.map(row=><tr key={row.number}><td><input type="checkbox" aria-label={'Chọn kênh '+row.number} disabled={!all.includes(row.number)} checked={chosen.includes(row.number)} onChange={e=>setChosen(e.target.checked?[...chosen,row.number]:chosen.filter(n=>n!==row.number))}/></td>
        <td>{row.number} · {row.name}{row.hidden?' · Đã ẩn':row.existing?' · Đã lưu':row.removed?' · Đã xóa':''}</td>
        <td>{row.hd.ok?(row.hd.video||'video')+' '+(row.hd.width||'')+'×'+(row.hd.height||''):row.hd.reason}<br/><small>{row.sd.ok?'SD đã xác minh':row.sd.reason} · {row.method.toUpperCase()}</small></td>
        <td><button type="button" disabled={!row.hd.ok} onClick={()=>void call<string>('nvrPreview',id,row.number).then(setPreview).catch(e=>setProblem(e.message))}><Video size={15}/> Xem khung</button></td>
      </tr>)}</tbody></table></div>
    {preview&&<img className="nvr-preview" src={preview} alt="Khung hình thử của kênh đầu ghi"/>}
    {!!scan.rows.find(row=>row.removed)&&<label className="inline-check"><input type="checkbox" checked={restore} onChange={e=>setRestore(e.target.checked)}/> Cho phép chọn lại các kênh đã xóa</label>}
   </>}
  </div>
  <footer>
   <button type="submit" disabled={active}><RefreshCw size={16}/> {scan?.done?'Quét lại':'Kiểm tra kết nối'}</button>
   <div className="actions"><button type="button" disabled={!scan?.done||!chosen.length&&!seed.device} onClick={()=>void commit(false)}><Check size={15}/> {chosen.length?'Thêm kênh đã chọn':'Lưu thay đổi đầu ghi'}</button>
    <button type="button" className="primary" disabled={!scan?.done||!all.length} onClick={()=>void commit(true)}>Thêm tất cả khả dụng</button></div>
  </footer>
 </form></div>;
}
type Backup={name:string;bytes:number;time:number};
type DataInfo={path:string;backups:Backup[];schema:number;migration:{imported:boolean;restored:boolean;addedSecond:boolean;restoreError:string}};
export function DataPanel({notify}:{notify:Notify}){
 const [info,setInfo]=useState<DataInfo>(),[chosen,setChosen]=useState(''),[busy,setBusy]=useState(false);
 async function refresh(){setInfo(await call<DataInfo>('dataInfo'));}
 useEffect(()=>{void refresh().catch(e=>notify(e.message));},[notify]);
 const run=(callback:()=>Promise<unknown>)=>{setBusy(true);void callback().catch(e=>notify(e.message)).finally(()=>setBusy(false));};
 return <section className="panel section"><div className="section-head"><div className="section-heading"><Database/><div><h2>Dữ liệu và sao lưu</h2><p>{info?.path||'Đang đọc đường dẫn dữ liệu…'}</p></div></div></div>
  <div className="prefs-body">
   <p>Schema {info?.schema||'…'} · Sao lưu gần nhất {info?.backups[0]?new Date(info.backups[0].time).toLocaleString('vi-VN'):'Chưa có'}</p>
   {info?.migration.restoreError&&<p className="error-text">{info.migration.restoreError}</p>}
   <div className="actions">
    <button type="button" disabled={busy} onClick={()=>run(()=>call('dataOpen'))}><FolderOpen size={16}/> Mở thư mục</button>
    <button type="button" disabled={busy} onClick={()=>run(async()=>{await call('dataBackup');await refresh();notify('Đã sao lưu SQLite.');})}>Sao lưu ngay</button>
    <button type="button" disabled={busy} onClick={()=>run(async()=>{const value=await call<{schema:number}>('dataCheck');notify('SQLite toàn vẹn · schema '+value.schema);})}>Kiểm tra database</button>
    <button type="button" disabled={busy} onClick={()=>run(()=>call('dataExport'))}>Xuất cấu hình mã hóa</button>
    <button type="button" disabled={busy} onClick={()=>run(()=>call('dataRestore'))}>Nhập cấu hình</button>
   </div>
   <div className="actions"><select aria-label="Bản sao lưu" value={chosen} onChange={e=>setChosen(e.target.value)}>
    <option value="">Chọn bản sao lưu</option>{info?.backups.map(b=><option key={b.name} value={b.name}>{new Date(b.time).toLocaleString('vi-VN')} · {b.name}</option>)}</select>
    <button type="button" disabled={!chosen||busy} onClick={()=>run(()=>call('dataRestore',chosen))}>Khôi phục và khởi động lại</button></div>
   <small>Tệp SQLite giữ thông tin xác thực ở dạng DPAPI. Tệp video trên ổ lưu không nằm trong bản sao này.</small>
  </div>
 </section>;
}
export function EyesDialog({camera,close,saved}:{camera:Camera;close:()=>void;saved:()=>void}){
 const [pictures,setPictures]=useState<string[]>([]),[eye,setEye]=useState(camera.channel===2?2:1),[confirm,setConfirm]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const run=async(commit=false)=>{
  setBusy(true);setError('');
  try{
   if(commit){await call('eyesCommit',camera.id,eye,confirm);saved();close();}
   else{setConfirm(false);setPictures(await call<string[]>('eyesProbe',camera.id));}
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 };
 return <div className="modal-bg"><section className="modal panel" role="dialog" aria-label="Tách camera hai mắt"><header><h2>Tách camera hai mắt</h2><button className="icon-button" disabled={busy} aria-label="Đóng" onClick={close}><X/></button></header>
  <div className="form-body">
   <p>{camera.name} · {camera.ip}. Kiểm tra hai URI trực tiếp với mật khẩu đã lưu.</p>
   <button disabled={busy} onClick={()=>void run()}><Video size={16}/> Kiểm tra hai khung hình</button>
   {!!pictures.length&&<><div className="lens-samples">{pictures.map((src,i)=><figure key={i}><img src={src} alt={'Mắt '+(i+1)}/><figcaption>{'/ch'+(i+1)+'/main'}</figcaption></figure>)}</div>
    <label className="inline-check"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> Hai hình là hai góc nhìn khác nhau</label>
    <label className="actions">Giữ ID camera hiện tại ở <select value={eye} onChange={e=>setEye(Number(e.target.value))}><option value={1}>Mắt 1</option><option value={2}>Mắt 2</option></select></label></>}
   {error&&<div className="notice error">{error}</div>}
  </div><footer><button onClick={close}>Hủy</button><button className="primary" disabled={busy||!confirm} onClick={()=>void run(true)}>Lưu hai kênh</button></footer>
 </section></div>;
}
export function NvrList({nvrs,cameras,statuses,onEdit,onReconnect,onRemove,onRename,onHide,onLink}:{nvrs:NvrDevice[];cameras:Camera[];statuses:Record<string,Status>;
 onEdit:(device:NvrDevice)=>void;onReconnect:(id:string,device?:boolean)=>void;onRemove:(id:string,device?:boolean)=>void;
 onRename:(camera:Camera)=>void;onHide:(camera:Camera)=>void;onLink:(id:string,primary:string)=>void}){
 const images=useDeviceThumbnails(cameras.filter(c=>c.source==='nvr').map(c=>c.id));
 return <section className="panel section"><div className="section-head"><h2>Đầu ghi và kênh đã lưu</h2><span>{nvrs.length} đầu ghi</span></div>
 {nvrs.map(n=><div key={n.id} className="nvr-group"><div className="section-head"><div><strong>{n.name}</strong><p>{n.ip}:{n.rtspPort} · {n.model}</p></div>
  <div className="actions"><button onClick={()=>onEdit(n)}>Quét lại / Chỉnh sửa</button><button onClick={()=>onReconnect(n.id,true)}>Kết nối lại đầu ghi</button><button onClick={()=>onRemove(n.id,true)}>Bỏ đầu ghi</button></div></div>
  <div className="table-scroll"><table><tbody>{cameras.filter(c=>c.deviceId===n.id).map(c=><tr key={c.id}><td>Kênh {c.channel}</td><td className="nvr-thumbnail"><DeviceThumbnail name={c.name} image={images[c.id]} online={!c.hidden&&statuses[c.id]==='online'}/></td><td>{c.name}</td><td>{c.hidden?'Đã ẩn':statusText[statuses[c.id]||'pending']}</td>
   <td className="actions"><button onClick={()=>onRename(c)}>Sửa kênh</button><button onClick={()=>onHide(c)}>{c.hidden?'Hiện kênh':'Ẩn kênh'}</button>
    <button onClick={()=>onReconnect(c.id)}>Kết nối lại</button><button onClick={()=>onRemove(c.id)}>Bỏ kênh</button>
    <select aria-label={'Liên kết LAN kênh '+c.channel} defaultValue="" onChange={e=>{if(e.target.value)onLink(c.id,e.target.value==='unlink'?'':e.target.value);e.target.value='';}}><option value="">Liên kết LAN…</option><option value="unlink">Gỡ liên kết</option>
      {cameras.filter(p=>p.source==='camera').map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></td>
  </tr>)}</tbody></table></div>
 </div>)}</section>;
}
