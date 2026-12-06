
import { randomUUID } from 'node:crypto';
import { CameraInput, effectiveBrand, scheduled, validCrop } from './model';
import { Media } from './media';
import { Device, escape, onvif, onvifIdentity, onvifProfileURL, ptz, resetOnvif, soap, sourceProfiles, token } from './onvif';
import { Store } from './store';

type Range=[number,number];
type Space={uri:string;x:Range;y?:Range};
type Position={x?:number;y?:number;z?:number};
type Limits={pan?:Space;zoom?:Space;relPan?:Space;relZoom?:Space;absPan?:Space;absZoom?:Space;lease:number;preset:boolean;home:boolean;native:boolean};
type Driver={camera:CameraInput;device:Device;profile:string;configuration:string;limits:Limits};
type Scene={id:string;name:string;token?:string;position?:Position;thumbnail?:string;owned?:boolean;missing?:boolean;zones?:unknown[]};
type Mapping={owner:string;profile:string;source:string;node:string;confirmed:boolean};
type Candidate={profile:string;source:string;node:string;name:string};
type Preferences={physical?:import('./ptz114').PhysicalPtz;mapping?:Mapping;speed:number;home:string;returnAfter:number;patrol:{id:string;seconds:number}[];loop:boolean;start:string;end:string;
 mode:'hold'|'toggle';mic:string;speaker:string;gain:number;volume:number;resume:boolean;listening:boolean;protocol:'auto'|'onvif'|'linked'|'off'};
type Hold={id:string;driver:Driver;x:number;y:number;z:number;speed:number;last:number;next:number;busy:boolean;stopped:boolean};
type Tour={id:string;index:number;next:number;paused:boolean;busy:boolean};
const preferences:Preferences={speed:.5,home:'',returnAfter:0,patrol:[],loop:true,start:'00:00',end:'00:00',mode:'hold',mic:'',speaker:'',gain:1,volume:1,resume:false,listening:false,protocol:'auto'};
const unsupported={candidates:[] as Candidate[],mappingRequired:false,diagnostic:'' as string,pan:false,tilt:false,zoom:false,digital:true,continuous:false,relative:false,absolute:false,preset:false,home:false,nativePatrol:false,
 audioIn:false,audioOut:false,twoWay:false,codecs:[] as string[],profile:'',configuration:'',fingerprint:'',checked:0};
const bounds=(v:unknown,min:number,max:number,fallback:number)=>typeof v==='number'&&Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback;
const array=<T>(data:T|T[]|undefined):T[]=>data===undefined?[]:Array.isArray(data)?data:[data];
const range=(v:any):Range|undefined=>Number.isFinite(Number(v?.Min))&&Number.isFinite(Number(v?.Max))&&Number(v.Min)<Number(v.Max)?[Number(v.Min),Number(v.Max)]:undefined;
const space=(list:any):Space|undefined=>{
 const item=array<any>(list).find(x=>range(x?.XRange));
 return item?{uri:String(item.URI||''),x:range(item.XRange)!,y:range(item.YRange)}:undefined;
};
const duration=(value:unknown)=>Number(/^PT(\d+(?:\.\d+)?)S$/.exec(String(value||''))?.[1]||0);
const flag=(v:unknown)=>v===true||/^(true|1)$/i.test(String(v));
const clock=(s:unknown)=>typeof s==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)?s:'00:00';
const tag=(name:string,value:string|number)=>'<m:'+name+'>'+escape(String(value))+'</m:'+name+'>';
const coord=(v:number,r:Range)=>v>=0?v*Math.max(0,r[1]):v*Math.abs(Math.min(0,r[0]));
const fingerprint=(c:Pick<CameraInput,'deviceId'|'revision'|'channel'|'sourceId'|'mainPath'|'protocol'|'ip'|'onvifPort'|'onvifPath'>)=>
 JSON.stringify([c.deviceId,c.revision,c.channel,c.sourceId,c.mainPath,c.protocol,c.ip,c.onvifPort,c.onvifPath]);
