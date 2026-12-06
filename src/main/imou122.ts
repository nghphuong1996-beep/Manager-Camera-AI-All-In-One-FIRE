import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {Tool} from '@modelcontextprotocol/sdk/types.js';
import type {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {exchangeImou,discoverImou,loginImou,field,record,request,limitedResponse,ImouError,regions,type AuthServer,type Region,type Token} from './imou-oauth122';
import {fireSecret,readFire,writeFire} from './settings112';

const toolNames={devices:'imou_device_list',snapshot:'imou_operate_snapshot',motion:'imou_motion_detection_enabled_get',events:'imou_alarm_message_list',ptz:'imou_operate_ptz'} as const;
type Action=keyof typeof toolNames;
type Vault={isEncryptionAvailable():boolean;encryptString(value:string):Buffer;decryptString(value:Buffer):string};
type Credentials={token:Token;clientId:string};
type Link={desc:AuthServer;region:Region;clientId:string;token:Token};
type Session={client:Client;transport:StreamableHTTPClientTransport;tools:Map<string,Tool>};
type Channel={id:string;device:string;channel:number|null;name:string;model:string;online:boolean|null};
type Saved={id:string;name:string;location:string;cameraId:string};
type Catalog={found:Channel[];saved:Saved[]};
const empty=():Catalog=>({found:[],saved:[]});
const sessionKey='imouSession122',catalogKey='imouCatalog122';
const configured=(tool:Tool,type:string)=>record(tool.inputSchema.properties?.[type]);
const cleanSerial=(value:unknown)=>/^[A-Za-z0-9_.:-]{3,120}$/.test(String(value))?String(value):'';
const number=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)?value:typeof value==='string'&&/^\d{1,8}$/.test(value)?Number(value):null;
const label=(raw:Record<string,unknown>,keys:string[],limit=120)=>keys.map(k=>field(raw[k],limit)).find(Boolean)||'';
const sensor=(dev:Record<string,unknown>)=>{
 const value=dev.online??dev.channelStatus??dev.deviceStatus??dev.status;
 if(typeof value==='boolean')return value;
 if(value===0||value===1)return Boolean(value);
 if(typeof value!=='string')return null;
 return value.toLowerCase()==='online'?true:value.toLowerCase()==='offline'?false:null;
};
const regionName=(desc:AuthServer)=>new URL(desc.resource).hostname;

export function toolData(value:unknown){
 let raw=record(value);
 if(raw.isError===true)throw new ImouError('permission','Công cụ Imou chưa thực hiện được yêu cầu hoặc thiếu quyền.');
 const structured=record(raw.structuredContent);
 if(Object.keys(structured).length)raw=structured;
 else if(Array.isArray(raw.content)){
  const item=raw.content.find(x=>record(x).type==='text'),sample=record(item).text;
  if(typeof sample!=='string'||sample.length>700000)return {};
  try{const parsed=JSON.parse(sample);raw=Array.isArray(parsed)?{list:parsed}:record(parsed);}catch{return {};}
 }
 for(let i=0;i<3;i++){
  const answer=record(raw.result??raw.data);
  if(!Object.keys(answer).length)break;
  if(raw.code!==undefined&&!['0','200'].includes(String(raw.code)))throw new ImouError('permission','Imou từ chối dữ liệu từ công cụ.');
  raw=answer;
 }
 return raw;
}

export function parseChannels(raw:Record<string,unknown>,host:string){
 const list=[raw.devices,raw.deviceList,raw.list,raw.items,raw.rows].find(Array.isArray)||[];
 const result=new Map<string,Channel>();
 for(const entry of list.slice(0,600)){
  const device=record(entry);
  const serial=cleanSerial(device.deviceId??device.deviceSerial??device.serialNumber??device.serial??device.sn);
  if(!serial)continue;
  const parts=[device.channels,device.channelList,device.cameraList].find(Array.isArray);
  const items=parts?.length?parts:[device];
  for(const rawChannel of items.slice(0,256)){
   const row=record(rawChannel);
   const channel=number(row.channelId??row.channelNo??row.cameraNo??row.channel);
   if(channel!==null&&(channel<0||channel>4096))continue;
   const name=label(row,['channelName','cameraName','deviceName','name'])||label(device,['deviceName','name'])||'Camera IMOU';
   const model=label(device,['deviceModel','model','deviceType']);
   const id=createHash('sha256').update(JSON.stringify([host,serial,channel])).digest('hex').slice(0,32);
   result.set(id,{id,device:serial,channel,name,model,online:sensor(row)??sensor(device)});
  }
 }
 return [...result.values()];
}

