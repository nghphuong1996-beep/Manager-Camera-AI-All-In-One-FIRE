import {useEffect,useState} from 'react';
import {Camera,ExternalLink,Link2,RefreshCw,ShieldCheck} from 'lucide-react';
import {call} from './types';
import type {Locations} from './locations120';
import type {Notify} from './live';

type Action='snapshot'|'motion'|'events';
type Channel={id:string;serial:string;channel:number|null;name:string;model:string;online:boolean|null;saved:boolean;label?:string;location?:string;cameraId?:string;canLink:boolean};
type Status={status:string;message:string;busy:boolean;region?:string;server?:string;expires?:number;capabilities:Record<Action|'devices'|'ptz',boolean>;channels:Channel[]};
type Edit={name?:string;location?:string};
type Result={image?:string;enabled?:boolean|null;events?:{summary:string;time:string}[]};

const messages:Record<string,string>={disconnected:'Chưa kết nối',authenticating:'Đang xác thực trong trình duyệt',connected:'Đã xác thực IMOU MCP',reauthorize:'Cần đăng nhập lại',
 permission:'Thiếu quyền',blocked:'Không được hỗ trợ',network:'Lỗi kết nối',rate:'Tạm giới hạn yêu cầu',session:'Phiên đã đóng',invalid:'Phản hồi chưa tương thích'};
const actionLabels={snapshot:'Chụp ảnh qua IMOU',motion:'Đọc trạng thái chuyển động',events:'Xem sự kiện IMOU'};