function vector(name:string,x:number,y:number|undefined,uri:string) {
 return '<t:'+name+' x="'+x+'"'+(y===undefined?'':' y="'+y+'"')+(uri?' space="'+escape(uri)+'"':'')+'/>';
}
function position(v:any):Position|undefined {
 const x=Number(v?.PanTilt?.['@_x']),y=Number(v?.PanTilt?.['@_y']),z=Number(v?.Zoom?.['@_x']);
 const p:Position={};
 if(Number.isFinite(x)&&Number.isFinite(y)){p.x=x;p.y=y;}
 if(Number.isFinite(z))p.z=z;
 return p.x!==undefined||p.z!==undefined?p:undefined;
}
function ezvizRoute(path:string){
 const [pathname,query]=path.split('?',2);
 const options=new URLSearchParams(query);
 for(const [key,value] of options)
  if(key.toLowerCase()!=='transportmode'||!['unicast','multicast'].includes(value.toLowerCase()))return;
 const simple=/^\/ch([1-9]\d*)\/(main|sub)\/?$/i.exec(pathname);
 if(simple)return {channel:Number(simple[1]),sub:simple[2].toLowerCase()==='sub'};
 const streaming=/^\/streaming\/channels\/([1-9]\d*)(01|02)\/?$/i.exec(pathname);
 if(streaming)return {channel:Number(streaming[1]),sub:streaming[2]==='02'};
}
export async function profile(camera:CameraInput,device:Device,uriFor=onvifProfileURL) {
 if(!device.ptz||camera.lensCrop||camera.source==='nvr'&&!camera.sourceId)return;
 const sources=device.sources.filter(s=>s.profiles);
 if(!camera.sourceId&&camera.protocol!=='onvif'&&effectiveBrand(camera)==='ezviz'&&
     (sources.length>1||camera.channel>1||camera.ip==='192.168.1.22')){
  const path=camera.mainPath||'/ch'+camera.channel+'/main';
  const desired=ezvizRoute(path);
  const candidates=device.profiles.filter(p=>p.sourceId);
  if(!candidates.length||candidates.length>16)return;
  const exact=new Set<string>(),related=new Set<string>();
  for(const candidate of candidates){
   try{
    const uri=new URL(await uriFor(camera,device,candidate));
    if((uri.port||'554')!==String(camera.rtspPort||554))continue;
    const found=uri.pathname+uri.search,parsed=ezvizRoute(found);
    if(found===path)exact.add(candidate.sourceId);
    if(desired&&parsed&&parsed.channel===desired.channel)related.add(candidate.sourceId);
   }catch(error){if((error as Error).message.includes('xác thực'))throw error;}
  }
  if(exact.size>1||related.size>1||exact.size&&related.size&&[...exact][0]!==[...related][0])return;
  const linked=[...exact][0]||[...related][0];
  return linked?candidates.find(p=>p.sourceId===linked&&p.ptzToken):undefined;
 }
 return sourceProfiles(camera,device).find(p=>p.ptzToken);
}
export class Control {
 private inspections=new Map<string,Promise<ReturnType<Control['read']>>>();
 private drivers=new Map<string,Driver>();
 private active?:Hold;
 private holds=new Map<string,number>();
 private tours=new Map<string,Tour>();
 private homeAt=new Map<string,number>();
 private resumeAt=new Map<string,number>();
 private busy=new Set<string>();
 private manualScene=new Set<string>();
 private cancelledScene=new Set<string>();
 private status=new Map<string,string>();
 private timer:ReturnType<typeof setInterval>;
 private talking='';
 private micTestUntil=0;
 constructor(private store:Store,private media:Media,private settle:(id:string,until:number,scene?:Scene)=>void){
  this.timer=setInterval(()=>this.tick(),150);
 }
 private db(){return this.store.db;}
 private row(id:string){return this.db().prepare('SELECT caps,preferences FROM channel_controls WHERE channel_id=?').get(id);}
 private selected(id:string){
  if(!this.store.camera(id))throw Error('Camera không tồn tại.');
  return this.store.device(this.store.linked(id)||id);
 }
 private owner(id:string,target:string){
  const a=this.store.camera(id),b=this.store.camera(target);
  if(!a||!b||a.lensCrop||b.lensCrop)return undefined;
  if(id===target||this.store.linked(id)===target)return b;
  if(a.ip===b.ip&&a.onvifPort===b.onvifPort&&a.onvifPath===b.onvifPath&&a.source===b.source&&a.username===b.username)return b;
 }
 private route(id:string){
  const config=this.prefs(id),protocol=config.protocol,linked=this.store.linked(id);
  if(config.physical==='fixed'||this.store.camera(id)?.lensCrop)throw Error('PTZ vật lý đã tắt cho camera cố định hoặc kênh cắt hình.');
  if(protocol==='off')throw Error('PTZ vật lý đã tắt cho kênh này.');
  if(protocol==='linked'&&!linked)throw Error('Chọn kênh điều khiển đã liên kết trong Quản lý camera.');
  const mapping=this.prefs(id).mapping;
  if(mapping&&protocol!=='linked'){
   if(!this.owner(id,mapping.owner))throw Error('Ánh xạ PTZ cần kênh cùng thiết bị hoặc kênh đã liên kết.');
   return mapping.owner;
  }
  return protocol==='onvif'?id:linked||id;
 }
 prefs(id:string):Preferences{
  const data=this.row(id)?.preferences;
  return {...preferences,...(data?JSON.parse(String(data)):{})};
 }
 savePrefs(id:string,input:Partial<Preferences>){
  if(!this.store.camera(id))throw Error('Camera không tồn tại.');
  const v={...this.prefs(id),...input}, ids=new Set(this.scenes(id).map(s=>s.id));
  const next:Preferences={physical:v.physical&&['auto','fixed','pending','verified'].includes(v.physical)?v.physical:'auto',speed:bounds(v.speed,.1,1,.5),home:ids.has(v.home)?v.home:'',
   returnAfter:[0,30,60,180,300,600,900].includes(v.returnAfter)?v.returnAfter:0,
   patrol:Array.isArray(v.patrol)?v.patrol.slice(0,32).filter(s=>ids.has(s.id)).map(s=>({id:s.id,seconds:bounds(s.seconds,3,600,15)})):[],
   loop:v.loop!==false,start:clock(v.start),end:clock(v.end),mode:v.mode==='toggle'?'toggle':'hold',mic:String(v.mic||'').slice(0,256),
   speaker:String(v.speaker||'').slice(0,256),gain:bounds(v.gain,0,2,1),volume:bounds(v.volume,0,1,1),resume:v.resume===true,listening:v.listening===true,protocol:['auto','onvif','linked','off'].includes(v.protocol)?v.protocol:'auto'};
  if(v.mapping&&this.owner(id,v.mapping.owner)){
   const sanitize=(token:unknown)=>typeof token==='string'&&token.length<=180&&!/[\u0000-\u001f]/.test(token)?token:'';
   const profile=sanitize(v.mapping.profile);
   if(profile)next.mapping={owner:v.mapping.owner,profile,source:sanitize(v.mapping.source),node:sanitize(v.mapping.node),confirmed:v.mapping.confirmed===true};
  }
  const before=this.prefs(id);
  if(next.protocol!==before.protocol||next.physical!==before.physical||JSON.stringify(next.mapping)!==JSON.stringify(before.mapping)){
   void this.end(id,false);this.drivers.delete(id);
  }
  this.db().prepare('INSERT INTO channel_controls(channel_id,preferences) VALUES(?,?) ON CONFLICT(channel_id) DO UPDATE SET preferences=excluded.preferences').run(id,JSON.stringify(next));
  if(!next.returnAfter)this.homeAt.delete(id);
  return this.read(id);
 }
 read(id:string){
  const record=this.row(id);
  let c=this.store.camera(id),routeError='';
  try{c=this.store.camera(this.route(id));}catch(error){routeError=(error as Error).message;}
  const cap=record?JSON.parse(String(record.caps)) as typeof unsupported:unsupported;
  const prefs=this.prefs(id),mapping=prefs.protocol==='linked'?undefined:prefs.mapping;
  const identity=c?this.controlFingerprint(c,mapping):'';
  const active=c&&cap.fingerprint===identity?{...unsupported,...cap}:unsupported;
  const tour=this.tours.get(id);
  const capabilities=routeError?{...unsupported,checked:cap.checked,diagnostic:routeError,audioIn:cap.audioIn,audioOut:cap.audioOut,twoWay:cap.twoWay,codecs:cap.codecs}:active;
  return {capabilities,owners:this.store.cameras().filter(candidate=>this.owner(id,candidate.id)).map(candidate=>({id:candidate.id,name:candidate.name,channel:candidate.channel})),preferences:this.prefs(id),scenes:this.scenes(id),patrol:tour?(tour.paused?'paused':'running'):'stopped',state:this.status.get(id)||'',controlCamera:c?.name||''};
 }
 private controlFingerprint(camera:Parameters<typeof fingerprint>[0],mapping?:Mapping){
  return mapping?JSON.stringify([fingerprint(camera),mapping]):fingerprint(camera);
 }
 private async inspectDriver(camera:CameraInput,mapping?:Mapping){
  const device=await onvif(camera,true);
  const candidates:Candidate[]=device.profiles.filter(p=>p.ptzToken&&p.sourceId).map(p=>({profile:p.token,source:p.sourceId,node:p.nodeToken,name:p.name}));
  const audited=mapping&&device.profiles.find(p=>p.ptzToken&&p.token===mapping.profile&&
   (!mapping.source||p.sourceId===mapping.source)&&(!mapping.node||p.nodeToken===mapping.node));
  const selected=mapping?mapping.confirmed?audited:undefined:await profile(camera,device);
  const audio=sourceProfiles(camera,device)[0];
  const clean=(value:string)=>value.replace(/[^\p{L}\p{N}.() _-]/gu,'').slice(0,90);
  const identity=await onvifIdentity(camera).catch(()=>undefined);
  const diagnostics=[
   'Phiên bản: '+clean(identity?.firmware||'')+' · Model: '+clean(identity?.model||camera.model||''),
   'GetServices: '+(device.discovery?.services?'có phản hồi':'không có')+' · GetCapabilities: '+(device.discovery?.capabilities?'có phản hồi':'không có'),
   'Media 2: '+(device.media2?'có endpoint':'không công bố')+' · Nguồn: '+device.sources.length+' · Profile: '+device.profiles.length,
   'Kênh điều khiển: '+camera.channel+' · Cổng ONVIF: '+camera.onvifPort+' · PTZ Service: '+(device.ptz?'có endpoint':'không công bố'),
   'Profile: '+clean(selected?.token||'')+' · Cấu hình: '+clean(selected?.ptzToken||'')+' · Node: '+clean(selected?.nodeToken||''),
  ];
  const metadata={input:!!audio?.audioIn,output:!!audio?.audioOut,candidates,mappingRequired:!selected&&candidates.length>0,diagnostic:diagnostics.join('\n')};
  if(!selected?.ptzToken||!device.ptz)return {...metadata,driver:undefined,diagnostic:[...diagnostics,
   !device.ptz?'Thiết bị chưa công bố dịch vụ PTZ ONVIF.':camera.lensCrop?'Kênh crop chỉ có zoom số.':mapping&&!mapping.confirmed?'Đã khám phá các profile. Chọn và xác nhận ánh xạ trước khi điều khiển.':'Chưa xác minh được profile PTZ đúng nguồn video.'].join('\n')};
  const read=(method:string,body='')=>soap(camera,device.ptz!,ptz,method,body,false,2700).catch((error:Error)=>{
   if(error.message.includes('xác thực'))throw error;
   return undefined;
  });
  // Probe the selected target before querying the other operations to stop early on authentication faults.
  const status=await read('GetStatus',token(selected.token));
  const options=await read('GetConfigurationOptions',tag('ConfigurationToken',selected.ptzToken));
  const [nodes,configurations,presets]=await Promise.all([
   read('GetNodes'),read('GetConfigurations'),read('GetPresets',token(selected.token)),
  ]);
  const config=array<any>(configurations?.PTZConfiguration).find(c=>c['@_token']===selected.ptzToken);
  const node=array<any>(nodes?.PTZNode).find(n=>n['@_token']===(selected.nodeToken||config?.NodeToken));
  const opts=options?.PTZConfigurationOptions, specs=opts?.Spaces||node?.SupportedPTZSpaces;
  const lease=Math.max(duration(opts?.PTZTimeout?.Min),Math.min(.95,duration(opts?.PTZTimeout?.Max)||1));
  const limits:Limits={pan:lease<=1.25?space(specs?.ContinuousPanTiltVelocitySpace):undefined,zoom:lease<=1.25?space(specs?.ContinuousZoomVelocitySpace):undefined,
   relPan:space(specs?.RelativePanTiltTranslationSpace),relZoom:space(specs?.RelativeZoomTranslationSpace),
   absPan:space(specs?.AbsolutePanTiltPositionSpace),absZoom:space(specs?.AbsoluteZoomPositionSpace),lease,
   preset:!!presets&&(!node||Number(node.MaximumNumberOfPresets)>0||array(presets.Preset).length>0),home:flag(node?.HomeSupported),
   native:Number(node?.Extension?.SupportedPresetTour?.MaximumNumberOfPresetTours)>0};
  diagnostics.push(mapping?'Dùng ánh xạ điều khiển đã xác nhận.' :'Đã đối chiếu profile với nguồn đang xem.',
   'GetStatus: '+(status?'có':'không')+' · GetNodes: '+(nodes?'có':'không')+' · Options: '+(options?'có':'không')+' · Presets: '+(presets?'có':'không'),
   limits.pan||limits.relPan||limits.absPan?'Có miền giá trị PTZ công bố. Cần xác nhận motor quay thực tế trên đúng mắt.':'Thiết bị chưa công bố miền giá trị pan/tilt sử dụng được.');
  return {...metadata,diagnostic:diagnostics.join('\n'),driver:{camera,device,profile:selected.token,configuration:selected.ptzToken,limits}};
 }
 inspect(id:string){
  const existing=this.inspections.get(id);if(existing)return existing;
  const next=this.probe(id).finally(()=>this.inspections.delete(id));this.inspections.set(id,next);return next;
 }
 private async probe(id:string){
  const audioCamera=this.selected(id), prefs=this.prefs(id),mapping=prefs.protocol==='linked'?undefined:prefs.mapping;
  if(!audioCamera.password)throw Error('Chưa có mật khẩu để kiểm tra khả năng.');
  let camera=audioCamera,diagnostic='';
  const control=async()=>{
   try{
    camera=this.store.device(this.route(id));resetOnvif(camera.id);
    return await this.inspectDriver(camera,mapping);
   }catch(error){
    const msg=(error as Error).message;
    diagnostic=msg.includes('xác thực')?'ONVIF từ chối xác thực. Kiểm tra tài khoản, Verification Code và đồng hồ thiết bị.':
     msg.includes('liên kết')||msg.includes('đã tắt')?msg:msg.includes('không phản hồi')?'ONVIF không phản hồi trên cổng đã cấu hình.':
     msg.includes('công bố')?msg:'Thiết bị chưa trả được cấu hình điều khiển qua ONVIF.';
   }
  };
  const [info,audio]=await Promise.all([control(),this.media.audioCapabilities(audioCamera).catch(()=>({input:false,output:false,codecs:[] as string[]}))]);
  this.drivers.delete(id);const d=info?.driver,l=d?.limits;
  if(d)this.drivers.set(id,d);
  const cap={...unsupported,diagnostic:info?.diagnostic||diagnostic,candidates:info?.candidates||[],mappingRequired:info?.mappingRequired===true,pan:!!(l?.pan||l?.relPan||l?.absPan),tilt:!!(l?.pan?.y||l?.relPan?.y||l?.absPan?.y),
   zoom:!!(l?.zoom||l?.relZoom||l?.absZoom),continuous:!!(l?.pan||l?.zoom),relative:!!(l?.relPan||l?.relZoom),absolute:!!(l?.absPan||l?.absZoom),
   preset:!!l?.preset,home:!!l?.home,nativePatrol:!!l?.native,audioIn:audio.input||!!info?.input,audioOut:audio.output||!!info?.output,
   twoWay:audio.codecs.length>0,codecs:audio.codecs,profile:d?.profile||'',configuration:d?.configuration||'',fingerprint:this.controlFingerprint(camera,mapping),checked:Date.now()};
  this.db().prepare('INSERT INTO channel_controls(channel_id,caps) VALUES(?,?) ON CONFLICT(channel_id) DO UPDATE SET caps=excluded.caps').run(id,JSON.stringify(cap));
  return this.read(id);
 }
 private async driver(id:string){
  const c=this.store.device(this.route(id)),old=this.drivers.get(id);
  if(old&&fingerprint(old.camera)===fingerprint(c))return old;
  const prefs=this.prefs(id);
  const result=await this.inspectDriver(c,prefs.protocol==='linked'?undefined:prefs.mapping);
  if(!result.driver)throw Error('Kênh chưa công bố profile PTZ tương ứng.');
  this.drivers.set(id,result.driver);return result.driver;
 }
 private rpc(d:Driver,op:string,args='',time=1700){return soap(d.camera,d.device.ptz!,ptz,op,token(d.profile)+args,false,time);}
 private moved(id:string,time:number,scene?:Scene){
  this.settle(id,Date.now()+time,scene);
  const alias=this.store.linked(id);
  if(alias)this.settle(alias,Date.now()+time,scene);
 }
 async hold(id:string,x:number,y:number,z:number,speed:number){
  if([x,y,z].some(v=>!Number.isFinite(v)||Math.abs(v)>1)||!(x||y||z))throw Error('Hướng PTZ không hợp lệ.');
  const cap=this.read(id).capabilities;
  if(!cap.checked||((x||y)&&!cap.pan)||z&&!cap.zoom)throw Error('Chưa xác nhận khả năng điều khiển của kênh này.');
  const generation=(this.holds.get(id)||0)+1;this.holds.set(id,generation);
  const d=await this.driver(id);
  if(this.holds.get(id)!==generation)return;
  if(this.active)await this.end(this.active.id,false,false);
  if(this.holds.get(id)!==generation)return;
  this.manual(id);
  this.status.set(id,'Điều khiển tay · kiểm tra lại vùng giám sát nếu đã đổi góc.');
  if((x||y)&&!d.limits.pan||z&&!d.limits.zoom){await this.step(id,d,x,y,z,speed);return;}
  const m:Hold={id,driver:d,x,y,z,speed:bounds(speed,.1,1,.5),last:Date.now(),next:0,busy:false,stopped:false};
  this.active=m;await this.send(m);
 }
 async testMove(id:string){
  const caps=this.read(id).capabilities;
  if(!caps.checked||!caps.pan||!caps.continuous)throw Error('Cần xác minh ánh xạ ONVIF và ContinuousMove trước khi thử.');
  const driver=await this.driver(id),pan=driver.limits.pan;
  if(!pan||driver.limits.lease>1.25)throw Error('Thiết bị chưa công bố giới hạn thời gian an toàn để thử.');
  if(this.active)throw Error('Thả joystick trước khi thử chuyển động.');
  const before=await this.rpc(driver,'GetStatus').catch(()=>undefined);
  const expected=position(before?.PTZStatus?.Position);
  let accepted=false,stopped=false;
  const born=Date.now();
  this.moved(id,2200);
  try{
   await this.rpc(driver,'ContinuousMove','<m:Velocity>'+vector('PanTilt',coord(.15,pan.x),coord(0,pan.y||[-1,1]),pan.uri)+'</m:Velocity>'+tag('Timeout','PT'+driver.limits.lease.toFixed(3)+'S'));
   accepted=true;
   await new Promise(resolve=>setTimeout(resolve,Math.max(0,250-(Date.now()-born))));
  }finally{
   stopped=await this.stopDriver(driver).then(()=>true,()=>false);
  }
  const after=await this.rpc(driver,'GetStatus').catch(()=>undefined),actual=position(after?.PTZStatus?.Position);
  const changed=expected?.x!==undefined&&actual?.x!==undefined&&Math.abs(expected.x-actual.x)>.001;
  return {accepted,stopped,positionChanged:changed,profile:driver.profile,controlChannel:driver.camera.channel};
 }
 touch(id:string){if(this.active?.id===id)this.active.last=Date.now();}
 private async send(m:Hold){
  if(m.busy||m.stopped)return;
  const {pan,zoom,lease}=m.driver.limits;
  let vec='';
  if(pan&&(m.x||m.y))vec+=vector('PanTilt',coord(m.x*m.speed,pan.x),coord(m.y*m.speed,pan.y||[-1,1]),pan.uri);
  if(zoom&&m.z)vec+=vector('Zoom',coord(m.z*m.speed,zoom.x),undefined,zoom.uri);
  m.busy=true;m.next=Date.now()+Math.max(175,Math.min(420,lease*420));
  this.moved(m.id,2100);
  try{await this.rpc(m.driver,'ContinuousMove','<m:Velocity>'+vec+'</m:Velocity>'+tag('Timeout','PT'+lease.toFixed(3)+'S'));}
  catch(error){await this.end(m.id);throw error;}
  finally{m.busy=false;if(m.stopped&&this.active?.id!==m.id)void this.stopDriver(m.driver).catch(()=>{});}
 }
 private stopDriver(d:Driver){return this.rpc(d,'Stop',tag('PanTilt','true')+tag('Zoom','true'));}
 async end(id?:string,returnHome=true,bump=true){
  if(id&&bump)this.holds.set(id,(this.holds.get(id)||0)+1);
  if(!id&&bump)for(const [key,v] of this.holds)this.holds.set(key,v+1);
  const m=this.active;
  if(!m||id&&m.id!==id)return;
  this.active=undefined;m.stopped=true;this.moved(m.id,1400);
  if(returnHome)this.scheduleHome(m.id);
  await this.stopDriver(m.driver).catch(()=>{});
 }
 private async step(id:string,d:Driver,x:number,y:number,z:number,speed:number){
  const {relPan,relZoom,absPan,absZoom}=d.limits,k=bounds(speed,.1,1,.5)*.2;
  let t='';
  if(relPan&&(x||y))t+=vector('PanTilt',coord(x*k,relPan.x),coord(y*k,relPan.y||[-1,1]),relPan.uri);
  if(relZoom&&z)t+=vector('Zoom',coord(z*k,relZoom.x),undefined,relZoom.uri);
  this.moved(id,1700);
  if(t)await this.rpc(d,'RelativeMove','<m:Translation>'+t+'</m:Translation>');
  else{
   const st=await this.rpc(d,'GetStatus'),p=position(st?.PTZStatus?.Position);
   if(!p)throw Error('Thiết bị chưa công bố tọa độ hiện tại.');
   if((x||y)&&absPan&&p.x!==undefined&&p.y!==undefined){p.x+=x*k*(absPan.x[1]-absPan.x[0]);p.y+=y*k*((absPan.y?.[1]||1)-(absPan.y?.[0]||-1));}
   if(z&&absZoom&&p.z!==undefined)p.z+=z*k*(absZoom.x[1]-absZoom.x[0]);
   await this.absolute(d,p);
  }
  this.scheduleHome(id);
 }
 private absolute(d:Driver,p:Position){
  const {absPan,absZoom}=d.limits;
  let v='';
  if(absPan&&p.x!==undefined&&p.y!==undefined)v+=vector('PanTilt',bounds(p.x,...absPan.x,0),absPan.y?bounds(p.y,...absPan.y,0):p.y,absPan.uri);
  if(absZoom&&p.z!==undefined)v+=vector('Zoom',bounds(p.z,...absZoom.x,0),undefined,absZoom.uri);
  if(!v)throw Error('Thiết bị chưa cung cấp vị trí tuyệt đối.');
  return this.rpc(d,'AbsoluteMove','<m:Position>'+v+'</m:Position>');
 }
 private scenes(id:string):Scene[]{
  return this.db().prepare('SELECT * FROM favorite_scenes WHERE channel_id=? ORDER BY position,id').all(id)
   .map(row=>({id:String(row.id),name:String(row.name),...JSON.parse(String(row.data))}));
 }
 private put(id:string,scene:Scene){
  const {id:key,name,...data}=scene;
  this.db().prepare('INSERT INTO favorite_scenes VALUES(?,?,?,?,(SELECT COALESCE(MAX(position),-1)+1 FROM favorite_scenes WHERE channel_id=?)) ON CONFLICT(id) DO UPDATE SET name=excluded.name,data=excluded.data')
   .run(key,id,name,JSON.stringify(data),id);
 }
 private sceneName(name:string){const title=String(name||'').trim().slice(0,80);if(!title)throw Error('Nhập tên cảnh.');return title;}
 async saveScene(id:string,title:string,thumb='',existing=''){
  const prior=this.scenes(id).find(s=>s.id===existing),d=await this.driver(id),name=this.sceneName(title);
  let out:Scene={id:prior?.id||randomUUID(),name,thumbnail:thumb.startsWith('data:image/jpeg;base64,')&&thumb.length<340000?thumb:prior?.thumbnail,zones:prior?.zones};
  if(d.limits.preset&&(!prior?.token||prior.owned)){
   const reply=await this.rpc(d,'SetPreset',tag('PresetName',name)+(prior?.token&&!prior.missing?tag('PresetToken',prior.token):''),3800);
   if(!reply?.PresetToken)throw Error('Thiết bị không trả về mã preset.');
   out={...out,owned:true,token:String(reply.PresetToken)};
  }else if(d.limits.absPan||d.limits.absZoom){
   const s=await this.rpc(d,'GetStatus'),p=position(s?.PTZStatus?.Position);
   if(!p||!(p.x!==undefined&&d.limits.absPan||p.z!==undefined&&d.limits.absZoom))throw Error('Không đọc được tọa độ PTZ đáng tin cậy.');
   out={...out,position:p};
  }else throw Error('Thiết bị chưa cung cấp cơ chế lưu cảnh chính xác.');
  this.put(id,out);return this.read(id);
 }
 rename(id:string,key:string,name:string){const s=this.scenes(id).find(v=>v.id===key);if(s)this.put(id,{...s,name:this.sceneName(name)});return this.read(id);}
 zones(id:string,key:string,zones:unknown[]){
  const s=this.scenes(id).find(v=>v.id===key);
  if(!s)throw Error('Cảnh không còn trong danh sách.');
  const data=Array.isArray(zones)?zones.slice(0,12).map(raw=>{
   const z=raw as Record<string,unknown>,r=validCrop(z.rect);
   return r?{rect:r,name:String(z.name||'Vùng').slice(0,64),type:['include','ignore','privacy','tripwire'].includes(String(z.type))?z.type:'include',start:clock(z.start),end:clock(z.end)}:undefined;
  }).filter(Boolean):[];
  this.put(id,{...s,zones:data});return this.read(id);
 }
 async remove(id:string,key:string,hardware:boolean){
  const s=this.scenes(id).find(v=>v.id===key);
  if(hardware&&s?.owned&&s.token)await this.rpc(await this.driver(id),'RemovePreset',tag('PresetToken',s.token));
  this.db().prepare('DELETE FROM favorite_scenes WHERE id=? AND channel_id=?').run(key,id);
  return this.savePrefs(id,this.prefs(id));
 }
 order(id:string,keys:string[]){
  const scenes=this.scenes(id);
  if(!Array.isArray(keys)||new Set(keys).size!==scenes.length||keys.length!==scenes.length||!scenes.every(s=>keys.includes(s.id)))return this.read(id);
  const db=this.db();db.exec('BEGIN IMMEDIATE');
  try{const stmt=db.prepare('UPDATE favorite_scenes SET position=? WHERE id=? AND channel_id=?');keys.forEach((key,i)=>stmt.run(i,key,id));db.exec('COMMIT');}
  catch(error){db.exec('ROLLBACK');throw error;}
  return this.read(id);
 }
 async sync(id:string){
  const d=await this.driver(id),p=await this.rpc(d,'GetPresets','',4000);
  if(!p)throw Error('Thiết bị chưa trả về danh sách preset.');
  const saved=this.scenes(id),remote=array<any>(p.Preset).filter(s=>typeof s['@_token']==='string');
  for(const s of saved.filter(s=>s.token))this.put(id,{...s,missing:!remote.some(r=>r['@_token']===s.token)});
  for(const r of remote)if(!saved.some(s=>s.token===r['@_token']))this.put(id,{id:randomUUID(),name:String(r.Name||'Preset').slice(0,80),token:r['@_token'],owned:false});
  return this.read(id);
 }
 async go(id:string,key:string,manual=true){
  if(this.busy.has(id))throw Error('Đang chuyển cảnh.');
  const scene=this.scenes(id).find(s=>s.id===key);
  if(!scene||scene.missing)throw Error('Cảnh không còn khả dụng. Đồng bộ preset rồi thử lại.');
  if(manual){this.manual(id);this.manualScene.add(id);}
  this.cancelledScene.delete(id);this.busy.add(id);
  try {
   const d=await this.driver(id);
   if(this.cancelledScene.has(id))return this.read(id);
   this.moved(id,10000);this.status.set(id,'Đang chuyển cảnh');
   if(scene.token)await this.rpc(d,'GotoPreset',tag('PresetToken',scene.token),3500);
   else if(scene.position)await this.absolute(d,scene.position);
   else throw Error('Cảnh chưa có vị trí xác minh.');
   let idle=false;
   for(let i=0;i<5;i++){
    await new Promise(resolve=>setTimeout(resolve,600));
    if(this.cancelledScene.has(id)){await this.stopDriver(d).catch(()=>{});return this.read(id);}
    const status=await this.rpc(d,'GetStatus').catch(()=>undefined),m=status?.PTZStatus?.MoveStatus,axes=[m?.PanTilt,m?.Zoom].filter(Boolean);
    if(!axes.length)break;
    if(axes.every(axis=>axis==='IDLE')){idle=true;break;}
   }
   this.status.set(id,idle?'Thiết bị báo đã dừng ở cảnh':'Đã gửi, chưa xác nhận vị trí');
   this.moved(id,idle?1400:2500,scene);
  }catch(error){this.status.set(id,'Chưa chuyển được cảnh');throw error;}
  finally{this.busy.delete(id);this.manualScene.delete(id);this.cancelledScene.delete(id);}
  return this.read(id);
 }
 async home(id:string){
  this.homeAt.delete(id);
  const p=this.prefs(id);
  if(p.home)return this.go(id,p.home);
  this.manual(id);
  const d=await this.driver(id);
  if(!d.limits.home)throw Error('Chưa đặt Home và thiết bị không công bố vị trí mặc định.');
  this.moved(id,5200);await this.rpc(d,'GotoHomePosition','',3500);return this.read(id);
 }
 private scheduleHome(id:string){const v=this.prefs(id);if(v.returnAfter&&(v.home||this.drivers.get(id)?.limits.home))this.homeAt.set(id,Date.now()+v.returnAfter*1000);}
 private manual(id:string){
  const t=this.tours.get(id);
  if(t){t.paused=true;if(this.prefs(id).resume)this.resumeAt.set(id,Date.now()+30000);}
  this.homeAt.delete(id);
 }
 patrol(id:string,action:string){
  const current=this.tours.get(id);this.resumeAt.delete(id);
  if(action==='start'){
   if(!this.prefs(id).patrol.length)throw Error('Chọn ít nhất một cảnh.');
   this.homeAt.delete(id);this.tours.set(id,{id,index:0,next:Date.now(),paused:false,busy:false});
  }else if(action==='pause'&&current){current.paused=true;void this.stopPosition(id);}
  else if(action==='resume'&&current){current.paused=false;current.next=Date.now();}
  else if(action==='stop'&&current){this.tours.delete(id);void this.stopPosition(id);}
  return this.read(id);
 }
 private async stopPosition(id:string){const d=this.drivers.get(id);if(d)await this.stopDriver(d).catch(()=>{});}
 async talk(id:string){
  const c=this.read(id).capabilities;
  if(!c.twoWay)throw Error('Kênh chưa xác nhận âm thanh đầu vào cho loa camera.');
  this.stopTalk();this.talking=id;this.manual(id);
  try{
   return await this.media.openTalk(this.selected(id),c.codecs,()=>{if(this.talking===id){this.talking='';this.scheduleHome(id);}});
  }catch(error){if(this.talking===id)this.talking='';throw error;}
 }
 testMic(id:string) {
  if(!this.read(id).capabilities.twoWay)throw Error('Chưa xác nhận hỗ trợ microphone trên kênh này.');
  this.stopTalk();this.micTestUntil=Date.now()+12000;
 }
 microphone(){return this.micTestUntil>Date.now()||!!this.talking&&this.media.talkActive();}
 touchTalk(id:string){if(this.talking===id)this.media.touchTalk();}
 stopTalk(){this.micTestUntil=0;const old=this.talking;this.talking='';this.media.stopTalk();if(old)this.scheduleHome(old);}
 async panelClosed(id?:string) {
  await this.end(id);
  for(const cameraId of this.manualScene){
   if(id&&cameraId!==id)continue;
   this.cancelledScene.add(cameraId);
   this.status.set(cameraId,'Đã dừng chuyển cảnh');
   void this.stopPosition(cameraId);
  }
 }
 invalidate(id:string){
  if(this.talking===id)this.stopTalk();
  this.homeAt.delete(id);this.resumeAt.delete(id);this.patrol(id,'stop');void this.panelClosed(id);this.drivers.delete(id);
 }
 private tick(){
  const now=Date.now(),m=this.active;
  if(m){if(now-m.last>850)void this.end(m.id);else if(!m.busy&&now>=m.next)void this.send(m).catch(()=>{});}
  for(const [id,at] of this.resumeAt)if(at<=now&&m?.id!==id&&this.talking!==id){this.resumeAt.delete(id);this.patrol(id,'resume');}
  for(const [id,at] of this.homeAt)if(at<=now&&m?.id!==id&&this.talking!==id&&!this.busy.has(id)&&(!this.tours.has(id)||this.tours.get(id)?.paused)){
   this.homeAt.delete(id);void this.home(id).catch(()=>{this.status.set(id,'Không tự trở về được Home');});
  }
  for(const t of this.tours.values()){
   if(t.paused||t.busy||this.talking===t.id||this.busy.has(t.id)||now<t.next)continue;
   const p=this.prefs(t.id);if(!scheduled(p,new Date(now)))continue;
   const step=p.patrol[t.index];
   if(!step){if(p.loop&&p.patrol.length)t.index=0;else this.tours.delete(t.id);continue;}
   t.busy=true;
   void this.go(t.id,step.id,false).then(()=>{t.index++;t.next=Date.now()+step.seconds*1000;}).catch(()=>{
    t.paused=true;this.status.set(t.id,'Tạm dừng tuần tra vì chưa tới được cảnh.');
   }).finally(()=>{t.busy=false;});
  }
 }
 async close(){clearInterval(this.timer);this.stopTalk();await Promise.all([this.panelClosed(),...[...this.tours.keys()].map(id=>this.stopPosition(id))]);}
}
