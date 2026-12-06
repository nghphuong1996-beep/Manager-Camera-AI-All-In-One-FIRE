import {useState} from 'react';
import {ScanLine} from 'lucide-react';
import {call,type Camera,type Quality} from './types';
import type {Notify} from './live';

export type Profile117={id:Quality;label:string;width:number;height:number;mp:number;role:'main'|'sub'|'third'|'alternate';fps?:number;codec?:string;bitrate?:number;verifiedAt:number;origin:'frame'|'probe'};
export type Channel117={profiles:Profile117[];playing:{id:Quality;width:number;height:number;mp:number}|null;selected:Quality;scan:{state:string;reason:string};
 hardware:{width:number;height:number}[];max:Profile117|null};
export type Resolution117={cameras:Record<string,Channel117>;total:number;done:number;queued:number;active:number};
export type CameraNames={normal:boolean;fullscreen:boolean;size:number;opacity:number};
export const defaultNames:CameraNames={normal:true,fullscreen:true,size:14,opacity:55};
export const profileTip=(p:Profile117)=>[p.label,p.role==='main'?'Main Stream':p.role==='sub'?'Sub Stream':p.role==='third'?'Luồng thứ ba':'ONVIF',
  p.fps?p.fps+' fps':'FPS chưa có',p.codec?.toUpperCase()||'Codec chưa có',p.bitrate?Math.round(p.bitrate/1000)+' kbps':'Bitrate chưa có'].join(' · ');

export function shortQuality(p:{id:Quality;width:number;height:number}){
 const pixels=p.width*p.height;
 if(pixels<800000)return 'SD';
 if(pixels<=950000)return 'HD';
 const mp=Math.round(pixels/1000000);
 return mp>=1&&mp<=5?mp+'M':'HD';
}