export function toolArguments(tool:Tool,action:Action,channel?:Channel,page=1,now=Date.now()){
 const out:Record<string,unknown>={};
 for(const key of Object.keys(tool.inputSchema.properties||{})){
  const normalized=key.replace(/[_-]/g,'').toLowerCase(),property=configured(tool,key);
  let value:unknown;
  if(normalized==='page'||normalized==='pageno'||normalized==='pagenum'||normalized==='pagenumber')value=page;
  if(normalized==='pagesize'||normalized==='limit')value=Math.min(50,Number(property.maximum)||50);
  if(normalized==='offset')value=(page-1)*50;
  if(channel){
   if(['deviceid','deviceserial','deviceserialnumber','serialnumber','serial','sn'].includes(normalized))value=channel.device;
   if(['channel','channelid','channelno','camerano'].includes(normalized)&&channel.channel!==null)value=channel.channel;
  }
  if(action==='events'&&property.format==='date-time'){
   if(['starttime','begintime','from','start'].includes(normalized))value=new Date(now-86400000).toISOString();
   if(['endtime','totime','to','end'].includes(normalized))value=new Date(now).toISOString();
  }
  if(value!==undefined){
   if(property.type==='string')value=String(value);
   else if(['number','integer'].includes(String(property.type))&&typeof value!=='number')continue;
   out[key]=value;
  }
 }
 if(tool.inputSchema.required?.some(k=>!Object.hasOwn(out,k)))throw new ImouError('blocked','Schema công cụ Imou yêu cầu tham số chưa được hỗ trợ.');
 return out;
}