export function ImouPanel({cameras,locations,notify}:{cameras:{id:string;name:string}[];locations:Locations;notify:Notify}){
 const [status,setStatus]=useState<Status>(),[region,setRegion]=useState('auto'),[pending,setPending]=useState('');
 const [chosen,setChosen]=useState<Set<string>>(new Set()),[edits,setEdits]=useState<Record<string,Edit>>({});
 const [inspect,setInspect]=useState<{id:string;result:Result}>(),[target,setTarget]=useState<Record<string,string>>({});
 useEffect(()=>{
  let current=true;
  const poll=()=>void call<Status>('imouStatus122').then(s=>{if(current)setStatus(s);}).catch(()=>{});
  poll();const timer=window.setInterval(poll,pending||status?.busy?800:3500);
  return ()=>{current=false;window.clearInterval(timer);};
 },[pending,status?.busy]);
 const run=async(op:string,...args:unknown[])=>{
  setPending(op);
  try{setStatus(await call<Status>(op,...args));return true;}
  catch(error){notify((error as Error).message);return false;}
  finally{setPending('');}
 };
 const read=async(id:string,action:Action)=>{
  setPending('inspect');setInspect(undefined);
  try{setInspect({id,result:await call<Result>('imouInspect122',id,action)});}
  catch(error){notify((error as Error).message);}
  finally{setPending('');}
 };
 const disconnect=async()=>{
  if(!window.confirm('Ngắt tài khoản IMOU và bỏ danh sách MCP đã đồng bộ trên FIRE?'))return;
  if(await run('imouLogout122')){setChosen(new Set());setEdits({});setInspect(undefined);setTarget({});}
 };
 const busy=!!pending||status?.busy,connected=status?.status==='connected',rows=status?.channels||[];
 const canLogin=!connected&&!busy;
 const update=(id:string,value:Edit)=>setEdits(old=>({...old,[id]:{...old[id],...value}}));
 const save=async ()=>{
  const saved=rows.filter(row=>chosen.has(row.id)).map(row=>({id:row.id,name:edits[row.id]?.name??row.label??row.name,
   location:edits[row.id]?.location??row.location??''}));
  if(await run('imouSave122',saved)){setChosen(new Set());setEdits({});}
 };
 return <section className="section panel" aria-labelledby="imou-mcp-title">
  <div className="section-head"><div className="section-heading"><ShieldCheck/><h2 id="imou-mcp-title">IMOU MCP</h2></div>
   <button onClick={()=>void call('vpnOpen121','imou').catch(e=>notify(e.message))}><ExternalLink size={15}/> Tài liệu Imou</button></div>
  <div className="prefs-body">
   <p role="status"><strong>{messages[status?.status||'disconnected']||'Chưa nghiệm thu'}</strong>{status?.server&&' · '+status.server}</p>
   {status?.message&&<p className="notice">{status.message}</p>}
   <p>Đăng nhập trên trang chính thức của Imou để đọc danh sách, ảnh chụp và sự kiện theo quyền tài khoản. Thêm nguồn LAN hoặc VPN để xem trực tiếp, ghi hình và chạy AI cục bộ.</p>
   <p>FIRE lưu phiên bằng Windows DPAPI. Hãy chọn đúng khu vực đã đăng ký tài khoản Imou Life.</p>
   <div className="actions">
    {!connected&&<><select aria-label="Khu vực IMOU" value={region} disabled={!!busy} onChange={e=>setRegion(e.target.value)}>
     <option value="auto">Tự chọn máy chủ</option><option value="sg">Đông Á</option><option value="fk">Trung Âu</option><option value="vg">Tây Châu Mỹ</option>
    </select><button className="primary" disabled={!canLogin} onClick={()=>void run('imouLogin122',region)}>Đăng nhập IMOU</button></>}
    {busy&&<button onClick={()=>void call('imouCancel122').catch(e=>notify(e.message))}>Hủy thao tác</button>}
    {connected&&<button disabled={busy} onClick={()=>void run('imouScan122')}><RefreshCw size={15}/> Đồng bộ lại</button>}
    {(connected||status?.expires||rows.length>0)&&<button disabled={busy} onClick={()=>void disconnect()}>Ngắt liên kết tài khoản</button>}
   </div>
   {connected&&status?.capabilities.ptz&&<p>Phiên có công cụ PTZ. Điều khiển trực tiếp trong FIRE dùng nguồn LAN/VPN có PTZ đã kiểm tra.</p>}
   {connected&&!rows.length&&<p>Phiên hiện tại chưa trả kênh camera.</p>}
   {!!rows.length&&<div className="mcp-channels">
    <div className="actions"><button disabled={!connected||busy} onClick={()=>setChosen(new Set(rows.map(row=>row.id)))}>Chọn tất cả</button>
     <button disabled={!chosen.size||busy} onClick={()=>setChosen(new Set())}>Bỏ chọn</button>
     <button className="primary" disabled={!connected||busy||!chosen.size} onClick={()=>void save()}>Lưu kênh đã chọn ({chosen.size})</button></div>
    {rows.map(row=>{
     const linked=cameras.find(camera=>camera.id===row.cameraId);
     const choose=(active:boolean)=>setChosen(old=>{const next=new Set(old);if(active)next.add(row.id);else next.delete(row.id);return next;});
     return <article className="panel mcp-channel" key={row.id}>
      <div className="mcp-channel-title"><label><input type="checkbox" checked={chosen.has(row.id)} disabled={!connected||busy} onChange={e=>choose(e.target.checked)}/> {row.label||row.name}</label>
       <span>{row.online===null?'Trạng thái chưa rõ':row.online?'Online theo Imou':'Offline theo Imou'}</span></div>
      <small>{row.model||'IMOU'} · {row.serial} · Kênh {row.channel??'chưa xác định'} · {linked?'Ghép video với '+linked.name:'MCP · Chưa ghép video'}</small>
      <div className="form-grid">
       <label>Tên trong FIRE<input value={edits[row.id]?.name??row.label??row.name} maxLength={120} disabled={!connected||busy} onChange={e=>{choose(true);update(row.id,{name:e.target.value});}}/></label>
       <label>Địa điểm<select value={edits[row.id]?.location??row.location??''} disabled={!connected||busy} onChange={e=>{choose(true);update(row.id,{location:e.target.value});}}>
        <option value="">Chưa gán</option>{locations.sites.map(site=><option key={site.id} value={site.id}>{site.name}</option>)}
       </select></label>
      </div>
      {connected&&<div className="actions">{(Object.keys(actionLabels) as Action[]).filter(action=>status?.capabilities[action]).map(action=>
       <button key={action} disabled={busy} onClick={()=>void read(row.id,action)}>{action==='snapshot'&&<Camera size={15}/>} {actionLabels[action]}</button>)}
       {row.saved&&<button disabled={busy} onClick={()=>{if(window.confirm('Bỏ kênh khỏi danh sách MCP đã lưu trong FIRE?'))void run('imouRemove122',row.id);}}>Bỏ kênh đã lưu</button>}</div>}
      {row.saved&&row.canLink&&!!cameras.length&&<div className="actions">
       <select aria-label={'Nguồn LAN hoặc VPN cho '+row.name} value={target[row.id]||''} disabled={busy} onChange={e=>setTarget(old=>({...old,[row.id]:e.target.value}))}>
        <option value="">Chọn camera LAN/VPN có cùng serial</option>{cameras.map(camera=><option key={camera.id} value={camera.id}>{camera.name}</option>)}
       </select>
       <button disabled={busy||!target[row.id]} onClick={()=>void run('imouLink122',row.id,target[row.id])}><Link2 size={15}/> Xác minh và ghép</button>
      </div>}
      {inspect?.id===row.id&&<div className="notice" role="status">
       {inspect.result.image&&<img className="mcp-snapshot" src={inspect.result.image} alt={'Ảnh Imou của '+row.name}/>}
       {Object.hasOwn(inspect.result,'enabled')&&<p>{inspect.result.enabled===null?'Imou chưa cung cấp trạng thái chuyển động.':inspect.result.enabled?'Phát hiện chuyển động đang bật.':'Phát hiện chuyển động đang tắt.'}</p>}
       {inspect.result.events&&(inspect.result.events.length?<ul>{inspect.result.events.map((item,index)=><li key={index}>{item.time} {item.summary}</li>)}</ul>:<p>Imou chưa trả sự kiện khả dụng cho truy vấn này.</p>)}
      </div>}
     </article>;
    })}
   </div>}
  </div>
 </section>;
}

