import type {TempMedia} from './temp115';
import { randomInt, randomUUID } from 'node:crypto';
import { openAsBlob } from 'node:fs';
import {readFile} from 'node:fs/promises';
import {decode} from 'jpeg-js';
import { Alert,EventMedia,labels,SecurityStore,verifiedEvent,visualEvent } from './security-store';
import { safeAsset } from './security';
const appName='Manager Camera AI All In One';
const time=(value:number)=>new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',
 hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(value);
function vnEventTime(value:number){
 const parts=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(value);
 const get=(key:string)=>parts.find(part=>part.type===key)?.value||'';
 return get('hour')+':'+get('minute')+':'+get('second')+' - '+get('day')+'/'+get('month')+'/'+get('year');
}
const severity:Record<string,string>={Info:'Thông tin',Low:'Thấp',Medium:'Trung bình',High:'Cao',Emergency:'Khẩn cấp'};
export function mediaAllowed(camera:ReturnType<SecurityStore['ai']>,kind:string){
 return camera.telegram!==false&&(kind==='jpg'?(camera.sendPhoto??camera.media):(camera.sendVideo??camera.media));
}
type Reply={ok:boolean;result?:any;error_code?:number;parameters?:{retry_after?:number}};
type Job={id:string;chat:string;event:string;type:string;media:string;priority:number;due:number;attempts:number;created:number};
const inline={inline_keyboard:[[{text:'Đã kiểm tra',callback_data:'ack'},{text:'Người quen',callback_data:'known'}],[{text:'Khách lạ',callback_data:'visitor'},{text:'Báo động nhầm',callback_data:'false'}]]};
export class Telegram {
 private stopFlag=false;
 private revision=0;
 private polling?:AbortController;
 private queueTimer?:NodeJS.Timeout;
 private lanes=new Map<string,Promise<void>>();
 private chatReady=new Map<string,number>();
 private floodUntil=0;
 private globalSlot=0;
 private pending=new Set<AbortController>();
 private pair?:{code:string;until:number};
 private muted=false;
 private errors='';
 private lastMessage='';
 private offset=0;
 private conflict=false;
 constructor(private prefs:SecurityStore,private data:{cameras:()=>{id:string;name:string;hasPassword?:boolean;brand?:string;linked?:boolean}[];storage:()=>{total:number;free:number};snapshot:(id:string)=>Promise<EventMedia|undefined>;clip?:(id:string)=>Promise<EventMedia|undefined>;cache?:TempMedia;captureStatus?:(id:string)=>{lastFrame:number;bufferReady:boolean;clipActive:boolean};videoPrimary?:boolean;caption?:(event:string)=>{text:string;pending:boolean};prepare?:(asset:EventMedia,length:number,event?:Alert)=>Promise<{asset:EventMedia;release:()=>Promise<void>}>},
   private transport:typeof fetch=fetch) {}
 diagnostics(){
  const grouped=this.prefs.db.prepare("SELECT type,status,count(*) AS count,round(avg(finished-started)) AS sendMs,round(avg(started-queued)) AS waitMs FROM telegram_delivery GROUP BY type,status").all();
  const recent=this.prefs.db.prepare("SELECT d.event,d.camera,d.type,d.queued,d.started,d.finished,d.retry,d.status,e.start AS occurred,e.kind,e.name,(SELECT MIN(time) FROM event_media WHERE eventId=d.event AND type='jpg') AS snapshot,(SELECT MAX(time) FROM event_media WHERE eventId=d.event AND type='mp4') AS video FROM telegram_delivery d LEFT JOIN events e ON e.id=d.event ORDER BY d.finished DESC LIMIT 24").all();
  const settings=this.prefs.telegram(),chats=this.chats(),since=Date.now()-7*86400000;
  const recentByCamera=this.prefs.db.prepare(`SELECT e.cameraId,e.id,e.kind,e.start,e.data,
   sum(CASE WHEN d.status='Đã gửi' AND d.type='mp4' THEN 1 ELSE 0 END) sent,
   max(CASE WHEN d.type='mp4' THEN d.finished END) finished
   FROM events e LEFT JOIN telegram_delivery d ON d.event=e.id WHERE e.start>=? GROUP BY e.id ORDER BY e.start DESC`).all(since);
  const activity=new Map<string,{last:Record<string,unknown>;sent:number;verified:number;samples:number}>();
  for(const row of recentByCamera){
   const id=String(row.cameraId),item=activity.get(id)||{last:row,sent:0,verified:0,samples:0};
   if(visualEvent(row.kind as Alert['kind'])){
    item.samples++;item.sent+=Number(row.sent)>0?1:0;
    item.verified+=verifiedEvent({data:String(row.data)} as Alert)?1:0;
   }
   activity.set(id,item);
  }
  const notes=this.data.cache?.notes()||[];
  const cameras=this.data.cameras().map(device=>{
   const config=this.prefs.ai(device.id),recent=activity.get(device.id),kinds=config.notify.filter(visualEvent),capture=this.data.captureStatus?.(device.id);
   const reasons=[
    ...(!settings.enabled?['Bot chưa bật']:[]),...(!settings.hasToken?['Chưa có Bot Token khả dụng']:[]),
    ...(this.conflict?['Nhận lệnh Telegram bị trùng phiên (409). Hàng gửi vẫn chạy.']:[]),
    ...(this.muted?['Bot đang tạm dừng cảnh báo']:[]),...(!chats.length?['Chat nhận chưa được cấp quyền']:[]),
    ...(device.linked?['Kênh đang liên kết với camera chính để tránh cảnh báo trùng']:[]),
    ...(device.brand==='ezviz'&&!device.hasPassword?['Chờ Verification Code']:[]),
    ...(config.level==='off'?['AI đang tắt']:[]),...(config.telegram===false?['Telegram tắt ở kênh này']:[]),
    ...(!settings.media?['Gửi phương tiện đang tắt trong cấu hình bot']:[]),
    ...(!mediaAllowed({...config,telegram:true},'mp4')?['Gửi clip đang tắt ở kênh này']:[]),
    ...(!kinds.length?['Chưa chọn loại sự kiện video']:[]),
    ...(config.level!=='full'&&kinds.some(kind=>!['motion','person','fall','night'].includes(kind))?['Một số loại sự kiện cần chế độ AI toàn diện']:[]),
    ...(kinds.includes('person')&&!config.classes.includes('person')?['Nhận diện người đang tắt']:[]),
    ...(kinds.includes('fall')&&!config.fall?['Nghi vấn té ngã đang tắt']:[]),
   ];
   return {id:device.id,name:device.name,reasons,types:kinds.map(kind=>labels[kind]),samples:recent?.samples||0,
    verified:recent?.verified||0,sent:recent?.sent||0,last:recent?Number(recent.last.start):0,capture,
    clip:notes.find(note=>note.camera===device.id&&note.type==='mp4')?.state||''};
  });
  return {cameras,grouped,recent:recent.map(row=>({...row,brand:this.data.cameras().find(c=>c.id===row.camera)?.brand||''})),
    queued:Number(this.prefs.db.prepare('SELECT COUNT(*) AS n FROM notification_queue').get()?.n||0),
    media:this.data.cache?.notes().map(note=>({...note,name:this.data.cameras().find(c=>c.id===note.camera)?.name||'Camera'}))||[],
    events:Number(this.prefs.db.prepare('SELECT COUNT(*) AS n FROM events').get()?.n||0)};
 }
 eventDiagnostics(cameraId:string,from:number,to:number,filter:string){
  const accepted=['','verified','review','failed','sent'];
  if(typeof cameraId!=='string'||cameraId&&!this.data.cameras().some(c=>c.id===cameraId)||!accepted.includes(filter)||
   !Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to<=from||to-from>86400000*8)throw Error('Chọn camera, ngày và bộ lọc hợp lệ.');
  const rows=this.prefs.db.prepare(`SELECT e.id,e.cameraId,e.name,e.kind,e.start,e.data,e.state,
   n.state AS clip,n.bytes,tl.status AS delivery,tl.retry,tl.finished
   FROM events e
   LEFT JOIN temp_media_notes n ON n.event=e.id AND n.type='mp4'
   LEFT JOIN telegram_delivery tl ON tl.id=(SELECT d.id FROM telegram_delivery d WHERE d.event=e.id AND d.type='mp4' ORDER BY d.finished DESC LIMIT 1)
   WHERE e.start>=? AND e.start<? AND (?='' OR e.cameraId=?) ORDER BY e.start DESC LIMIT 800`).all(from,to,cameraId,cameraId);
  return rows.filter(r=>visualEvent(r.kind as Alert['kind'])).map(row=>{
   const event=this.prefs.alert(String(row.id))!;
   const verified=verifiedEvent(event),gemini=this.data.caption?.(event.id);
   const video=this.data.cache?.eventVideo(event.id,event.cameraId)||this.prefs.assets(event.id,'mp4')[0];
   const delivery=String(row.delivery||'Chưa gửi'),meta=JSON.parse(event.data);
   const reason=event.state==='Báo động nhầm'?'Đã đánh dấu báo động nhầm':!verified?'Chưa đủ bằng chứng AI':
    !this.prefs.ai(event.cameraId).notify.includes(event.kind)?'Loại sự kiện chưa bật gửi':'';
   const report={
    id:event.id,camera:event.cameraId,name:event.name,kind:event.kind,start:event.start,verified,
    evidence:typeof meta.evidence?.confidence==='number'?Math.round(meta.evidence.confidence*100):undefined,
    clip:String(row.clip|| (video?'Có MP4 trong hồ sơ':'Chưa có trạng thái MP4')),path:video?.path||'',
    gemini:gemini?.pending?'Đang phân tích':gemini?.text?'Có kết quả':'Chưa có kết quả',
    delivery,retry:Number(row.retry||0),reason,retryable:!!video&&verified&&!reason&&delivery.startsWith('Dừng gửi'),
   };
   return report;
  }).filter(row=>!filter||filter==='verified'&&row.verified||filter==='review'&&!row.verified||
   filter==='failed'&&(row.delivery.startsWith('Dừng gửi')||/Hết thời gian|thất bại|Không hoàn tất|Không ghi/.test(row.clip))||
   filter==='sent'&&row.delivery==='Đã gửi').slice(0,120);
 }
 private async request(method:string,body:Record<string,unknown>|FormData,token?:string,signal?:AbortSignal):Promise<Reply> {
  try {
   const key=token||this.prefs.botToken();
   if(!key)return {ok:false,error_code:401};
   const form=body instanceof FormData;
   const response=await this.transport('https://api.telegram.org/bot'+key+'/'+method,{method:'POST',redirect:'error',
    body:form?body:JSON.stringify(body),headers:form?{}:{'Content-Type':'application/json'},signal:signal?AbortSignal.any([signal,AbortSignal.timeout(form?55000:12000)]):AbortSignal.timeout(form?55000:12000)});
   const output=await response.json().catch(()=>({ok:false,error_code:response.ok?502:response.status})) as Reply;
   if(!output.ok)this.errors='Telegram từ chối yêu cầu ('+(output.error_code||response.status)+').';
   else this.errors='';
   return {...output,error_code:output.error_code||(!output.ok?response.status:undefined)};
  } catch {
   this.errors='Chưa kết nối được Telegram qua HTTPS.';
   return {ok:false,error_code:503};
  }
 }
 setPrimary(id:string){
  if(!/^\d{3,25}$/.test(id)||!this.authorized(id))throw Error('Chọn tài khoản cá nhân đã ghép nối.');
  return this.prefs.saveTelegram({...this.prefs.telegram(),chat:id});
 }
 async verify(token?:string) {
  if(token&&!/^\d+:[A-Za-z0-9_-]{15,200}$/.test(token))throw Error('Bot Token không đúng định dạng.');
  const result=await this.request('getMe',{},token);
  if(!result.ok)throw Error(this.errors||'Telegram không xác minh được Bot Token.');
  const id=String(result.result.id||'');
  if(!/^\d{3,20}$/.test(id))throw Error('Telegram getMe không trả về Bot ID hợp lệ.');
  return {id,username:String(result.result.username||''),name:String(result.result.first_name||'')};
 }
 status() {return {...this.prefs.telegram(),authorized:this.prefs.db.prepare('SELECT * FROM authorized_chats ORDER BY id').all(),
  lastError:this.conflict?'Nhận lệnh Telegram bị trùng phiên (HTTP 409). Gửi cảnh báo vẫn hoạt động.':this.errors,lastMessage:this.lastMessage,muted:this.muted,paired:!!this.pair&&this.pair.until>Date.now(),
  queued:Number(this.prefs.db.prepare('SELECT count(*) AS n FROM notification_queue').get()?.n||0)};}
 pairing() {
  this.pair={code:String(randomInt(0,1000000)).padStart(6,'0'),until:Date.now()+300000};
  return this.pair;
 }
 revoke(id:string){this.prefs.db.prepare('DELETE FROM authorized_chats WHERE id=?').run(id);this.prefs.db.prepare('DELETE FROM notification_queue WHERE chat=?').run(id);}
 authorized(chat:string){return !!this.prefs.db.prepare('SELECT id FROM authorized_chats WHERE id=?').get(chat);}
 private chats() {
  const configured=this.prefs.telegram().chat;
  return this.prefs.db.prepare('SELECT id FROM authorized_chats').all().map(x=>String(x.id)).filter(chat=>!configured||chat===configured);
 }
 reconfigure() {
  this.polling?.abort();this.conflict=false;
  const revision=++this.revision;
  if(this.prefs.telegram().enabled&&!this.stopFlag)void this.poll(revision);
 }
 start(){
  if(this.data.videoPrimary)this.prefs.db.exec(`DELETE FROM notification_queue
   WHERE type NOT IN ('mp4','clip-fallback') AND event IN (SELECT id FROM events WHERE kind NOT IN ('offline','online','storage','recording'))`);
  this.reconfigure();this.queueTimer=setInterval(()=>void this.dequeue().catch(()=>{}),300);}
 async stop(){
  this.stopFlag=true;this.polling?.abort();clearInterval(this.queueTimer);
  for(const ctrl of this.pending)ctrl.abort();
  await Promise.allSettled([...this.lanes.values()]);
 }
 private async poll(revision:number) {
  let wait=2000;
  while(!this.stopFlag&&this.revision===revision){
   const signaler=this.polling=new AbortController();
   const reply=await this.request('getUpdates',{timeout:22,offset:this.offset,allowed_updates:['message','callback_query']},undefined,AbortSignal.any([signaler.signal,AbortSignal.timeout(28000)]));
   if(this.stopFlag||this.revision!==revision)return;
   if(!reply.ok){
    if(reply.error_code===409){this.conflict=true;return;}
    const delay=Math.max(wait,1000*(reply.parameters?.retry_after||0));
    await new Promise(resolve=>setTimeout(resolve,Math.min(120000,delay)));
    wait=Math.min(60000,wait*2);continue;
   }
   wait=2000;
   for(const update of Array.isArray(reply.result)?reply.result:[]){
    this.offset=Math.max(this.offset,Number(update.update_id)+1);
    try{await this.handle(update);}catch{this.errors='Không xử lý được lệnh Telegram.';}
   }
  }
 }
 async handle(update:any) {
  const msg=update.message,callback=update.callback_query;
  if(callback){
   const chat=String(callback.message?.chat?.id||'');
   if(!this.authorized(chat))return;
   const [action,id]=String(callback.data||'').split(':');
   const states:Record<string,string>={ack:'Đã kiểm tra',known:'Người quen',visitor:'Khách lạ',false:'Báo động nhầm'};
   if(Object.hasOwn(states,action)&&this.prefs.alert(id))this.prefs.mark(id,states[action],undefined);
   if(action==='snapshot'||action==='clip')await this.replyMedia(chat,action,id);
   await this.request('answerCallbackQuery',{callback_query_id:callback.id});return;
  }
  if(!msg?.chat||typeof msg.text!=='string')return;
  const chat=String(msg.chat.id), [address,arg]=msg.text.trim().split(/\s+/);
  const command=address.toLowerCase();
  if(command==='/pair'){
   if(msg.chat.type!=='private'||!this.pair||Date.now()>this.pair.until||arg!==this.pair.code)return;
   this.pair=undefined;
   this.prefs.db.prepare('INSERT OR IGNORE INTO authorized_chats VALUES(?,?)').run(chat,String(msg.chat.first_name||chat).slice(0,60));
   await this.message(chat,['Đã ghép nối với '+appName+'.','ID Telegram cá nhân: '+chat,'Gửi /id để xem lại.'].join('\n'));return;
  }
  if(!this.authorized(chat)){
   if(command==='/start'&&msg.chat.type==='private') await this.message(chat,'Trong ứng dụng FIRE, tạo mã ghép nối rồi dùng /pair MÃ.');
   return;
  }
  if(command==='/id'&&msg.chat.type==='private'){
   await this.message(chat,'ID Telegram cá nhân: '+chat);return;
  }
  if(command==='/mute'||command==='/unmute'||command==='/arm'){
   this.muted=command==='/mute';await this.message(chat,this.muted?'Đã tạm tắt thông báo thường.':'Đã bật thông báo.');return;
  }
  if(command==='/status'||command==='/cameras'){
   await this.message(chat,this.data.cameras().map(c=>c.name+' · '+(c.hasPassword?'Đã cấu hình':'Chờ xác thực')).join('\n')||'Chưa có camera.');return;
  }
  if(command==='/storage'){
   const d=this.data.storage();await this.message(chat,'Ổ lưu còn '+(d.free/1024**3).toFixed(1)+' / '+(d.total/1024**3).toFixed(1)+' GB.');return;
  }
  if(command==='/events'){
   await this.message(chat,this.prefs.events(0,Number.MAX_SAFE_INTEGER,10).map(e=>this.describe(e)).join('\n\n')||'Chưa có sự kiện.');return;
  }
  if(command==='/snapshot'||command==='/clip'){
   const choices=this.data.cameras().filter(c=>mediaAllowed(this.prefs.ai(c.id),command==='/snapshot'?'jpg':'mp4')).slice(0,16);
   await this.request('sendMessage',{chat_id:chat,text:choices.length?'Chọn camera':'Chưa bật quyền gửi ảnh/video cho camera.',reply_markup:{inline_keyboard:choices.map(c=>[{text:c.name,callback_data:command.slice(1)+':'+c.id}])}});return;
  }
  if(['/start','/menu','/help'].includes(command))await this.message(chat,'/id · /status · /cameras · /snapshot · /clip · /events · /storage · /arm · /mute · /unmute');
 }
 private async replyMedia(chat:string,kind:string,id:string) {
  if(!this.authorized(chat)||!this.prefs.telegram().media||!mediaAllowed(this.prefs.ai(id),kind==='snapshot'?'jpg':'mp4'))return;
  const asset=kind==='snapshot'?await this.data.snapshot(id):this.prefs.db.prepare("SELECT * FROM event_media WHERE cameraId=? AND type='mp4' ORDER BY time DESC LIMIT 1").get(id) as EventMedia|undefined;
  if(!asset) {await this.message(chat,'Chưa có ảnh hoặc đoạn video sự kiện cho camera.');return;}
  await this.onDemand(chat,asset,'Yêu cầu từ Telegram');
 }
 private describe(event:Alert) {
  const brand=this.data.cameras().find(c=>c.id===event.cameraId)?.brand;
  let context:{source?:string;location?:string}={};
  try{context=JSON.parse(event.data||'{}')||{};}catch{}
  const source=context.source==='lan'?'LAN':context.source==='nvr'?'NVR':context.source==='imou'?'IMOU Cloud':context.source==='ezviz'?'EZVIZ Cloud':'';
  const location=typeof context.location==='string'?context.location.replace(/[\r\n]/g,' ').slice(0,64):'';
  return [appName,'',labels[event.kind]||'Sự kiện','',...(location?['Địa điểm: '+location]:[]),
   'Camera: '+event.name+(brand&&brand!=='auto'?' ('+brand.toUpperCase()+')':''),...(source?['Nguồn: '+source]:[]),
   'Thời gian: '+vnEventTime(event.start),'Mức cảnh báo: '+(severity[event.severity]||'Thông tin')].join('\n');
 }
 private buttons(event:Alert){
  const status=['offline','online','storage','recording','covered','tamper'].includes(event.kind);
  return {inline_keyboard:inline.inline_keyboard.map(row=>row
   .filter(btn=>!status||btn.callback_data==='ack'||btn.callback_data==='false')
   .map(btn=>({...btn,callback_data:btn.callback_data+':'+event.id}))).filter(row=>row.length)};
 }
 private async message(chat:string,text:string,event?:Alert,signal?:AbortSignal,replyTo=0) {
  return this.request('sendMessage',{chat_id:chat,text:text.slice(0,4000),reply_markup:event?this.buttons(event):undefined,reply_parameters:replyTo?{message_id:replyTo,allow_sending_without_reply:true}:undefined},undefined,signal);
 }
 private async onDemand(chat:string,asset:EventMedia,caption:string){
  const reply=await this.file(chat,asset,caption);
  const cache=this.data.cache;
  if(reply.ok&&cache&&cache.get(asset.id)&&!asset.eventId){
   await cache.discard(asset);
  }
  return reply;
 }
 private async file(chat:string,asset:EventMedia,caption:string,event?:Alert,replyTo?:number,signal?:AbortSignal) {
  const unpin=this.data.cache?.pin(asset.id);
  try{
  await safeAsset(asset);
  if(asset.type==='jpg'){
   const raw=await readFile(asset.path);
   if(raw.length<100||raw.length>9_000_000||raw[0]!==255||raw[1]!==216)throw Error('Ảnh sự kiện thiếu hoặc JPEG không hợp lệ.');
   const image=decode(raw,{useTArray:true,maxMemoryUsageInMB:48,maxResolutionInMP:8});
   let bright=0,dark=0;
   for(let i=0;i<image.data.length;i+=64){
    const level=Math.max(image.data[i],image.data[i+1],image.data[i+2]);
    if(level>22)bright++;if(level<8)dark++;
   }
   if(!bright&&dark>image.data.length/100)throw Error('Ảnh sự kiện toàn đen.');
  }
  const output=this.data.prepare?await this.data.prepare(asset,this.prefs.telegram().clipSeconds,event):{asset,release:async()=>{}};
  asset=output.asset;
  try {
   const limit=asset.type==='jpg'?9_000_000:45_000_000;
   if(asset.bytes<=0||asset.bytes>limit)return {ok:false,error_code:413};
   await safeAsset(asset);
   const form=new FormData();form.set('chat_id',chat);form.set('caption',caption.slice(0,900));
   if(event)form.set('reply_markup',JSON.stringify(this.buttons(event)));
   if(replyTo)form.set('reply_parameters',JSON.stringify({message_id:replyTo,allow_sending_without_reply:true}));
   if(asset.type==='mp4')form.set('supports_streaming','true');
   form.set(asset.type==='jpg'?'photo':'video',await openAsBlob(asset.path,{type:asset.type==='jpg'?'image/jpeg':'video/mp4'}),'FIRE.'+asset.type);
   return await this.request(asset.type==='jpg'?'sendPhoto':'sendVideo',form,undefined,signal);
  }finally{await output.release();}
  }finally{unpin?.();}
 }
 async test(kind:'message'|'jpg'|'mp4',chat:string,cameraId?:string) {
  if(!this.authorized(chat))throw Error('Ghép nối Chat ID trước khi gửi thử.');
  if(kind!=='message'&&!this.prefs.telegram().media)throw Error('Bật gửi phương tiện để kiểm thử.');
  let out:Reply;
  if(kind==='message')out=await this.message(chat,'Thông báo kiểm tra từ '+appName+'.');
  else {
   if(cameraId&&!mediaAllowed(this.prefs.ai(cameraId),kind))throw Error('Bật quyền gửi loại phương tiện này cho camera đang chọn.');
   const asset=kind==='jpg'&&cameraId?await this.data.snapshot(cameraId):kind==='mp4'&&cameraId&&this.data.clip?await this.data.clip(cameraId):
    (this.prefs.db.prepare("SELECT * FROM event_media WHERE type=? AND (?='' OR cameraId=?) ORDER BY time DESC LIMIT 100").all(kind,cameraId||'',cameraId||'') as EventMedia[])
    .find(x=>mediaAllowed(this.prefs.ai(x.cameraId),kind));
   if(!asset)throw Error(kind==='jpg'?'Chưa lấy được ảnh thật từ camera đã chọn.':'Camera đã chọn chưa có video sự kiện đã hoàn tất.');
   out=await this.onDemand(chat,asset,'Kiểm thử '+appName);
  }
  if(!out.ok)throw Error(this.errors||'Telegram chưa nhận thông báo thử.');
  this.lastMessage='Đã gửi thử lúc '+time(Date.now());
  return true;
 }
 testCamera(kind:'jpg'|'mp4',id:string){
  const chat=this.chats()[0];
  if(!chat)throw Error('Chọn và cấp quyền Chat ID ở mục Telegram.');
  if(!this.data.cameras().some(c=>c.id===id))throw Error('Camera không tồn tại.');
  return this.test(kind,chat,id);
 }
 wantsEventPhoto(event:Alert){return !this.data.videoPrimary||!visualEvent(event.kind);}
 private videoOnly(event:Alert){return this.data.videoPrimary===true&&visualEvent(event.kind);}
 clipFailed(event:Alert,reason:string){
  const settings=this.prefs.telegram(),camera=this.prefs.ai(event.cameraId);
  if(this.stopFlag||!this.videoOnly(event)||!settings.enabled||!settings.verifiedFallback||!settings.media||
   !mediaAllowed(camera,'mp4')||!camera.notify.includes(event.kind)||!this.permitsClip(event)||this.muted&&event.kind!=='fall')return;
  const now=Date.now();
  for(const chat of this.chats()){
   const id=event.id+':'+chat+':clip-fallback';
   if(this.prefs.db.prepare("SELECT 1 FROM telegram_delivery WHERE id IN (?,?) AND status='Đã gửi'").get(id,event.id+':'+chat+':mp4'))continue;
   this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run(id,chat,event.id,'clip-fallback',reason.slice(0,150),event.severity==='Emergency'?99:18,now,0,now);
  }
 }
 private permitsClip(event:Alert){
  return (!this.videoOnly(event)||verifiedEvent(event))&&event.state!=='Báo động nhầm';
 }
 submit(event:Alert,asset?:EventMedia) {
  const settings=this.prefs.telegram(),camera=this.prefs.ai(event.cameraId);
  if(this.stopFlag||!settings.enabled||camera.telegram===false||event.kind!=='storage'&&!camera.notify.includes(event.kind)||
     this.muted&&event.kind!=='fall'||asset&&(!settings.media||!mediaAllowed(camera,asset.type)))return;
  if(this.videoOnly(event)&&(asset?.type!=='mp4'||!this.permitsClip(event)))return;
  if(asset?.type==='jpg'&&!this.wantsEventPhoto(event))return;
  if(asset&&(!this.prefs.belongs(asset,event)||Math.abs(asset.time-event.start)>(asset.type==='jpg'?6000:180000)))return;
  const now=Date.now(),priority=event.severity==='Emergency'?100:20,type=asset?.type||'message';
  const due=type==='message'&&!this.data.videoPrimary&&priority<100&&settings.media&&mediaAllowed(camera,'jpg')&&event.kind!=='offline'?now+1300:now;
  for(const chat of this.chats()){
   const id=event.id+':'+chat+':'+type;
   if(this.prefs.db.prepare("SELECT id FROM telegram_delivery WHERE id=? AND status IN ('Đã gửi','Đã gửi cùng ảnh','Đã gửi cùng video')").get(id))continue;
   this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run(id,chat,event.id,type,asset?.id||'',priority,due,0,now);
   if(!asset&&priority===100&&settings.reminder>0){
    this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run(id+':reminder',chat,event.id,'reminder','',99,now+settings.reminder*1000,0,now);
   }
  }
  if(asset)this.data.cache?.note(event.id,event.cameraId,asset.type,'Đang chờ gửi',asset.bytes);
  this.prefs.db.exec('DELETE FROM notification_queue WHERE id IN (SELECT id FROM notification_queue ORDER BY priority DESC,created DESC LIMIT -1 OFFSET 512)');
 }
 supplement(event:Alert,text:string){
  const camera=this.prefs.ai(event.cameraId);
  if(this.stopFlag||!this.prefs.telegram().enabled||camera.telegram===false||!camera.notify.includes(event.kind)||!text)return;
  if(this.videoOnly(event))return;
  const now=Date.now();
  for(const chat of this.chats()){
   const id=event.id+':'+chat+':gemini';
   if(this.prefs.db.prepare("SELECT 1 FROM telegram_delivery WHERE id=? AND status='Đã gửi'").get(id))continue;
   this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run(id,chat,event.id,'gemini',text.slice(0,700),10,now+1000,0,now);
  }
 }
 async retryMedia(cameraId:string,eventId?:string){
  if(!this.prefs.telegram().enabled||!this.prefs.telegram().media)throw Error('Bật bot và gửi phương tiện trước khi gửi lại.');
  const selected=eventId?this.prefs.alert(eventId):undefined;
  if(eventId&&(!selected||selected.cameraId!==cameraId))throw Error('Sự kiện không thuộc camera này.');
  const candidates=selected?[this.data.cache?.eventVideo(selected.id,cameraId),...this.prefs.assets(selected.id,'mp4')].filter((asset):asset is EventMedia=>!!asset):this.data.cache?.entries()||[];
  const chats=this.chats();
  let count=0;
  for(const asset of candidates){
   if(asset.cameraId!==cameraId||!mediaAllowed(this.prefs.ai(cameraId),asset.type))continue;
   const owner=selected||this.prefs.alert(asset.eventId);
   if(!owner||owner.cameraId!==cameraId||!this.prefs.belongs(asset,owner)||this.videoOnly(owner)&&(asset.type!=='mp4'||!this.permitsClip(owner)))continue;
   try{await safeAsset(asset);}catch{continue;}
   const event=owner;
   for(const chat of chats){
    const id=event.id+':'+chat+':'+asset.type;
    const failed=this.prefs.db.prepare("SELECT 1 FROM telegram_delivery WHERE id=? AND status LIKE 'Dừng gửi%'").get(id);
    if(!failed)continue;
    const now=Date.now();
    count+=Number(this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run(id,chat,event.id,asset.type,asset.id,20,now,0,now).changes);
   }
  }
  return count;
 }
 private async dequeue() {
  const now=Date.now(),settings=this.prefs.telegram();
  if(!settings.enabled||this.stopFlag||now<this.floodUntil||now<this.globalSlot)return;
  const jobs=this.prefs.db.prepare('SELECT * FROM notification_queue WHERE due<=? ORDER BY priority DESC,CASE type WHEN \'jpg\' THEN 0 WHEN \'mp4\' THEN 2 ELSE 1 END,created ASC LIMIT 512').all(now) as Job[];
  for(const job of jobs){
   const lane=job.type==='mp4'?'video':job.priority>=99?'urgent':job.type==='jpg'?'photo':'text';
   if(this.lanes.has(lane)||now<(this.chatReady.get(job.chat)||0))continue;
   const earlier=this.prefs.db.prepare("SELECT 1 FROM notification_queue WHERE event=? AND chat=? AND type IN ('message','jpg') AND (?=0 OR priority>=99)");
   if(['mp4','gemini'].includes(job.type)&&now-job.created<12000&&earlier.get(job.event,job.chat,this.data.videoPrimary?1:0))continue;
   this.globalSlot=now+270;this.chatReady.set(job.chat,now+1100);
   const sent=this.deliverOne(job,now).finally(()=>this.lanes.delete(lane));this.lanes.set(lane,sent);
   await sent.catch(()=>{});return;
  }
 }
 private async deliverOne(job:Job,now:number){
  const settings=this.prefs.telegram(),event=this.prefs.alert(job.event),asset=!['gemini','clip-fallback'].includes(job.type)&&job.media?(this.data.cache?.get(job.media)||this.prefs.media(job.media)):undefined;
  const camera=event?this.prefs.ai(event.cameraId):undefined;
  const fallback=job.type==='clip-fallback';
  const permitted=event&&camera&&camera.telegram!==false&&(event.kind==='storage'||camera.notify.includes(event.kind))&&
   (!this.videoOnly(event)||this.permitsClip(event)&&(job.type==='mp4'&&asset?.type==='mp4'||
     fallback&&settings.verifiedFallback&&settings.media&&mediaAllowed(camera,'mp4')&&
     !this.prefs.db.prepare("SELECT 1 FROM telegram_delivery WHERE id=? AND status='Đã gửi'").get(event.id+':'+job.chat+':mp4')&&
     !this.prefs.db.prepare('SELECT 1 FROM notification_queue WHERE id=?').get(event.id+':'+job.chat+':mp4')))&&
   this.chats().includes(job.chat)&&now-job.created<(this.data.cache?.get(job.media)?this.data.cache.prefs().retainHours:6)*3600000&&(!asset||settings.media&&mediaAllowed(camera,asset.type)&&this.prefs.belongs(asset,event))&&
   (!this.muted||event.kind==='fall')&&!(job.type==='reminder'&&event.state);
  let reply:Reply={ok:false,error_code:410};
  if(permitted&&(!job.media||asset||job.type==='gemini'||fallback)){
   const delayed=!this.data.videoPrimary&&job.type==='mp4'?'\nVideo bổ sung · bắt đầu gửi: '+vnEventTime(now):
    now-event.start>20000?'\nGửi lúc: '+vnEventTime(now):'';
   const note=this.data.videoPrimary?'':
    !asset&&settings.media&&camera&&mediaAllowed(camera,'jpg')&&event.kind!=='offline'?'\nẢnh sự kiện chưa sẵn sàng.':'';
   const analysis=this.data.videoPrimary&&job.type!=='gemini'?this.data.caption?.(job.event).text:'';
   const text=fallback?this.describe(event)+'\nAI cục bộ đã xác minh. Video chưa khả dụng. '+job.media:job.type==='gemini'?this.describe(event)+'\nAI cục bộ đã ghi nhận sự kiện.\nPhân tích Gemini: '+job.media:
    (job.type==='reminder'?'Nhắc xác nhận · ':'')+this.describe(event)+delayed+note+
    (analysis?'\nPhân tích Gemini: '+analysis:job.type==='mp4'&&this.data.videoPrimary?'\nAI cục bộ: '+(labels[event.kind]||'Đã ghi nhận sự kiện')+'.':'');
   const linked=asset||job.type==='gemini'?this.prefs.db.prepare("SELECT message FROM telegram_delivery WHERE id IN (?,?) AND message>0 ORDER BY CASE type WHEN 'jpg' THEN 0 ELSE 1 END LIMIT 1")
    .get(event.id+':'+job.chat+':message',event.id+':'+job.chat+':jpg'):undefined;
   if(asset)this.data.cache?.note(job.event,asset.cameraId,asset.type,'Đang gửi',asset.bytes);
   const ctrl=new AbortController();this.pending.add(ctrl);
   try{
    const signal=ctrl.signal;
    reply=asset?await this.file(job.chat,asset,text,event,Number(linked?.message||0),signal):await this.message(job.chat,text,event,signal,Number(linked?.message||0));
   }catch{reply={ok:false,error_code:422};}
   finally{this.pending.delete(ctrl);}
  }
  if(this.stopFlag)return;
  const done=Date.now(),code=reply.error_code||0,retry=code===429||!reply.ok&&![400,401,403,409,410,413,422].includes(code);
  const message=Number(reply.result?.message_id)||0;
  if(asset)this.data.cache?.note(job.event,asset.cameraId,asset.type,
    reply.ok?'Đã gửi':retry&&job.attempts<7?'Chờ thử lại ('+code+')':code===422?'Tệp lỗi hoặc chuyển mã thất bại (422)':'Gửi lỗi ('+code+')',asset.bytes);
  const state=reply.ok?'Đã gửi':retry&&job.attempts<7?'Chờ thử lại ('+code+')':'Dừng gửi ('+code+')';
  this.prefs.db.prepare('INSERT OR REPLACE INTO telegram_delivery VALUES(?,?,?,?,?,?,?,?,?,?)')
   .run(job.id,job.event,event?.cameraId||'',job.type,job.created,now,done,job.attempts,state,message);
  if(retry&&job.attempts<7){
   const backoff=Math.max(1000*(reply.parameters?.retry_after||0),Math.min(360000,2500*2**job.attempts));
   if(code===429)this.floodUntil=Math.max(this.floodUntil,done+backoff);
   this.prefs.db.prepare('UPDATE notification_queue SET attempts=attempts+1,due=? WHERE id=?').run(done+backoff,job.id);
   return;
  }
  this.prefs.db.prepare('DELETE FROM notification_queue WHERE id=?').run(job.id);
  if(!reply.ok&&job.type==='mp4'&&event&&permitted)this.clipFailed(event,code===422?'Tệp không qua kiểm tra hoặc chuyển mã thất bại.':'Telegram chưa nhận được video ('+code+').');
  this.prefs.db.prepare('INSERT INTO notification_history VALUES(?,?,?,?,?)').run(randomUUID(),job.event,job.type,done,reply.ok?'Đã gửi':'Dừng gửi');
  if(reply.ok){
   this.lastMessage='Đã gửi lúc '+time(done);
   if(job.type==='jpg'&&job.priority<100){
    const textId=job.event+':'+job.chat+':message';
    const deleted=this.prefs.db.prepare("DELETE FROM notification_queue WHERE id=? AND attempts=0").run(textId);
    if(deleted.changes)this.prefs.db.prepare('INSERT OR IGNORE INTO telegram_delivery VALUES(?,?,?,?,?,?,?,?,?,?)')
     .run(textId,job.event,event?.cameraId||'','message',job.created,now,done,0,'Đã gửi cùng ảnh',message);
   }
   if(job.type==='reminder'&&settings.reminder>0&&!event?.state){
    this.prefs.db.prepare('INSERT OR IGNORE INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)')
     .run(job.id,job.chat,job.event,job.type,job.media,job.priority,done+settings.reminder*1000,0,job.created);
   }
  }
  if(reply.ok&&asset)void this.data.cache?.clean().catch(()=>{});
  this.prefs.db.exec('DELETE FROM notification_history WHERE id IN (SELECT id FROM notification_history ORDER BY time DESC LIMIT -1 OFFSET 3000); DELETE FROM telegram_delivery WHERE id IN (SELECT id FROM telegram_delivery ORDER BY finished DESC LIMIT -1 OFFSET 6000);');
 }
}