export class ImouMcp{
 private operation?:AbortController;
 private active?:Session;
 private link?:Link;
 private stateValue='disconnected';
 private message='';
 private busy=false;
 private waitUntil=0;
 private stopping=false;
 constructor(private db:DatabaseSync,private vault:Vault,private browser:(url:string)=>Promise<void>,private send=fetch){}
 private catalog(){return readFire<Catalog>(this.db,catalogKey,empty());}
 status(){
  const catalog=this.catalog(),selected=new Map(catalog.saved.map(item=>[item.id,item]));
  return {status:this.stateValue,message:this.message,busy:this.busy,region:this.link?.region,server:this.link&&regionName(this.link.desc),expires:this.link?.token.expires,
   capabilities:Object.fromEntries((Object.keys(toolNames) as Action[]).map(action=>[action,!!this.active?.tools.has(toolNames[action])])),
   channels:catalog.found.map(({device,...row})=>({...row,serial:'••••'+device.slice(-4),saved:selected.has(row.id),label:selected.get(row.id)?.name,
    location:selected.get(row.id)?.location,cameraId:selected.get(row.id)?.cameraId,
    canLink:row.channel!==null&&this.stateValue==='connected'}))};
 }
 private save(link:Link){
  if(!this.vault.isEncryptionAvailable())throw new ImouError('blocked','Windows DPAPI chưa sẵn sàng trong tài khoản này.');
  const encrypted=this.vault.encryptString(JSON.stringify({token:link.token,clientId:link.clientId}));
  writeFire(this.db,sessionKey,{region:link.region},encrypted);
 }
 private problem(e:unknown){
  const failure=e instanceof ImouError?e:new ImouError('network','Phiên giao tiếp IMOU chưa sẵn sàng.');
  this.message=failure.message;
  if(failure.kind==='rate')this.waitUntil=Date.now()+failure.retry;
  this.stateValue=failure.kind==='auth'?'reauthorize':this.active&&['permission','invalid','blocked','network','rate'].includes(failure.kind)?'connected':failure.kind==='cancel'?(this.active?'connected':'disconnected'):failure.kind;
 }
 async restore(){
  const bytes=fireSecret(this.db,sessionKey);
  const {region}=readFire<{region?:Region}>(this.db,sessionKey,{});
  if(!region||!bytes.length)return;
  await this.work(async signal=>{
   if(!this.vault.isEncryptionAvailable())throw new ImouError('blocked','Không giải mã được phiên IMOU bằng tài khoản Windows hiện tại.');
   const stored=JSON.parse(this.vault.decryptString(bytes)) as Credentials;
   const desc=await discoverImou(region,this.send,signal);
   this.link={region,desc,...stored};
   await this.connect(signal);
  }).catch(()=>{});
 }
 private async work<T>(fn:(signal:AbortSignal)=>Promise<T>,login=false){
  if(this.stopping)throw new ImouError('cancel','Ứng dụng đang đóng.');
  if(this.busy)throw new ImouError('rate','IMOU đang xử lý thao tác trước đó.');
  if(Date.now()<this.waitUntil)throw new ImouError('rate','Imou đang giới hạn tần suất. Hãy thử lại sau.');
  this.busy=true;this.message='';
  const job=this.operation=new AbortController(),signal=AbortSignal.any([job.signal,AbortSignal.timeout(login?300000:45000)]);
  try{return await fn(signal);}catch(error){this.problem(job.signal.aborted?new ImouError('cancel','Đã hủy thao tác.'):error);throw new Error(this.message);}
  finally{if(this.operation===job)this.operation=undefined;this.busy=false;}
 }
 cancel(){this.operation?.abort();}
 async login(region:Region){
  await this.work(async signal=>{
   if(!this.vault.isEncryptionAvailable())throw new ImouError('blocked','Windows DPAPI chưa sẵn sàng. Hãy chạy FIRE bằng tài khoản Windows của bạn.');
   this.stateValue='authenticating';
   const link=await loginImou(region,this.browser,this.send,signal);
   await this.closeSession();
   signal.throwIfAborted();
   const resolvedRegion=(Object.keys(regions) as Region[]).find(key=>regions[key]===regionName(link.desc))||link.region;
   this.link={...link,region:resolvedRegion};
   this.save(this.link);
   writeFire(this.db,catalogKey,empty());
   await this.connect(signal);
   await this.scanCore(signal);
  },true);
  return this.status();
 }
 private async refresh(signal:AbortSignal,forced=false){
  const link=this.link;
  if(!link)throw new ImouError('auth','Đăng nhập IMOU trước khi đồng bộ.');
  if(!forced&&link.token.expires>Date.now()+45000)return;
  if(!link.token.refresh)throw new ImouError('auth','Phiên IMOU hết hạn. Hãy đăng nhập lại.');
  link.token=await exchangeImou(link.desc,{grant_type:'refresh_token',client_id:link.clientId,refresh_token:link.token.refresh,resource:link.desc.resource},
   this.send,signal,link.token.refresh);
  signal.throwIfAborted();
  this.save(link);
 }
 private async connect(signal:AbortSignal){
  try{await this.establish(signal);}
  catch(error){
   if(!(error instanceof ImouError)||error.kind!=='auth'||!this.link?.token.refresh)throw error;
   await this.establish(signal,true);
  }
 }
 private async establish(signal:AbortSignal,forced=false){
  await this.refresh(signal,forced);
  const link=this.link!;
  await this.closeSession();
  const transport=new StreamableHTTPClientTransport(new URL(link.desc.resource),{fetch:async(input,init)=>{
   const address=input instanceof Request?input.url:String(input);
   if(address!==link.desc.resource)throw new ImouError('blocked','Đường dẫn MCP không khớp phiên.');
   if(init?.method==='GET')return new Response(null,{status:405});
   const headers=new Headers(init?.headers);headers.set('Authorization','Bearer '+link.token.access);
   const response=await request(this.send,address,{...init,headers},init?.signal||undefined);
   if([401,403,404].includes(response.status)){
    await response.body?.cancel().catch(()=>{});
    throw new ImouError(response.status===401?'auth':response.status===403?'permission':'session',
     response.status===401?'Phiên IMOU cần gia hạn.':response.status===403?'Tài khoản chưa được cấp quyền MCP.':'Máy chủ IMOU đã đóng phiên.');
   }
   return limitedResponse(response);
  },reconnectionOptions:{maxReconnectionDelay:4000,initialReconnectionDelay:900,reconnectionDelayGrowFactor:1.5,maxRetries:1}});
  const client=new Client({name:'Manager Camera AI All In One FIRE',version:'1.2.3'},{capabilities:{}});
  const tools=new Map<string,Tool>();
  this.active={client,transport,tools};
  try{
   await client.connect(transport,{signal,timeout:12000});
   if(!client.getServerCapabilities()?.tools)throw new ImouError('blocked','Máy chủ chưa cung cấp công cụ MCP.');
   let cursor:string|undefined,passes=0;
   do{
    const result=await client.listTools(cursor?{cursor}:{},{signal,timeout:12000});
    for(const tool of result.tools.slice(0,150))tools.set(tool.name,tool);
    cursor=result.nextCursor;
   }while(cursor&&++passes<5);
   if(!tools.has(toolNames.devices))throw new ImouError('permission','Phiên hợp lệ nhưng không được cấp công cụ đọc danh sách camera.');
   this.stateValue='connected';
  }catch(e){await this.closeSession();throw e;}
 }
 private async closeSession(){
  const prior=this.active;this.active=undefined;
  if(prior)await prior.client.close().catch(()=>{});
 }
 private async useTool(action:Exclude<Action,'ptz'>,signal:AbortSignal,channel?:Channel,page=1){
  if(!this.active||this.link&&this.link.token.expires<=Date.now()+45000)await this.connect(signal);
  for(let attempt=0;attempt<2;attempt++){
   const {client,tools}=this.active!,tool=tools.get(toolNames[action]);
   if(!tool)throw new ImouError('permission','Phiên IMOU không công bố công cụ này.');
   try{return toolData(await client.callTool({name:tool.name,arguments:toolArguments(tool,action,channel,page)},undefined,{signal,timeout:12000}));}
   catch(e){
    if(attempt||!(e instanceof ImouError)||!['auth','session'].includes(e.kind))throw e;
    await this.establish(signal,e.kind==='auth');
   }
  }
  return {};
 }
 private async scanCore(signal:AbortSignal){
  const catalog=this.catalog(),selected=new Map(catalog.saved.map(row=>[row.id,row]));
  const merged=new Map<string,Channel>();
  for(let p=1;p<=16;p++){
   const answer=await this.useTool('devices',signal,undefined,p),rows=parseChannels(answer,regionName(this.link!.desc));
   let count=0;
   for(const row of rows)if(!merged.has(row.id)){merged.set(row.id,row);count++;}
   const total=number(answer.total??answer.totalCount);
   if(!count||answer.hasMore===false||total!==null&&merged.size>=total||answer.hasMore!==true&&total===null&&rows.length<50)break;
  }
  for(const row of catalog.found)if(selected.has(row.id)&&!merged.has(row.id))merged.set(row.id,{...row,online:null});
  signal.throwIfAborted();
  writeFire(this.db,catalogKey,{found:[...merged.values()].slice(0,1500),saved:catalog.saved});
  this.stateValue='connected';
 }
 async scan(){await this.work(signal=>this.scanCore(signal));return this.status();}
 saveChannels(values:unknown,validLocation:(id:string)=>boolean){
  if(this.stateValue!=='connected'||!Array.isArray(values)||values.length>1500)throw Error('Đồng bộ IMOU trước khi lưu.');
  const catalog=this.catalog(),current=new Map(catalog.saved.map(row=>[row.id,row])),found=new Map(catalog.found.map(row=>[row.id,row]));
  for(const item of values){
   const raw=record(item),id=field(raw.id,40),channel=found.get(id),location=field(raw.location,70);
   if(!channel||location&&!validLocation(location))continue;
   current.set(id,{id,location,name:field(raw.name,120)||channel.name,cameraId:current.get(id)?.cameraId||''});
  }
  writeFire(this.db,catalogKey,{...catalog,saved:[...current.values()]});return this.status();
 }
 unassign(id:string){
  const catalog=this.catalog();catalog.saved=catalog.saved.filter(row=>row.id!==id);
  writeFire(this.db,catalogKey,catalog);return this.status();
 }
 channel(id:string){return this.catalog().found.find(row=>row.id===id);}
 bind(id:string,cameraId:string,evidence:{serial:string;channel:number;single:boolean}){
  const catalog=this.catalog(),row=catalog.found.find(item=>item.id===id),saved=catalog.saved.find(item=>item.id===id);
  if(!row||!saved||this.stateValue!=='connected'||row.channel===null)throw Error('Lưu kênh MCP trước khi liên kết.');
  if(evidence.serial.toLowerCase()!==row.device.toLowerCase()||!(evidence.channel===row.channel||evidence.single&&evidence.channel===1&&row.channel===0))
   throw Error('Không xác minh được cùng serial và cùng kênh. Hai nguồn được giữ riêng.');
  if(catalog.saved.some(item=>item.id!==id&&item.cameraId===cameraId))throw Error('Camera LAN/NVR đã liên kết với một kênh IMOU khác.');
  saved.cameraId=cameraId;writeFire(this.db,catalogKey,catalog);return this.status();
 }
 async inspect(id:string,action:'snapshot'|'motion'|'events'){
  if(!['snapshot','motion','events'].includes(action))throw Error('Công cụ MCP không được phép.');
  const channel=this.channel(id);
  if(!channel)throw Error('Không tìm thấy kênh IMOU.');
  return this.work(async signal=>{
   const result=await this.useTool(action,signal,channel);
   if(action==='snapshot'){
    const candidate=label(result,['url','snapshotUrl','pictureUrl','picUrl','imageUrl'],3000);
    let url:URL;
    try{url=new URL(candidate);}catch{throw new ImouError('invalid','Imou chưa trả ảnh khả dụng.');}
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||
     !['imoulife.com','easy4ip.com','lechange.com'].some(host=>url.hostname===host||url.hostname.endsWith('.'+host)))
     throw new ImouError('blocked','Máy chủ ảnh nằm ngoài tên miền media IMOU đã cho phép.');
    const response=await this.send(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
    if(!response.ok){await response.body?.cancel();throw new ImouError('network','Không tải được ảnh Imou.');}
    const bytes=Buffer.from(await limitedResponse(response,3_500_000).arrayBuffer());
    if(bytes[0]!==255||bytes[1]!==216)throw new ImouError('invalid','Ảnh trả về chưa đúng định dạng JPEG.');
    return {image:'data:image/jpeg;base64,'+bytes.toString('base64')};
   }
   if(action==='motion'){
    const value=result.enabled??result.enable??result.status;
    const enabled=value===true||value===1||value==='1'||value==='on'?true:value===false||value===0||value==='0'||value==='off'?false:null;
    return {enabled};
   }
   const list=[result.alarms,result.messages,result.events,result.list,result.items].find(Array.isArray)||[];
   return {events:list.slice(0,40).map(value=>{
    const item=record(value);
    return {summary:label(item,['description','summary','content','title','eventType'],220)||'Sự kiện Imou',
     time:label(item,['time','startTime','alarmTime','eventTime'],60)||String(number(item.time)??'')};
   })};
  });
 }
 async logout(){
  if(this.busy)throw Error('Hủy hoặc đợi thao tác IMOU hiện tại trước khi ngắt liên kết.');
  const prior=this.active;this.active=undefined;
  if(prior){await Promise.race([prior.transport.terminateSession().catch(()=>{}),new Promise(resolve=>setTimeout(resolve,1100))]);await prior.client.close().catch(()=>{});}
  const link=this.link;this.link=undefined;
  this.db.prepare('DELETE FROM fire_settings WHERE key IN (?,?)').run(sessionKey,catalogKey);
  this.waitUntil=0;this.stateValue='disconnected';this.message='';
  if(link?.desc.revocation)void request(this.send,link.desc.revocation,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:link.clientId,token:link.token.refresh||link.token.access})}).then(r=>r.body?.cancel()).catch(()=>{});
  return this.status();
 }
 async stop(){this.stopping=true;this.cancel();await this.closeSession();}
}
