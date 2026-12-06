import { useCallback, useEffect, useState } from 'react';
import { Circle, FolderOpen, HardDrive, Save, Shield, Video, Grid2X2 } from 'lucide-react';
import { call, Camera, RecordStatus, Settings } from './types';
import { Notify } from './live';
import type {CameraNames} from './resolution117';
import {useAutoSave} from './autosave112';
import { EventTimeline,StoragePanel } from './security';

import {RecoveryPanel,UnifiedPlayback} from './playback113';

type Draft={id:string;mode:'always'|'event';enabled:boolean;still:boolean;convert:boolean};
export function Recording({cameras,settings,notify,onChanged,toSettings}:{cameras:Camera[];settings:Settings;notify:Notify;onChanged:()=>void;toSettings:()=>void}) {
  const [selected,setSelected]=useState<string[]>([]),[mode,setMode]=useState<Draft['mode']>('event'),[busy,setBusy]=useState(false);
  const [states,setStates]=useState<RecordStatus[]>([]),[drafts,setDrafts]=useState<Record<string,Draft>>({});
  const refresh=useCallback(()=>call<RecordStatus[]>('recordStatus').then(setStates).catch(e=>notify(e.message)),[notify]);
  useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),1700);return ()=>clearInterval(timer);},[refresh]);
  const save=useAutoSave(Object.values(drafts),true,async list=>{
   for(const d of list)await call('recordPolicy',d.id,d.mode,d.enabled,d.still,d.convert);
   if(list.length){onChanged();void refresh();}
  });
  const apply=async(enabled:boolean)=>{
   const ids=selected.filter(id=>cameras.some(c=>c.id===id));
   if(!ids.length||busy)return;
   const convert=enabled&&cameras.some(c=>ids.includes(c.id)&&c.mode==='schedule');
   if(convert&&!window.confirm('Chuyển lịch ghi cũ của các camera đã chọn sang chế độ này?'))return;
   setBusy(true);
   try{
    await save.flush();await call('recordBulk115',ids,mode,enabled,convert);
    setDrafts({});onChanged();void refresh();
   }catch(error){notify((error as Error).message);}finally{setBusy(false);}
  };
  return <>
    <div className="page-head"><div><h1>Ghi hình</h1><p>{settings.root||'Chưa chọn ổ lưu video'}</p></div><button onClick={toSettings}><HardDrive size={17}/> Ổ lưu và dung lượng</button></div>
    <div className="panel section"><div className="section-head"><h2>Ghi tự động</h2><span>{selected.length} camera đã chọn</span></div>
    <div className="actions batch115">
     <button disabled={busy||!cameras.length} onClick={()=>setSelected(cameras.map(c=>c.id))}>Chọn tất cả</button>
     <button disabled={busy||!selected.length} onClick={()=>setSelected([])}>Bỏ chọn tất cả</button>
     <select aria-label="Chế độ ghi hàng loạt" value={mode} onChange={e=>setMode(e.target.value as Draft['mode'])}>
      <option value="always">Ghi liên tục</option><option value="event">Ghi theo sự kiện</option>
     </select>
     <button disabled={busy||!selected.length} onClick={()=>void apply(true)}>Bật ghi cho mục đã chọn</button>
     <button disabled={busy||!selected.length} onClick={()=>void apply(false)}>Tắt ghi cho mục đã chọn</button>
    </div>
    <div className="table-scroll"><table><thead><tr><th>Chọn</th><th>Camera</th><th>Bật</th><th>Chế độ</th><th>Ảnh định kỳ</th><th>Trạng thái</th><th>Thủ công</th></tr></thead>
    <tbody>{cameras.map(c=>{
     const current=drafts[c.id]||{id:c.id,mode:c.mode==='always'||c.mode==='schedule'?'always':'event',enabled:c.recordEnabled??c.mode!=='off',still:c.still??c.mode==='hybrid',convert:false};
     const state=states.find(item=>item.id===c.id),schedule=c.mode==='schedule'&&!current.convert;
     const update=(change:Partial<Draft>)=>{
      if(schedule&&!window.confirm('Đổi cấu hình lịch cũ sang chế độ đã chọn?'))return;
      setDrafts(old=>({...old,[c.id]:{...current,...change,convert:schedule||current.convert}}));
     };
     return <tr key={c.id}><td><input type="checkbox" disabled={busy} aria-label={'Chọn '+c.name} checked={selected.includes(c.id)}
      onChange={e=>setSelected(old=>e.target.checked?[...old,c.id]:old.filter(id=>id!==c.id))}/></td><td><div className="device-name"><Video size={16}/>{c.name}</div>{schedule&&<small>Lịch cũ {c.start}–{c.end}</small>}</td>
      <td><input type="checkbox" aria-label={'Bật ghi '+c.name} checked={current.enabled} onChange={e=>update({enabled:e.target.checked})}/></td>
      <td><select aria-label={'Chế độ '+c.name} value={current.mode} onChange={e=>update({mode:e.target.value as Draft['mode']})}>
       <option value="always">Ghi hình liên tục</option><option value="event">Ghi hình theo sự kiện</option></select>
       {schedule&&<button onClick={()=>update({mode:'always'})}>Chuyển lịch cũ</button>}</td>
      <td><input type="checkbox" aria-label={'Ảnh định kỳ '+c.name} disabled={current.mode!=='event'} checked={current.still} onChange={e=>update({still:e.target.checked})}/></td>
      <td>{!current.enabled&&!state?.manual?'Tắt ghi hình':state?.state||'Chờ ghi'}</td>
      <td><button title={state?.manual?'Dừng ghi thủ công':'Bắt đầu ghi thủ công'} className={state?.manual?'on-record':''}
       onClick={()=>void call('record',c.id,!state?.manual).then(refresh).catch(e=>notify(e.message))}><Circle size={15}/>{state?.manual?'Dừng':'Ghi'}</button></td></tr>;
    })}</tbody></table></div><div className="section-head"><span role="status">{save.label}</span>{!!Object.keys(drafts).length&&<button onClick={()=>void save.flush()}>Lưu thay đổi</button>}</div></div>
  </>;
}
export type PlaybackMode='videos'|'events';
export function Playback({cameras,notify,cameraId,onCamera,mode,onMode}:{cameras:Camera[];notify:Notify;cameraId:string;
 onCamera:(id:string)=>void;mode:PlaybackMode;onMode:(mode:PlaybackMode)=>void}) {
  const current=cameras.find(camera=>camera.id===cameraId);
  const camera=current?.id||'';
  const selector=<section className="panel section playback-camera-panel" aria-label="Chọn nhanh camera">
      <div className="section-head"><h2>Chọn nhanh camera</h2></div>
      <div className="playback-camera-list">
       <button aria-pressed={!camera} onClick={()=>onCamera('')}><Grid2X2 size={16}/> Tất cả camera</button>
       {cameras.map(c=><button key={c.id} data-camera={c.id} title={c.name} aria-pressed={c.id===camera} onClick={()=>onCamera(c.id)}>
        <Video size={16}/><span>{c.name}</span>
       </button>)}
      </div>
    </section>;
  return <>
    <div className="page-head playback-head"><h1>Xem lại</h1><div className="actions playback-switch">
      <button aria-pressed={mode==='videos'} onClick={()=>onMode('videos')}>Video ghi hình</button>
      <button aria-pressed={mode==='events'} onClick={()=>onMode('events')}>Sự kiện và ảnh tĩnh</button>
      <button onClick={()=>void call('archiveFolder').catch(error=>notify(error.message))}><FolderOpen size={16}/> Thư mục ghi hình</button>
    </div></div>

    {mode==='events'?<EventTimeline cameras={cameras} camera={camera} notify={notify}>{selector}</EventTimeline>:<UnifiedPlayback camera={camera} notify={notify}>{selector}</UnifiedPlayback>}
  </>;
}
export function Preferences({settings,notify,onSave,names,onNames}:{settings:Settings;notify:Notify;onSave:(s:Settings)=>void;names:CameraNames;onNames:(names:CameraNames)=>void}) {
  const [value,setValue]=useState(settings);
  const change=<K extends keyof Settings>(key:K,v:Settings[K])=>setValue({...value,[key]:v});
  const valid=[[value.retentionDays,1,3650],[value.maxGb,1,100000],[value.segmentMinutes,1,60]].every(([v,min,max])=>Number.isInteger(v)&&v>=min&&v<=max);
  const save=useAutoSave(value,valid,async next=>{onSave(await call<Settings>('settings',next));});
  const changeNames=(change:Partial<CameraNames>)=>{const next={...names,...change};if(![next.size,next.opacity].every(Number.isFinite))return;
   onNames(next);void call<CameraNames>('overlayNames117',next).then(onNames).catch(error=>notify(error.message));};
  return <>
    <form className="settings-form" onSubmit={e=>{e.preventDefault();void save.flush();}}>
      <section className="panel section" id="settings-storage">
        <div className="section-head"><div className="section-heading"><HardDrive/><div><h2>Lưu trữ video</h2><p>Chọn ổ D, E hoặc thư mục bạn có quyền ghi.</p></div></div></div>
        <div className="prefs-body">
          <label>Vị trí lưu <div className="path-input"><input readOnly value={value.root} placeholder="Chọn ổ hoặc thư mục…"/><button type="button" onClick={()=>void call<string>('folder').then(path=>{if(path)change('root',path);}).catch(e=>notify(e.message))}><FolderOpen size={16}/> Chọn thư mục</button></div></label>
          <div className="form-grid three">
            <label>Tối đa số ngày lưu<input type="number" min={1} max={3650} required value={value.retentionDays} onChange={e=>change('retentionDays',Number(e.target.value))}/></label>
            <label>Dung lượng tối đa (GB)<input type="number" min={1} max={100000} required value={value.maxGb} onChange={e=>change('maxGb',Number(e.target.value))}/></label>
            <label>Độ dài đoạn (phút)<input type="number" min={1} max={60} required value={value.segmentMinutes} onChange={e=>change('segmentMinutes',Number(e.target.value))}/></label>
          </div>
          <p className="muted">Ứng dụng tạo thư mục IMOU-FIRE-Recordings trong vị trí đã chọn và dọn các đoạn ghi đã lập chỉ mục.</p>
        </div>
      </section>
      <section className="panel section" id="settings-windows"><div className="section-head"><div className="section-heading"><Shield/><div><h2>Windows</h2><p>Cấu hình và mật khẩu mã hóa được lưu trong AppData của tài khoản Windows.</p></div></div></div>
        <div className="prefs-body"><label>Độ trễ xem trực tiếp<select value={value.latency||'ultra'} onChange={e=>change('latency',e.target.value as Settings['latency'])}><option value="ultra">Ultra Low Latency</option><option value="balanced">Balanced</option><option value="smooth">Smooth</option></select></label><label className="toggle-row"><span>Khởi động cùng Windows</span><input type="checkbox" checked={value.login} onChange={e=>change('login',e.target.checked)}/></label>
        <label className="toggle-row"><span>Thu nhỏ vào khay hệ thống khi đóng cửa sổ</span><input type="checkbox" checked={value.tray} onChange={e=>change('tray',e.target.checked)}/></label></div></section>
      <div className="actions"><button className="primary" disabled={!valid}><Save size={17}/> Lưu cài đặt</button><span role="status">{save.label}</span></div>
    </form>
    <section className="panel section" id="settings-overlays"><div className="section-head"><h2>Tên camera trên video</h2></div><div className="prefs-body">
     <label className="toggle-row">Hiện tên camera<input type="checkbox" checked={names.normal} onChange={e=>changeNames({normal:e.target.checked})}/></label>
     <label className="toggle-row">Hiện tên khi fullscreen<input type="checkbox" checked={names.fullscreen} onChange={e=>changeNames({fullscreen:e.target.checked})}/></label>
     <label>Cỡ chữ ({names.size} px)<input type="number" min={10} max={22} value={names.size} onChange={e=>changeNames({size:e.target.valueAsNumber})}/></label>
     <label>Độ đậm nền ({names.opacity}%)<input type="range" min={0} max={90} value={names.opacity} onChange={e=>changeNames({opacity:e.target.valueAsNumber})}/></label>
    </div></section>
    <details id="settings-cache" className="panel section settings-disclosure"><summary>Cache và dung lượng</summary><TempPreferences notify={notify}/><StoragePanel settings={settings} notify={notify}/></details>
    <details id="settings-recovery" className="panel section settings-disclosure"><summary>Khôi phục chỉ mục video</summary><RecoveryPanel root={settings.root} notify={notify}/></details>
  </>;
}

