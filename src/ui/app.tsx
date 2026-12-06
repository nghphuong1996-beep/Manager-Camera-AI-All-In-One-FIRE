import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Camera as CameraIcon, CircleDot, Film, HardDrive, Layers, Settings2, Video, X, Shield, Send, Info, Moon, Sun, Network } from 'lucide-react';
import { blank, call, Camera, Found, Input, Settings, State, Status, Sort, ViewWall, Scope, NvrDevice, Quality } from './types';
import { Live } from './live';
import { DeviceForm, Devices, fromDiscovery } from './devices';
import { Playback, Preferences, Recording, type PlaybackMode } from './archive';
import { AiPanel,BotPanel } from './security';
import { GeminiPanel } from './gemini115';
import { DataPanel,EyesDialog,NvrList,NvrWizard } from './system111';
import { LocalViewer } from './viewer114';
import { BackupPanel } from './backup112';
import {useAutoSave} from './autosave112';
import {defaultNames,ResolutionPanel,type Resolution117,type CameraNames} from './resolution117';
import './style.css';
import './desktop118.css';
import type {Locations} from './locations120';
import {VpnPanel,type RemoteCamera} from './vpn121';
const productIcon=new URL('../../assets/fire.ico',import.meta.url).href;

const tabs=[
  {id:'live',name:'Xem trực tiếp',icon:Video},
  {id:'playback',name:'Xem lại',icon:Film},
  {id:'devices',name:'Quản lý camera',icon:Layers},
  {id:'recording',name:'Ghi hình',icon:HardDrive},
  {id:'ai',name:'AI An ninh',icon:Shield},
  {id:'telegram',name:'Telegram & Gemini AI',icon:Send},
  {id:'vpn',name:'MCP & VPN Camera từ xa',icon:Network},
  {id:'settings',name:'Cài đặt',icon:Settings2},
];
type Theme='light'|'dark';
function App() {
  const [theme,setTheme]=useState<Theme>(()=>localStorage.getItem('fire-desktop-theme')==='dark'?'dark':'light');
  useEffect(()=>{localStorage.setItem('fire-desktop-theme',theme);},[theme]);
  const themeToggle=()=>setTheme(value=>value==='light'?'dark':'light');
  const settingsSection=(id:string)=>{
    const target=document.getElementById(id);
    if(target instanceof HTMLDetailsElement)target.open=true;
    target?.scrollIntoView({block:'start'});
  };
  const [locations,setLocations]=useState<Locations>({sites:[],assigned:{}}),[location,setLocation]=useState('');
  const [archiveCamera,setArchiveCamera]=useState(''),[archiveMode,setArchiveMode]=useState<PlaybackMode>('videos');
  const openArchive=(id:string,mode:PlaybackMode)=>{setArchiveCamera(id);setArchiveMode(mode);setTab('playback');};
  const [tab,setTab]=useState('live'),[state,setState]=useState<State|null>(null),[message,setMessage]=useState(''),[form,setForm]=useState<Input|null>(null);
  const [removeDevice,setRemoveDevice]=useState(false),[view,setView]=useState<Scope>('lan'),[opened,setOpened]=useState<Record<Scope,boolean>>({lan:false,nvr:false});
  const [wizard,setWizard]=useState<{device?:NvrDevice;found?:Found;remote?:RemoteCamera}|null>(null),[eyes,setEyes]=useState<Camera|null>(null),[refreshes,setRefreshes]=useState<Record<string,number>>({});
  const [deviceDelete,setDeviceDelete]=useState(''),[aiChoice,setAiChoice]=useState('');
  const [status,setStatus]=useState<Record<string,Status>>({}),[deleting,setDeleting]=useState('');
  const notify=useCallback((text:string)=>setMessage(text),[]);
  const refresh=useCallback(()=>{void call<State>('state').then(setState).catch(e=>notify(e.message));},[notify]);
  const [tabReady,setTabReady]=useState(false);
  const tabSave=useAutoSave(tab,tabReady,async next=>{await call('lastTab',next);},tabReady);
  useEffect(()=>{
    void call<{tab:string}>('preferences112').then(({tab:current})=>{
     if(tabs.some(x=>x.id===current))setTab(current);
     setTabReady(true);
    }).catch(e=>notify(e.message));
  },[notify]);
  const chooseAiCamera=useCallback((id:string)=>{
    setAiChoice(id);void call('aiCamera114',id).catch(()=>{});
  },[]);
  const onStatus=useCallback((id:string,value:Status)=>setStatus(old=>old[id]===value?old:{...old,[id]:value}),[]);
  useEffect(()=>{
    void call<Locations>('locations120').then(setLocations).catch(e=>notify(e.message));
    void call<State>('state').then(data=>{setState(data);setView(data.lastView);setOpened({...{lan:false,nvr:false},[data.lastView]:true});}).catch(e=>notify(e.message));
  },[notify]);
  useEffect(()=>{if(message){const timer=setTimeout(()=>setMessage(''),4800);return ()=>clearTimeout(timer);}},[message]);
  const onAdd=()=>setForm({...blank});
  const refreshLocations=()=>void call<Locations>('locations120').then(setLocations).catch(e=>notify(e.message));
  const onSaved=(camera:Camera)=>{if(form?.remote)refreshLocations();onStatus(camera.id,'pending');setForm(null);refresh();};
  const onFound=(camera:Found)=>{if(/\bnvr/i.test(camera.model))setWizard({found:camera});else setForm(fromDiscovery(camera));};
  const updateSettings=(settings:Settings)=>{setState(old=>old?{...old,settings}:old);};
  const updateWall=(scope:Scope,value:ViewWall)=>setState(old=>old?{...old,walls:{...old.walls,[scope]:value},wall:scope==='lan'?value:old.wall}:old);
  const wall=(scope:Scope,action:string,index?:number,target?:number,sort?:Sort)=>{
    void call<ViewWall>('wall',action,index,target,sort,scope).then(value=>{
      updateWall(scope,value);if(action==='save')notify('Đã lưu bố cục.');
    }).catch(e=>notify(e.message));
  };
  const pickView=(scope:Scope)=>{setView(scope);setOpened(old=>({...old,[scope]:true}));void call('view',scope).catch(e=>notify(e.message));};
  const reconnect=(id:string,all=false)=>{
    void call(all?'reconnectNvr':'reconnect',id).then(()=>{
      const ids=all?state?.cameras.filter(c=>c.deviceId===id).map(c=>c.id)||[]:[id];
      setRefreshes(previous=>{const next={...previous};for(const key of ids)next[key]=(next[key]||0)+1;return next;});
    }).catch(e=>notify(e.message));
  };
  const onQuality=(id:string,q:Quality)=>{
    setState(old=>old?{...old,cameras:old.cameras.map(c=>c.id===id?{...c,quality:q}:c)}:old);
    void call('quality',id,q).catch(e=>notify(e.message));
  };
  const edit=(c:Camera)=>setForm({...c,password:'',gridPosition:(state?.walls[c.source==='nvr'?'nvr':'lan'].slots.indexOf(c.id)??-1)+1});
  const clone=(c:Camera)=>setForm({...c,id:'',parentId:c.id,confirmedDistinct:false,name:c.name+' - Mắt 2',channel:c.channel+1,mode:'off',ptz:false,sourceId:'',mainPath:'',subPath:'',lensCrop:undefined,crop:undefined,password:''});
  const split=(c:Camera,axis:'vertical'|'horizontal')=>{void call('split',c.id,axis).then(refresh).catch(e=>notify(e.message));};
  const askRemove=(id:string)=>{setRemoveDevice(false);setDeleting(id);};
  const remove=async()=>{
    try {const device=state?.cameras.find(c=>c.id===deleting)?.deviceId; await call(removeDevice?'removePhysical':'remove',removeDevice?device:deleting);notify('Đã bỏ camera khỏi danh sách.');setDeleting('');refresh();}
    catch(e){notify((e as Error).message);}
  };
  const [resolutions,setResolutions]=useState<Resolution117>({cameras:{},active:0,queued:0,total:0,done:0});
  const [names,setNames]=useState<CameraNames>(defaultNames);
  const fingerprint=useRef('');
  const refreshResolutions=useCallback(()=>{void call<Resolution117>('resolutionState117').then(value=>{
   const key=JSON.stringify(value);if(key!==fingerprint.current){fingerprint.current=key;setResolutions(value);}
  }).catch(()=>{});},[]);
  useEffect(()=>{
   refreshResolutions();const timer=setInterval(refreshResolutions,1500);
   void call<CameraNames>('overlayNames117').then(setNames).catch(()=>{});
   return()=>clearInterval(timer);
  },[refreshResolutions]);
  const site=locations.sites.some(entry=>entry.id===location)?location:'';
  const online=state?.cameras.filter(c=>status[c.id]==='online').length||0;
  return <div className="shell fire-desktop" data-theme={theme} data-view={tab}>
    <header className="app-header">
      <div className="brand"><span className="brand-icon"><CameraIcon size={20}/></span><div><strong>Manager Camera</strong><span>AI All In One</span></div></div>
      <nav aria-label="Điều hướng">{tabs.map(({id,name,icon:Icon})=><button key={id} onClick={()=>setTab(id)} className={tab===id?'active':''}
        aria-current={tab===id?'page':undefined} title={name}><Icon size={17}/><span>{name}</span></button>)}</nav>
      <div className="header-actions">
        <span className="header-version" title={tabSave.label}>V{state?.version||'1.2.1'}</span>
        <button className="icon-button theme-toggle" title={theme==='light'?'Chuyển sang nền tối':'Chuyển sang nền sáng'} aria-label="Đổi giao diện sáng tối"
          aria-pressed={theme==='dark'} onClick={themeToggle}>{theme==='light'?<Moon/>:<Sun/>}</button>
      </div>
    </header>
    <main className="workspace">
      <div className="content">
        {state ? <>
          {tab==='live'&&<div className="live-scope actions"><div className="live-sources">
            {(['lan','nvr'] as const).map(scope=>{
              const items=state.cameras.filter(c=>(c.source==='nvr')===(scope==='nvr')&&!c.hidden);
              const online=items.filter(c=>status[c.id]==='online').length,offline=items.filter(c=>status[c.id]==='offline'||status[c.id]==='auth').length;
              return <button key={scope} aria-pressed={view===scope} onClick={()=>pickView(scope)}>{scope==='lan'?'Xem trực tiếp LAN':'Xem qua đầu ghi NVR'} <small>{online} Online · {offline} Offline</small></button>;
            })}
            {view==='nvr'&&<><select aria-label="Lọc đầu ghi" value={state.walls.nvr.filter} onChange={e=>void call<ViewWall>('nvrFilter',e.target.value).then(value=>updateWall('nvr',value)).catch(err=>notify(err.message))}>
              <option value="">Tất cả đầu ghi</option>{state.nvrs.map(n=><option value={n.id} key={n.id}>{n.name}</option>)}</select>
              <button disabled={!state.nvrs.length} onClick={()=>setWizard({device:state.nvrs.find(n=>n.id===state.walls.nvr.filter)||state.nvrs[0]})}>Đồng bộ kênh</button></>}
            {!!locations.sites.length&&<select aria-label="Lọc địa điểm" value={site} onChange={e=>setLocation(e.target.value)}>
             <option value="">Tất cả địa điểm</option>{locations.sites.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
            </select>}
            </div><div className="live-status" aria-label="Trạng thái mạng và camera">
              <span title={state.lan[0]?.name||'Mạng nội bộ'}><Activity size={15}/>{state.lan[0]?.cidr||'Mạng nội bộ'}</span>
              <span><CircleDot size={14}/>{online}/{state.cameras.length} đang phát</span>
            </div>
          </div>}
          {(['lan','nvr'] as const).filter(scope=>opened[scope]).map(scope=>{
             const layout=state.walls[scope],filter=scope==='nvr'?layout.filter:'';
             const cameras=state.cameras.filter(c=>(c.source==='nvr')===(scope==='nvr')&&(!filter||c.deviceId===filter)&&(!site||locations.assigned[c.id]===site));
             const set=new Set(cameras.map(c=>c.id)), visible=tab==='live'&&view===scope;
             let current=layout;
             let positions:number[]=[];
             if(filter||site){positions=layout.slots.flatMap((id,i)=>id&&set.has(id)?[i]:[]);current={...layout,slots:positions.map(i=>layout.slots[i])};}
             return <div className="live-view" key={scope} hidden={!visible}><Live cameras={cameras} layout={current.size} kind={scope} activePane={visible} refreshes={refreshes} onQuality={onQuality} onSelectCamera={chooseAiCamera} resolutions={resolutions} names={names}
               onLayout={size=>void call<ViewWall>('gridSize',scope,size).then(value=>updateWall(scope,value)).catch(e=>notify(e.message))}
               wall={current} latency={state.settings.latency||'ultra'} statuses={status} onStatus={onStatus}
               onWall={(action,i,j,sort)=>wall(scope,action,(filter||site)&&action==='move'?positions[i!]:i,
               (filter||site)&&action==='move'?(positions[j!]??layout.slots.length+Math.max(0,j!-positions.length)):j,sort)}
               onEdit={edit} onOpenArchive={openArchive} onAdd={scope==='nvr'?()=>setWizard({}):onAdd} notify={notify}/></div>;
          })}
          {tab==='devices'&&<><Devices cameras={state.cameras.filter(c=>c.source==='camera')} statuses={status} onEdit={edit} onClone={clone} onSplit={split} onRemove={askRemove} onAdd={onAdd} onFound={onFound} notify={notify}/>
           <button className="primary nvr-add" onClick={()=>setWizard({})}>Thêm đầu ghi NVR</button>
           <NvrList nvrs={state.nvrs} cameras={state.cameras} statuses={status} onEdit={n=>setWizard({device:n})} onReconnect={reconnect} onRename={edit}
            onRemove={(id,device)=>device?setDeviceDelete(id):askRemove(id)}
            onHide={c=>void call('hide',c.id,!c.hidden).then(refresh).catch(e=>notify(e.message))}
            onLink={(id,primary)=>void call('link',id,primary).then(()=>{notify(primary?'Đã liên kết kênh NVR với camera LAN.':'Đã bỏ liên kết.');refresh();}).catch(e=>notify(e.message))}/></>}
          {tab==='devices'&&<details className="panel section settings-disclosure"><summary>Kiểm tra độ phân giải camera</summary>
            <ResolutionPanel cameras={state.cameras} state={resolutions} notify={notify} refresh={()=>{refresh();refreshResolutions();}}/>
          </details>}
          {tab==='recording'&&<Recording cameras={state.cameras} settings={state.settings} notify={notify} onChanged={refresh} toSettings={()=>setTab('settings')}/>}
          {tab==='playback'&&<Playback cameras={state.cameras} notify={notify} cameraId={archiveCamera} onCamera={setArchiveCamera} mode={archiveMode} onMode={setArchiveMode}/>}
          {tab==='ai'&&<AiPanel cameras={state.cameras} notify={notify} preferred={aiChoice} onSelect={chooseAiCamera} openGemini={()=>setTab('telegram')}/>}
          {tab==='telegram'&&<>
            <div className="page-head"><h1>Telegram &amp; Gemini AI</h1><button onClick={()=>document.getElementById('telegram-bot')?.scrollIntoView({block:'start'})}><Send size={16}/> Cài đặt Telegram Bot</button></div>
            <GeminiPanel camera={aiChoice} cameras={state.cameras} notify={notify}/>
            <div id="telegram-bot"><BotPanel notify={notify}/></div>
          </>}
          {tab==='vpn'&&<VpnPanel cameras={state.cameras} locations={locations} updateLocations={setLocations} notify={notify} onAdd={(remote,nvr)=>{
           if(nvr)setWizard({remote});else setForm({...blank,ip:remote.ip,rtspPort:remote.rtspPort,onvifPort:remote.onvifPort??80,remote:{method:remote.method,site:remote.site}});
          }}/>}
          {tab==='settings'&&<div className="settings-layout">
            <aside className="settings-index" aria-label="Các mục cài đặt">
              {([['settings-appearance','Giao diện'],['settings-storage','Lưu trữ video'],['settings-windows','Windows'],['settings-overlays','Tên camera'],
                ['settings-cache','Cache và dung lượng'],['settings-recovery','Khôi phục video'],['settings-backup','Sao lưu và chuyển máy'],
                ['settings-data','Chẩn đoán và dữ liệu'],['settings-author','Giới thiệu']] as const).map(([id,label])=>
                <button key={id} onClick={()=>settingsSection(id)}>{label}</button>)}
            </aside>
            <div className="settings-detail">
            <div className="page-head"><h1>Cài đặt</h1></div>
            <section className="panel section settings-appearance" id="settings-appearance">
              <div className="section-head"><div><h2>Giao diện</h2><p>Chọn nền cho bảng điều khiển.</p></div>
                <div className="actions"><button aria-pressed={theme==='light'} onClick={()=>setTheme('light')}><Sun size={16}/> Sáng</button>
                <button aria-pressed={theme==='dark'} onClick={()=>setTheme('dark')}><Moon size={16}/> Tối</button></div>
              </div>
            </section>
            <Preferences settings={state.settings} notify={notify} onSave={updateSettings} names={names} onNames={setNames}/><details id="settings-backup" className="panel section settings-disclosure"><summary>Sao lưu và chuyển máy</summary><BackupPanel notify={notify}/></details>
             <details id="settings-data" className="panel section settings-disclosure"><summary>Chẩn đoán và dữ liệu ứng dụng</summary><DataPanel notify={notify}/></details>
             <details id="settings-author" className="panel section author-panel"><summary><Info size={16}/> Giới thiệu</summary>
              <div className="author-card"><img src={productIcon} alt="" width="132" height="132"/>
               <div><h2>Manager Camera AI All In One FIRE</h2><p>Phiên bản V{state.version}</p><p>Tác giả Nguyễn Hoài Phương — NHP DIGITAL</p><p>Copyright © 2026 Nguyễn Hoài Phương — NHP DIGITAL.</p><p>Smart Camera Management • AI Security • All-in-One Solution</p>
               </div>
              </div>
             </details></div></div>}
        </>:<div className="empty-state">Đang mở bảng điều khiển…</div>}
      </div>
    </main>
    {form&&<DeviceForm initial={form} close={()=>setForm(null)} onSaved={onSaved} onAutoSaved={refresh} notify={notify} onEyes={()=>{setEyes(form);setForm(null);}}/>}
    {wizard&&<NvrWizard seed={wizard} close={()=>setWizard(null)} saved={()=>{if(wizard.remote)refreshLocations();refresh();notify('Đã lưu đầu ghi và các kênh được chọn.');}}/>}
    {eyes&&<EyesDialog camera={eyes} close={()=>setEyes(null)} saved={()=>{refresh();notify('Đã lưu các kênh độc lập.');}}/>}
    {deviceDelete&&<div className="modal-bg"><section className="modal narrow panel" role="dialog" aria-label="Bỏ đầu ghi"><header><h2>Bỏ đầu ghi và tất cả kênh đã lưu?</h2></header>
      <div className="form-body">Thao tác chỉ cập nhật danh sách trong FIRE.</div><footer><button onClick={()=>setDeviceDelete('')}>Hủy</button><button className="primary" onClick={()=>void call('removePhysical',deviceDelete).then(()=>{setDeviceDelete('');refresh();}).catch(e=>notify(e.message))}>Bỏ đầu ghi</button></footer>
    </section></div>}
    {deleting&&<div className="modal-bg"><section className="modal narrow panel" role="dialog" aria-label="Xác nhận xóa camera">
      <header><h2>Bỏ camera khỏi danh sách?</h2></header><div className="form-body">Ứng dụng sẽ dừng ghi camera này. Các video đã lưu vẫn xuất hiện trong mục Xem lại.<br/><label className="toggle-row"><span>Xóa toàn bộ thiết bị và các kênh của nó</span><input type="checkbox" checked={removeDevice} onChange={e=>setRemoveDevice(e.target.checked)}/></label></div>
      <footer><button onClick={()=>setDeleting('')}>Hủy</button><button className="primary" onClick={()=>void remove()}>Bỏ camera</button></footer>
    </section></div>}
    {message&&<div className="toast" role="status">{message}<button className="icon-button" aria-label="Đóng thông báo" onClick={()=>setMessage('')}><X/></button></div>}
  </div>;
}
createRoot(document.getElementById('root')!).render(location.pathname==='/viewer'?<LocalViewer/>:<App/>);
