import { randomUUID } from 'node:crypto';
import { Camera,CameraInput,candidatePaths,streamURL } from './model';
import { authError,checkTcp,Detail,Media } from './media';
import { Device,onvif,onvifIdentity,onvifURL } from './onvif';
import { Store } from './store';

const missing=(reason:string,code='unavailable'):Detail=>({ok:false,reason,code});
export type ScanRequest={name:string;numbers:number[];useOnvif:boolean;mainTemplate?:string;subTemplate?:string};
type Entry={number:number;name:string;sourceId:string;method:'rtsp'|'onvif';hd:Detail;sd:Detail;mainPath:string;subPath:string;existing:boolean;hidden:boolean;removed:boolean};
type Route={row:Entry;hdUrl?:string;sdUrl?:string;camera:Camera};
type Job={id:string;base:CameraInput;request:ScanRequest;supplied:boolean;expires:number;done:boolean;cancel:boolean;rows:Route[];total:number;error:string;onvif:string;tcp:string;model:string;firmware:string};
const endpoint=(url:string)=>{
 const parsed=new URL(url);
 parsed.username='';parsed.password='';return parsed.href;
};
function template(input:string|undefined,number:number) {
 if(!input)return '';
 if(!input.startsWith('/')||input.startsWith('//')||!input.includes('{channel}')||/[\\#\s\u0000-\u001f]/.test(input)||/[?&](?:password|token|username|secret|auth)=/i.test(input))
  throw Error('Mẫu kênh cần đường dẫn chứa {channel}. Nhập mật khẩu ở trường xác thực.');
 return input.replaceAll('{channel}',String(number));
}
export class NvrScanner {
 private jobs=new Map<string,Job>();
 constructor(private media:Media,private store:Store) {}
 begin(base:CameraInput,request:ScanRequest,supplied:boolean) {
  for(const [id,job] of this.jobs)if(job.expires<Date.now()||job.cancel)this.jobs.delete(id);
  if([...this.jobs.values()].some(job=>!job.done))throw Error('Đang quét một đầu ghi. Hủy lượt quét đó trước khi bắt đầu lại.');
  if(!base.password)throw Error('Chưa có mật khẩu đầu ghi.');
  const name=String(request.name||'').trim().slice(0,96);
  if(!name)throw Error('Nhập tên đầu ghi.');
  const numbers=[...new Set(Array.isArray(request.numbers)?request.numbers:[])].filter(n=>Number.isInteger(n)&&n>=1&&n<=256).slice(0,64);
  template(request.mainTemplate,1);template(request.subTemplate,1);
  if(!request.useOnvif&&!numbers.length)throw Error('Nhập danh sách kênh cần kiểm tra.');
  const job:Job={id:randomUUID(),base:{...base,source:'nvr'},request:{...request,name,numbers},supplied,expires:Date.now()+12*60000,
   done:false,cancel:false,rows:[],total:0,error:'',onvif:'Đang kiểm tra',tcp:'Đang kiểm tra',model:'',firmware:''};
  this.jobs.set(job.id,job);
  void this.scan(job).catch(error=>{job.error=error instanceof Error?error.message:'Không hoàn tất được lượt quét.';}).finally(()=>{
   job.done=true;job.expires=Date.now()+4*60000;
  });
  return job.id;
 }
 private find(id:string) {
  const job=this.jobs.get(id);
  if(!job||job.cancel||job.expires<Date.now())throw Error('Lượt quét đã hết hạn. Kiểm tra đầu ghi lại.');
  return job;
 }
 status(id:string) {
  const j=this.find(id);
  return {id,done:j.done,total:j.total,rows:j.rows.map(r=>r.row).sort((a,b)=>a.number-b.number),error:j.error,onvif:j.onvif,tcp:j.tcp,model:j.model,firmware:j.firmware};
 }
 cancel(id:string){const job=this.jobs.get(id);if(job){job.cancel=true;this.jobs.delete(id);}}
 private async scan(j:Job) {
  const [rtsp,soap]=await Promise.all([checkTcp(j.base.ip,j.base.rtspPort),checkTcp(j.base.ip,j.base.onvifPort)]);
  j.tcp=rtsp==='open'?'Cổng RTSP phản hồi':rtsp==='closed'?'Cổng RTSP từ chối':'Cổng RTSP hết thời gian';
  let dev:Device|undefined;
  if(j.request.useOnvif&&soap==='open'){
   try{
    dev=await onvif(j.base,false);
    j.onvif='Đọc được ONVIF Media';
    try{const info=await onvifIdentity(j.base);j.model=info.model;j.firmware=info.firmware;}catch{}
   }catch(error){
    j.onvif=/xác thực/i.test(String(error))?'ONVIF từ chối xác thực':'Chưa đọc được ONVIF Media';
   }
  }else j.onvif=j.request.useOnvif?'Cổng ONVIF không phản hồi':'Dùng danh sách kênh thủ công';
  const sources=dev?.sources.filter(s=>s.profiles>0).slice(0,64)||[];
  const channels=j.request.numbers.length?j.request.numbers:sources.map((_,i)=>i+1);
  if(!channels.length)throw Error('Đầu ghi chưa công bố danh sách nguồn. Nhập số kênh hoặc danh sách kênh thủ công.');
  j.total=channels.length;
  const occupied=new Set<string>();
  const registered=this.store.nvr(j.base.deviceId||'')||this.store.nvrs().find(n=>n.ip===j.base.ip&&n.rtspPort===j.base.rtspPort&&n.username===j.base.username);
  for(const number of channels){
   if(j.cancel)break;
   const discovered=sources[number-1], original=this.store.cameras().find(c=>c.deviceId===registered?.id&&(c.channel===number||!!discovered&&c.sourceId===discovered.id));
   const common:CameraInput={...j.base,id:'',source:'nvr',channel:number,name:discovered?.name||'Kênh '+number,
    model:j.base.model||j.model,mainPath:'',subPath:'',sourceId:'',mode:'off',ptz:undefined};
   const manual=!!j.request.mainTemplate;
   let hd=missing('Kênh chưa phát được HD'),sd=missing('Kênh chưa phát được SD');
   let mainURL:string|undefined,subURL:string|undefined,mainPath='',subPath='';
   let scheme:'rtsp'|'onvif'='rtsp',audioRoute:CameraInput=common;
   if(dev&&discovered&&!manual){
    const channel={...common,sourceId:discovered.id,protocol:'onvif' as const};
    try{
     const uri=await onvifURL(channel,dev,'hd');
     hd=await this.media.probeURL(uri);
     if(hd.ok){mainURL=uri;scheme='onvif';audioRoute=channel;}
     if(hd.ok&&discovered.profiles>1){
      const sub=await onvifURL(channel,dev,'sd',false);
      if(endpoint(sub)!==endpoint(uri)){
       sd=await this.media.probeURL(sub);if(sd.ok)subURL=sub;
      }
     }
    }catch{/* A firmware can publish metadata but not a playable URI. */}
   }
   if(!hd.ok&&hd.code!=='auth'&&rtsp==='open'){
    const candidateMain=template(j.request.mainTemplate,number);
    const candidateSub=template(j.request.subTemplate,number);
    for(const path of candidateMain?[candidateMain]:candidatePaths(common,'hd')){
     if(j.cancel)break;
     const uri=streamURL(common,'hd',path);
     hd=await this.media.probeURL(uri);
     if(hd.ok){mainURL=uri;mainPath=path;break;}
     if(hd.code==='auth')break;
    }
    if(hd.code!=='auth'){
     const sdCandidates=candidateSub?[candidateSub]:candidateMain?[]:candidatePaths(common,'sd');
     for(const path of sdCandidates){
      if(j.cancel)break;
      const uri=streamURL(common,'sd',path);
      if(mainURL&&endpoint(uri)===endpoint(mainURL))continue;
      sd=await this.media.probeURL(uri);
      if(sd.ok){subURL=uri;subPath=path;break;}
      if(sd.code==='auth')break;
     }
    }
   }
   if(!mainURL&&subURL&&scheme==='rtsp'){mainURL=subURL;mainPath=subPath;hd=sd;subURL=undefined;subPath='';sd=missing('Thiết bị chỉ phát được một luồng');}
   const key=mainURL?endpoint(mainURL):'';
   if(key&&occupied.has(key)){
    hd=missing('URI video trùng với kênh đã xác minh. Không thể thêm.','duplicate');
    sd=missing('Kênh trùng nguồn');mainURL=subURL=undefined;
   }
   if(mainURL)occupied.add(key);
   const camera:Camera={...audioRoute,protocol:scheme,name:original?.name||common.name,mainPath,subPath,
    ptz:scheme==='onvif'&&discovered?.ptz===true,sdUnavailable:!subURL};
   delete (camera as Partial<CameraInput>).password;
   const row:Entry={number,name:camera.name,sourceId:camera.sourceId||'',method:scheme,hd,sd,mainPath,subPath,
     existing:!!original,hidden:!!original?.hidden,removed:!!registered&&this.store.deletedNvrChannel(registered.id,number)};
   j.rows.push({row,camera,hdUrl:mainURL,sdUrl:subURL});
   if(hd.code==='auth'||sd.code==='auth'){j.error=authError;break;}
  }
 }
 preview(id:string,n:number){
  const route=this.find(id).rows.find(entry=>entry.row.number===n);
  if(!route?.hdUrl)throw Error('Kênh chưa có frame xác minh.');
  return this.media.previewRoute(route.hdUrl);
 }
 commit(id:string,numbers:number[],restore:boolean){
  const j=this.find(id);
  if(!j.done)throw Error('Chờ đầu ghi hoàn tất lượt quét.');
  const wanted=new Set(Array.isArray(numbers)?numbers.slice(0,64):[]);
  const rows=j.rows.filter(({row})=>row.hd.ok&&wanted.has(row.number)&&(!row.removed||restore)&&!row.existing).map(r=>r.camera);
  const existing=this.store.nvr(j.base.deviceId||'');
  if(!rows.length&&!existing)throw Error('Chọn ít nhất một kênh mới có khung hình đã kiểm tra.');
  if(j.error===authError&&!j.rows.some(row=>row.row.hd.ok))throw Error(authError);
  const output=this.store.installNvr({...j.base,model:j.base.model||j.model,password:j.supplied?j.base.password:''},j.request.name,rows,restore);
  this.cancel(id);
  return output;
 }
}