type CachePrefs={ramMb:number;diskMb:number;retainHours:number;preSeconds:number};
type CacheStatus={prefs:CachePrefs;bytes:number;files:number;reserved:number;active:number;error:string};
function TempPreferences({notify}:{notify:Notify}){
 const [status,setStatus]=useState<CacheStatus>(),[value,setValue]=useState<CachePrefs>();
 const refresh=useCallback(()=>void call<CacheStatus>('tempPrefs115').then(next=>{setStatus(next);setValue(old=>old||next.prefs);}).catch(e=>notify(e.message)),[notify]);
 useEffect(()=>{refresh();const timer=window.setInterval(refresh,4500);return()=>clearInterval(timer);},[refresh]);
 if(!value||!status)return null;
 return <section className="panel section"><div className="section-head"><h2>Cache media Telegram</h2><small>{(status.bytes/1024**2).toFixed(1)} MB · {status.files} tệp · {status.active} đang sử dụng</small></div>
  <div className="prefs-body"><div className="form-grid">
   {([['ramMb','Buffer RAM (MB)',32,512],['diskMb','Cache trên ổ C (MB)',80,4096],['retainHours','Giữ media lỗi (giờ)',1,72],['preSeconds','Video trước sự kiện (giây)',1,30]] as const).map(([key,label,min,max])=><label key={key}>{label}<input type="number" min={min} max={max} value={value[key]} onChange={e=>setValue({...value,[key]:e.target.valueAsNumber})}/></label>)}
  </div><div className="actions"><button onClick={()=>void call('tempPrefs115',value).then(()=>{refresh();notify('Đã lưu giới hạn cache.');}).catch(e=>notify(e.message))}>Lưu giới hạn</button>
   <button onClick={()=>void call<number>('tempClean115').then(bytes=>{refresh();notify('Đã giải phóng '+(bytes/1024**2).toFixed(1)+' MB cache không sử dụng.');}).catch(e=>notify(e.message))}>Dọn cache an toàn</button></div>
  {status.error&&<small role="status">{status.error}</small>}</div></section>;
}