export function QualitySelector({profiles,value,onChange,label='Độ phân giải camera đã chọn',disabled=false,compact=false,playing}:{
 profiles:Profile117[];value:Quality;onChange:(value:Quality)=>void;label?:string;disabled?:boolean;compact?:boolean;playing?:Channel117['playing'];
}){
 const verified=profiles.some(item=>item.id===value);
 if(compact){
  const active=playing||profiles.find(p=>p.id===value);
  const current=active?shortQuality(active):'—';
  const options=new Map<string,Profile117>();
  for(const p of profiles){
   const name=shortQuality(p);
   if(!options.has(name)||p.id===value)options.set(name,p);
  }
  const tip=active?active.width+' × '+active.height+(value==='auto'?' · Tự động':''):'Chưa nhận khung hình';
  return <select className="quality-short" aria-label={label} disabled={disabled} value={value} title={tip}
   onChange={e=>onChange(e.target.value as Quality)}>
   {(value==='auto'||!verified)&&<option value={value} disabled>{current}</option>}
   {[...options].filter(([name])=>value!=='auto'||name!==current).map(([name,p])=><option key={p.id} value={p.id} title={profileTip(p)}>{name}</option>)}
  </select>;
 }
 return <select aria-label={label} disabled={disabled} value={value} title={profiles.find(p=>p.id===value)?profileTip(profiles.find(p=>p.id===value)!):'Chọn luồng xem đã xác minh'}
  onChange={e=>onChange(e.target.value as Quality)}>
  <option value="auto">Độ phân giải · Tự động</option>
  {!verified&&value!=='auto'&&<option value={value} disabled>Lựa chọn đã lưu · Chờ xác minh</option>}
  {profiles.map(p=><option key={p.id} value={p.id} title={profileTip(p)}>{p.label}</option>)}
 </select>;
}
export function ResolutionPanel({cameras,state,notify,refresh}:{cameras:Camera[];state:Resolution117;notify:Notify;refresh:()=>void}){
 const [checked,setChecked]=useState<string[]>([]),[quality,setQuality]=useState('auto'),[busy,setBusy]=useState(false);
 const selected=checked.filter(id=>cameras.some(c=>c.id===id));
 const action=(task:()=>Promise<unknown>)=>{setBusy(true);void task().catch(error=>notify(error.message)).finally(()=>setBusy(false));};
 const scan=(ids:string[])=>action(async()=>{await call('resolutionScan117',ids);notify('Đã xếp lịch xác minh luồng.');refresh();});
 const choose=()=>action(async()=>{
  const report=await call<{changed:string[];skipped:string[]}>('resolutionBulk117',selected,quality);
  refresh();notify('Đã lưu cho '+report.changed.length+' camera'+(report.skipped.length?' · '+report.skipped.length+' camera chưa có luồng này.':'.'));
 });
 const options=selected.flatMap(id=>state.cameras[id]?.profiles||[]);
 const sizes=new Set(options.map(p=>p.width+'x'+p.height));
 const offered=new Set(options.map(p=>p.id));
 const allowed=quality==='auto'||offered.has(quality as Quality)||quality.startsWith('pixels:')&&sizes.has(quality.slice(7));
 return <details className="panel section settings-disclosure" open>
   <summary>Độ phân giải camera</summary>
   <div className="prefs-body">
    <div className="actions batch115">
     <button disabled={!cameras.length||busy} onClick={()=>scan(cameras.map(c=>c.id))}><ScanLine size={16}/> Nhận diện lại tất cả</button>
     <button disabled={!selected.length||busy} onClick={()=>scan(selected)}>Nhận diện lại camera đã chọn</button>
     <button onClick={()=>setChecked(cameras.map(c=>c.id))}>Chọn tất cả</button><button onClick={()=>setChecked([])}>Bỏ chọn tất cả</button>
     <select aria-label="Chất lượng hàng loạt" value={quality} onChange={e=>setQuality(e.target.value)}>
      <option value="auto">Tự động</option>{offered.has('hd')&&<option value="hd">HD / Main Stream đã xác minh</option>}
      {offered.has('sd')&&<option value="sd">SD / Sub Stream đã xác minh</option>}
      {offered.has('third')&&<option value="third">Luồng 3 đã xác minh</option>}
      {[...sizes].map(size=><option key={size} value={'pixels:'+size}>{size.replace('x',' × ')}</option>)}
     </select><button disabled={!selected.length||busy||!allowed} onClick={choose}>Áp dụng cho camera đã chọn</button>
    </div>
    <div role="status">{state.active||state.queued?'Đang nhận diện độ phân giải: '+state.done+'/'+state.total+' camera':state.total?'Đã xử lý '+state.done+'/'+state.total+' camera':'Tự nhận diện khi mở ứng dụng hoặc thêm camera.'}</div>
    <div className="table-scroll"><table>
     <thead><tr><th>Camera</th><th>Đã xác minh</th><th>Đang phát</th><th>Chất lượng chọn</th><th>Trạng thái</th></tr></thead>
     <tbody>{cameras.map(c=>{
      const details=state.cameras[c.id];
      const profiles=details?.profiles||[];
      const mode=details?.selected||c.quality||'auto';
      return <tr key={c.id}><td><label><input type="checkbox" checked={selected.includes(c.id)} onChange={e=>setChecked(old=>e.target.checked?[...old,c.id]:old.filter(id=>id!==c.id))}/> {c.name}</label></td>
       <td>{profiles.length?profiles.map(p=><small key={p.id} title={profileTip(p)}>{p.label}</small>):'Chưa có khung hình xác minh'}
        {!!details?.hardware.length&&<details><summary>Kích thước encoder công bố</summary>{details.hardware.map(x=><small key={x.width+'x'+x.height}>{x.width} × {x.height}</small>)}</details>}</td>
       <td>{details?.playing?(details.playing.width+' × '+details.playing.height):'—'}</td>
       <td><QualitySelector label={'Chất lượng '+c.name} value={mode} profiles={profiles} onChange={q=>action(async()=>{await call('resolutionBulk117',[c.id],q);refresh();})}/></td>
       <td><small>{details?.scan.state||'Chờ nhận diện'}</small><small>{details?.scan.reason}</small></td>
      </tr>;
     })}</tbody>
    </table></div>
   </div>
  </details>;
}
