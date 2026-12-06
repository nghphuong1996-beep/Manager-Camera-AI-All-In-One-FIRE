import {useState} from 'react';
import {FolderPlus} from 'lucide-react';
import {call} from './types';
import type {Notify} from './live';

export type Locations={sites:{id:string;name:string}[];assigned:Record<string,string>};
export function LocationsPanel({catalog,subjects,update,notify}:{catalog:Locations;subjects:{id:string;name:string}[];update:(data:Locations)=>void;notify:Notify}){
 const [name,setName]=useState(''),[query,setQuery]=useState('');
 const run=(action:string,value:string,site='')=>void call<Locations>('location120',action,value,site).then(update).catch(error=>notify(error.message));
 return <section className="panel section"><div className="section-head"><h2>Địa điểm</h2>
  <form className="actions" onSubmit={event=>{event.preventDefault();if(name.trim()){run('new',name);setName('');}}}>
   <input aria-label="Tên địa điểm mới" maxLength={64} value={name} onChange={e=>setName(e.target.value)} placeholder="Tên địa điểm"/>
   <button disabled={!name.trim()}><FolderPlus size={16}/> Tạo địa điểm</button>
  </form></div>
  {!!catalog.sites.length&&<div className="prefs-body">
   <div className="actions">{catalog.sites.map(site=><button key={site.id} onDragOver={e=>{if(e.dataTransfer.types.includes("application/x-fire-location"))e.preventDefault();}} onDrop={e=>{e.preventDefault();run("assign",e.dataTransfer.getData("application/x-fire-location"),site.id);}} onClick={()=>{
    if(window.confirm('Bỏ nhóm '+site.name+' và bỏ gán địa điểm của các camera trong nhóm?'))run('remove','',site.id);
   }} title={'Bỏ địa điểm '+site.name}>{site.name} · Bỏ nhóm</button>)}</div>
   <input value={query} aria-label="Tìm camera để gán địa điểm" onChange={e=>setQuery(e.target.value)} placeholder="Tìm camera"/>
   <div className="location-assignment">{subjects.filter(item=>item.name.toLocaleLowerCase('vi').includes(query.trim().toLocaleLowerCase('vi'))).map(camera=>
    <label className="toggle-row" key={camera.id}><span draggable title="Kéo tên camera vào địa điểm" onDragStart={e=>e.dataTransfer.setData("application/x-fire-location",camera.id)}>{camera.name}</span><select value={catalog.assigned[camera.id]||''} onChange={e=>run('assign',camera.id,e.target.value)}>
     <option value="">Chưa gán địa điểm</option>{catalog.sites.map(site=><option value={site.id} key={site.id}>{site.name}</option>)}
    </select></label>)}</div>
  </div>}
 </section>;
}
