import { useEffect, useState } from 'react';
import { Check, ChevronDown, Network, Pencil, Plus, Radio, Search, Trash2, Video, X } from 'lucide-react';
import { useAutoSave } from './autosave112';
import { Adapter, blank, brandNames, call, Camera, Check as CheckResult, Crop, Found, Input, Status } from './types';
import { Notify, statusText } from './live';
import {DeviceThumbnail,useDeviceThumbnails} from './device-thumbnail';

export function Devices({cameras,statuses,onEdit,onRemove,onClone,onSplit,onAdd,onFound,notify}:{
  cameras:Camera[];statuses:Record<string,Status>;onEdit:(c:Camera)=>void;onRemove:(id:string)=>void;
  onClone:(c:Camera)=>void;onSplit:(c:Camera,axis:'vertical'|'horizontal')=>void;
  onAdd:()=>void;onFound:(c:Found)=>void;notify:Notify;
}) {
  const [networks,setNetworks]=useState<Adapter[]>([]),[ip,setIp]=useState(''),[results,setResults]=useState<Found[]|null>(null),[busy,setBusy]=useState(false);
  const [query,setQuery]=useState('');
  const [lens,setLens]=useState<Camera>(),[axis,setAxis]=useState<'vertical'|'horizontal'>('vertical'),[confirmed,setConfirmed]=useState(false);
  useEffect(()=>{void call<Adapter[]>('network').then(items=>{setNetworks(items);setIp(items[0]?.address||'');}).catch(e=>notify(e.message));},[notify]);
  async function scan() {
    setBusy(true);setResults(null);
    try {setResults(await call<Found[]>('discover',ip));} catch (e) {notify((e as Error).message);}
    finally {setBusy(false);}
  }
  const visible=cameras.filter(c=>[c.name,c.ip,c.model].join(' ').toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi')));
  const images=useDeviceThumbnails(visible.map(c=>c.id));
  return <>
    <div className="page-head"><div><h1>Quản lý camera</h1><p>Thêm camera theo IP, ONVIF hoặc kênh đầu ghi.</p></div>
      <button className="primary" onClick={onAdd}><Plus size={17}/> Thêm camera</button></div>
    <section className="panel section">
      <div className="section-head"><div className="section-heading"><Network/><div><h2>Tìm thiết bị ONVIF</h2><p>Chọn card mạng kết nối với LAN bạn quản lý.</p></div></div>
        <div className="actions"><select aria-label="Card mạng" value={ip} onChange={e=>{setIp(e.target.value);setResults(null);}}>{!networks.length&&<option value="">Chưa có card mạng LAN</option>}{networks.map(n=><option key={n.address} value={n.address}>{n.name} · {n.cidr}</option>)}</select><button onClick={()=>void scan()} disabled={busy||!ip}><Radio size={16}/>{busy?'Đang tìm…':'Tìm thiết bị'}</button></div></div>
      {results && (results.length ? <div className="results">{results.map(c=><button key={c.ip} onClick={()=>onFound(c)}><Video size={16}/><span>{c.ip}<small>{c.model||'Thiết bị ONVIF'} · cổng {c.port}</small></span><Plus size={16}/></button>)}</div>
        : <div className="notice">Chưa nhận được phản hồi ONVIF trên card mạng này.</div>)}
    </section>
    <section className="panel section">
      <div className="section-head"><h2>Thiết bị đã lưu <small className="count">{cameras.length}</small></h2><label className="search"><Search size={16}/><input placeholder="Tìm theo tên, IP, model" aria-label="Tìm thiết bị đã lưu" value={query} onChange={e=>setQuery(e.target.value)}/></label></div>
      <div className="device-gallery">
        {visible.map(c=>{
         const status=statuses[c.id]||(c.brand==='ezviz'&&!c.hasPassword?'waiting':'pending');
         return <article className="device-card" key={c.id}>
          <div className="device-card-top">
           <span className="device-glyph"><Video size={24}/></span>
           <span className={'device-status '+(c.hidden?'pending':status)}><span/>{c.hidden?'Đã ẩn':statusText[status]}</span>
          </div>
          <div className="device-card-name"><h3 title={c.name}>{c.name}</h3><span className="mono">{c.ip}</span></div>
          <DeviceThumbnail name={c.name} image={images[c.id]} online={!c.hidden&&status==='online'}/>
          <p>{[brandNames[c.brand||'imou'],c.model,c.protocol.toUpperCase()].filter(Boolean).join(' · ')}</p>
          <div className="device-card-actions">
           <button title={'Sửa '+c.name} onClick={()=>onEdit(c)}><Pencil size={15}/> Chi tiết</button>
           <button className="icon-button" title="Quản lý mắt camera" aria-label={'Quản lý mắt '+c.name} onClick={()=>{setLens(c);setConfirmed(false);}}><Video/></button>
           <button className="icon-button danger" title="Xóa camera" aria-label={'Xóa '+c.name} onClick={()=>onRemove(c.id)}><Trash2/></button>
          </div>
         </article>;
        })}
      </div>
      {!visible.length&&<div className="empty-state"><Video size={28}/><span>{cameras.length?'Không có camera khớp với tìm kiếm.':'Chưa lưu camera nào'}</span></div>}
    </section>
    {lens&&<div className="modal-bg"><section className="modal narrow panel" role="dialog" aria-label="Nguồn video riêng">
      <header><h2>Nguồn video · {lens.name}</h2><button className="icon-button" title="Đóng" onClick={()=>setLens(undefined)}><X/></button></header>
      <div className="form-body">
        <p>Thêm kênh mới nếu ONVIF hoặc RTSP trả về một hình riêng. Chọn nguồn hoặc kênh rồi kiểm tra khung hình.</p>
        <button onClick={()=>{onClone(lens);setLens(undefined);}}>Thêm kênh nguồn riêng</button>
        {!lens.lensCrop&&<div className="prefs-body">
          <label>Chia hình đã ghép<select value={axis} onChange={e=>setAxis(e.target.value as typeof axis)}><option value="vertical">Trái và phải</option><option value="horizontal">Trên và dưới</option></select></label>
          <label className="toggle-row"><span>Tôi đã thấy hai góc nhìn khác nhau trong cùng khung hình</span><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/></label>
          <button disabled={!confirmed||!lens.hasPassword} onClick={()=>{onSplit(lens,axis);setLens(undefined);}}>Tạo hai mắt từ hình ghép</button>
        </div>}
      </div>
    </section></div>}
  </>;
}

type Protocol='auto'|'onvif'|'linked'|'off';
type ControlCheck={preferences:{protocol:Protocol};capabilities:{diagnostic:string;pan:boolean;tilt:boolean;zoom:boolean;preset:boolean;twoWay:boolean;checked:number}};
function DeviceControl({id,onProblem}:{id:string;onProblem:(message:string)=>void}){
 const [state,setState]=useState<ControlCheck>(),[checking,setChecking]=useState(false);
 useEffect(()=>{let current=true;void call<ControlCheck>('controlState',id).then(next=>{if(current)setState(next);}).catch(e=>{if(current)onProblem(e.message);});return()=>{current=false;};},[id,onProblem]);
 const run=(method:string,...args:unknown[])=>{
  setChecking(true);void call<ControlCheck>(method,id,...args).then(setState).catch(e=>onProblem(e.message)).finally(()=>setChecking(false));
 };
 const c=state?.capabilities;
 return <details className="control-diagnostics"><summary>Điều khiển PTZ và đàm thoại</summary>
  <label>Giao thức điều khiển<select value={state?.preferences.protocol||'auto'} disabled={!state||checking} onChange={e=>run('controlPrefs',{protocol:e.target.value as Protocol})}>
   <option value="auto">Tự động</option><option value="onvif">ONVIF trên kênh hiện tại</option><option value="linked">Qua kênh liên kết</option><option value="off">Tắt PTZ vật lý</option>
  </select></label>
  <p>Dùng cấu hình camera đã lưu để kiểm tra khả năng giao thức. Kiểm tra motor và loa thực tế từ bảng điều khiển khi đang xem.</p>
  <div className="actions"><button type="button" disabled={checking} onClick={()=>run('controlInspect')}>{checking?'Đang kiểm tra…':'Kiểm tra PTZ, preset và backchannel'}</button>
   {c?.diagnostic&&<button type="button" onClick={()=>void call('copyPtzDiagnostic',id).catch(e=>onProblem(e.message))}>Sao chép chẩn đoán</button>}</div>
  {!!c?.checked&&<p>{c.pan||c.tilt||c.zoom?'Có khả năng PTZ công bố':'Chưa xác minh PTZ'} · {c.preset?'Có preset':'Chưa xác minh preset'} · {c.twoWay?'Có backchannel tương thích':'Chưa xác minh backchannel'}</p>}
  {c?.diagnostic&&<pre>{c.diagnostic}</pre>}
 </details>;
}

export function DeviceForm({initial,close,onSaved,onAutoSaved,notify,onEyes}:{initial:Input;close:()=>void;onSaved:(c:Camera)=>void;onAutoSaved:()=>void;notify:Notify;onEyes?:()=>void}) {
  const [form,setForm]=useState(initial),[testing,setTesting]=useState(false),[saving,setSaving]=useState(false),[probe,setProbe]=useState<CheckResult|null>(null),[error,setError]=useState('');
  const [samples,setSamples]=useState<string[]>([]);
  const display=useAutoSave({name:form.name,fit:form.fit,fitExplicit:form.fitExplicit,aspect:form.aspect,crop:form.crop},
    !!initial.id&&form.name.trim().length>0,async next=>{if(initial.id){await call('cameraDisplay',initial.id,next);onAutoSaved();}},!!initial.id);
  const set=<K extends keyof Input>(key:K,value:Input[K])=>{setForm({...form,[key]:value,confirmedDistinct:false});setProbe(null);setSamples([]);setError('');};
  const crop=(key:'crop'|'lensCrop',field:keyof Crop,value:number)=>{
    const current=form[key]||{x:0,y:0,w:1,h:1};
    set(key,{...current,[field]:value/100});
  };
  const switchBrand=(brand:Input['brand'])=>{
    setForm(old=>({...old,brand,protocol:brand==='onvif'||brand==='hikvision'?'onvif':'rtsp'}));setProbe(null);
  };
  const test=async()=>{
    setTesting(true);setError('');setProbe(null);
    try {setProbe(await call<CheckResult>('probe',form));} catch (e) {setError((e as Error).message);}
    finally {setTesting(false);}
  };
  async function save() {
    setSaving(true);setError('');
    try {onSaved(await call<Camera>('save',form));notify('Đã lưu camera.');}
    catch (e) {setError((e as Error).message);}
    finally {setSaving(false);}
  }
  useEffect(()=>{
    const escape=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!saving&&!testing){event.stopPropagation();event.preventDefault();close();}
    };
    window.addEventListener('keydown',escape);
    return()=>window.removeEventListener('keydown',escape);
  },[saving,testing,close]);
  return <div className="modal-bg" onMouseDown={e=>{if(e.target===e.currentTarget&&!saving&&!testing)close();}}>
    <form className="modal panel" onSubmit={e=>{e.preventDefault();void save();}} aria-label={form.id?'Sửa camera':'Thêm camera'}>
      <header><div className="section-heading"><Video/><div><h2>{form.id?'Sửa camera':'Thêm camera'}</h2><p>{form.remote?'Nhập thông tin thiết bị trên mạng từ xa.':'Nhập thông tin kết nối LAN của thiết bị.'}</p></div></div><button type="button" className="icon-button" title="Đóng" onClick={close} disabled={saving||testing}><X/></button></header>
      <div className="form-body">
        <fieldset disabled={testing||saving} className="form-grid">
          <label>Tên camera<input value={form.name} onChange={e=>set('name',e.target.value)} placeholder="Ví dụ Cổng chính" required maxLength={96}/></label>
          <label>Địa chỉ IP<input value={form.ip} onChange={e=>set('ip',e.target.value)} placeholder="192.168.1.100" required/></label>
          <label>Thương hiệu<select value={form.brand||'imou'} onChange={e=>switchBrand(e.target.value as Input['brand'])}>{Object.entries(brandNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
          <label>Nguồn<select value={form.source} onChange={e=>set('source',e.target.value as Input['source'])}><option value="camera">Camera trực tiếp</option><option value="nvr">Đầu ghi NVR</option></select></label>
          <label>Giao thức<select value={form.protocol} onChange={e=>set('protocol',e.target.value as Input['protocol'])}><option value="rtsp">RTSP theo thương hiệu</option><option value="onvif">ONVIF – tìm cấu hình RTSP</option></select></label>
          <label>Username<input autoComplete="off" value={form.username} onChange={e=>set('username',e.target.value)}/></label>
          <label>Safety Code hoặc mật khẩu<input type="password" autoComplete="new-password" value={form.password} onChange={e=>set('password',e.target.value)} placeholder={form.id?'Để trống để dùng mật khẩu đã lưu':''}/></label>
          <label>Model<input value={form.model} onChange={e=>set('model',e.target.value)} placeholder="Tùy chọn"/></label>
          <label>Cổng RTSP<input type="number" min={1} max={65535} value={form.rtspPort} onChange={e=>set('rtspPort',Number(e.target.value))}/></label>
          <label>Kênh video<input type="number" min={1} max={256} value={form.channel} onChange={e=>set('channel',Number(e.target.value))}/></label>
          <label>Vị trí ô<input type="number" min={1} max={4096} value={form.gridPosition||''} placeholder="Theo bố cục đã lưu" onChange={e=>set('gridPosition',Number(e.target.value)||undefined)}/></label>
          <small role="status">{display.label}</small><label>Chế độ hiển thị<select value={form.fitExplicit?form.fit||'contain':'contain'} onChange={e=>setForm({...form,fit:e.target.value as Input['fit'],fitExplicit:true})}><option value="contain">Contain · Toàn cảnh</option><option value="cover">Cover · Lấp khung</option><option value="stretch">Stretch · Kéo giãn</option></select></label>
          <label>Tỷ lệ khung<select value={form.aspect||'wide'} onChange={e=>set('aspect',e.target.value as Input['aspect'])}><option value="wide">16:9</option><option value="original">Tỷ lệ nguồn (gốc)</option><option value="standard">4:3</option></select></label>
          <label className="toggle-row"><span>Ẩn trên lưới</span><input type="checkbox" checked={form.hidden===true} onChange={e=>set('hidden',e.target.checked)}/></label>
        </fieldset>
        <details open={form.protocol==='onvif'||form.brand==='custom'}><summary><ChevronDown size={16}/> Đường dẫn RTSP và cổng ONVIF</summary>
          <fieldset disabled={testing||saving} className="form-grid">
            <label>Đường dẫn HD<input value={form.mainPath} onChange={e=>set('mainPath',e.target.value)} placeholder="Tự chọn theo cấu hình"/></label>
            <label>Đường dẫn SD<input value={form.subPath} onChange={e=>set('subPath',e.target.value)} placeholder="Tự chọn theo cấu hình"/></label>
            <label>Cổng ONVIF<input type="number" min={1} max={65535} value={form.onvifPort} onChange={e=>set('onvifPort',Number(e.target.value))}/></label>
            <label>Source Token ONVIF<input value={form.sourceId||''} onChange={e=>set('sourceId',e.target.value)}/></label>
            <label>Đường dẫn ONVIF<input value={form.onvifPath} onChange={e=>set('onvifPath',e.target.value)}/></label>
          </fieldset>
        </details>
        {initial.id&&<DeviceControl id={initial.id} onProblem={setError}/>}
        <details><summary>Vùng cắt hiển thị và vùng mắt</summary>
          <label className="toggle-row"><span>Cắt lề video trong trình xem</span><input type="checkbox" checked={!!form.crop} onChange={e=>set('crop',e.target.checked?{x:0,y:0,w:1,h:1}:undefined)}/></label>
          {(['crop','lensCrop'] as const).map(key=>form[key]&&<fieldset className="form-grid" key={key}><legend>{key==='crop'?'Vùng hiển thị (%)':'Vùng mắt trên ảnh ghép (%)'}</legend>
            {(['x','y','w','h'] as const).map(field=><label key={field}>{({x:'Trái',y:'Trên',w:'Rộng',h:'Cao'})[field]}<input type="number" min="0" max="100" step="1" value={Math.round(form[key]![field]*100)} onChange={e=>crop(key,field,Number(e.target.value))}/></label>)}</fieldset>)}
        </details>
        {form.parentId&&<div className="prefs-body">
          <button type="button" disabled={testing||saving||!(probe?.hd.ok||probe?.sd.ok)} onClick={()=>{setTesting(true);void call<string[]>('lensImages',form,form.parentId).then(setSamples).catch(e=>setError(e.message)).finally(()=>setTesting(false));}}>So sánh khung hình hai nguồn</button>
          {samples.length===2&&<><div className="lens-samples">{samples.map((img,i)=><figure key={i}><img src={img} alt={i?'Nguồn ứng viên':'Nguồn gốc'}/><figcaption>{i?'Nguồn ứng viên':'Nguồn gốc'}</figcaption></figure>)}</div>
          <label className="toggle-row"><span>Hai khung là hai góc nhìn từ hai mắt khác nhau</span><input type="checkbox" checked={form.confirmedDistinct===true} onChange={e=>setForm({...form,confirmedDistinct:e.target.checked})}/></label></>}
        </div>}
        {form.id&&form.brand==='ezviz'&&form.source==='camera'&&onEyes&&<button type="button" onClick={onEyes}>Tách camera hai mắt</button>}
        {form.brand==='ezviz'&&<p>Kiểm tra LAN Live View trong EZVIZ trên cùng mạng. Nếu firmware cho phép, bật RTSP hoặc ONVIF bằng ứng dụng hãng rồi thử lại.</p>}
        {error&&<div className="notice error" role="alert">{error}</div>}
        {probe&&<div className="test-result" role="status">
          {(['hd','sd'] as const).map(q=><div key={q} className={probe[q].ok?'success-text':'error-text'}>{probe[q].ok&&<Check size={16}/>}<b>{q.toUpperCase()}</b> {probe[q].ok?['Đã giải mã',probe[q].video,probe[q].width+'×'+probe[q].height,probe[q].fps?probe[q].fps+' FPS':'',probe[q].audio?'Âm thanh '+probe[q].audio:''].filter(Boolean).join(' · '):probe[q].reason}</div>)}
          <small>TCP RTSP {probe.rtspPort} · TCP ONVIF {probe.onvifPort} · {probe.onvifState} {probe.identity?.firmware&&' · Firmware '+probe.identity.firmware}</small>
          {probe.sources.length>0&&<small>Nguồn ONVIF {probe.sources.length} · {probe.sources.map(source=>source.id+' / '+source.profiles+' profile').join(' · ')}</small>}
          {probe.sources.filter(s=>s.profiles>0).map(source=><button type="button" key={source.id} onClick={()=>{setForm({...form,protocol:'onvif',sourceId:source.id});setProbe(null);}}>Dùng nguồn {source.id} rồi kiểm tra lại</button>)}
          <small>{probe.ptz?'ONVIF công bố PTZ. ':''}{probe.motion?'ONVIF công bố Events.':''}</small>
        </div>}
      </div>
      <footer><button type="button" onClick={()=>void test()} disabled={testing||saving}><Radio size={16}/>{testing?'Đang kiểm tra…':'Kiểm tra kết nối'}</button>
        <div className="actions"><button type="button" disabled={saving||testing} onClick={close}>{form.id?'Đóng':'Hủy'}</button><button className="primary" disabled={testing||saving||!!form.parentId&&!form.confirmedDistinct}>{saving?'Đang lưu…':'Lưu camera'}</button></div></footer>
    </form></div>;
}
export function fromDiscovery(c:Found):Input {
  const nvr=/\bnvr/i.test(c.model);
  return {...blank,ip:c.ip,name:c.model||'Camera '+c.ip,model:c.model,brand:/^CS-/i.test(c.model)?'ezviz':'auto',onvifPort:c.port,onvifPath:c.path,protocol:nvr?'rtsp':'onvif',source:nvr?'nvr':'camera'};
}
