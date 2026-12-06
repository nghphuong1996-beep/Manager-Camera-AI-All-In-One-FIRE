import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {readFire,writeFire} from './settings112';
export type Site={id:string;name:string};
export type LocationCatalog={sites:Site[];assigned:Record<string,string>};
export const locations=(db:DatabaseSync)=>readFire<LocationCatalog>(db,'locations120',{sites:[],assigned:{}});
export function locationFor(db:DatabaseSync,id:string){
 const data=locations(db);return data.sites.find(item=>item.id===data.assigned[id]);
}
export function editLocations(db:DatabaseSync,action:string,value:string,siteId:string,exists:(id:string)=>boolean){
 const data=locations(db);
 switch(action){
  case 'new':{
   const name=String(value||'').trim();
   if(!name||name.length>64||data.sites.length>=100)throw Error('Nhập tên địa điểm từ 1 đến 64 ký tự.');
   if(data.sites.some(item=>item.name.toLocaleLowerCase('vi')===name.toLocaleLowerCase('vi')))throw Error('Tên địa điểm đã tồn tại.');
   data.sites.push({id:randomUUID(),name});break;
  }
  case 'assign':
   if(!exists(value)||siteId&&!data.sites.some(item=>item.id===siteId))throw Error('Camera hoặc địa điểm không tồn tại.');
   if(siteId)data.assigned[value]=siteId;else delete data.assigned[value];break;
  case 'remove':
   data.sites=data.sites.filter(item=>item.id!==siteId);
   data.assigned=Object.fromEntries(Object.entries(data.assigned).filter(([,id])=>id!==siteId));break;
  default:throw Error('Thao tác địa điểm không hợp lệ.');
 }
 writeFire(db,'locations120',data);return data;
}
export type RemoteOrigin={method:'tailscale'|'wireguard'|'router';site?:string};
export function remoteOrigin(db:DatabaseSync,value:unknown):RemoteOrigin|undefined{
 if(value===undefined)return;
 const origin=value as RemoteOrigin|null;
 if(!origin||!['tailscale','wireguard','router'].includes(origin.method))throw Error('Loại VPN không hợp lệ.');
 if(origin.site&&!locations(db).sites.some(site=>site.id===origin.site))throw Error('Địa điểm VPN không còn tồn tại.');
 return {method:origin.method,site:origin.site||undefined};
}
export function saveRemoteOrigin(db:DatabaseSync,ids:string[],origin:RemoteOrigin){
 const catalog=locations(db);
 for(const id of ids){
  writeFire(db,'remote122:'+id,{method:origin.method});
  if(origin.site)catalog.assigned[id]=origin.site;
 }
 if(origin.site)writeFire(db,'locations120',catalog);
 return catalog;
}
export const aiProfiles=['balanced','accurate','efficient','custom'] as const;
type AiProfile=typeof aiProfiles[number];
export const smartProfile=(db:DatabaseSync,id:string)=>readFire(db,'aiProfiles120',{} as Record<string,AiProfile>)[id]||'balanced';
export function setSmartProfile(db:DatabaseSync,ids:string[],profile:AiProfile){
 if(!aiProfiles.includes(profile))throw Error('Hồ sơ AI không hợp lệ.');
 const result=readFire(db,'aiProfiles120',{} as Record<string,AiProfile>);
 for(const id of ids){if(profile==='balanced')delete result[id];else result[id]=profile;}
 writeFire(db,'aiProfiles120',result);
}
