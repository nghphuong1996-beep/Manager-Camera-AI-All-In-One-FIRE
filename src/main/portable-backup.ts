import {randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {lstat,mkdir,open,realpath,rmdir,unlink} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {backup,DatabaseSync} from 'node:sqlite';
import type {SQLInputValue} from 'node:sqlite';
import {encryptBackup,guard,packMetadata,payloadLimit,PrefixReader,readBackup} from './backup-format';
import {verifyDatabase} from './data-home';
import {managedClip} from './recorder';
import {safeAsset} from './security';
import {cameraInput,physical,privateIP} from './model';
import type {CameraInput,Recording} from './model';
import type {EventMedia} from './security-store';
import {defaultBackup,fireSecret,readFire,writeFire} from './settings112';
import {installResolution,resolutionIdentity} from './resolution117';
import {hybridSettings,installHybridStorage} from './gemini115';

export const groups={
 cameras:['physical_devices','logical_channels','channel_links'],
 nvr:['physical_devices','logical_channels','nvr_devices','nvr_removed','channel_links'],
 views:['view_layouts','live_state','resolution_profiles','resolution_catalogs'],
 controls:['channel_controls','favorite_scenes'],
 ai:['ai_settings','security_settings'],
 gemini:['gemini_settings','gemini_camera'],
 geminiKey:['gemini_secret'],
 recording:['preferences'],
 telegram:['telegram_settings','authorized_chats'],
 history:['events','notification_history'],
 media:['recordings','event_media','event_clip_links'],
 app:['fire_settings'],
} as const;
export type Group=keyof typeof groups;
export type Vault={isEncryptionAvailable():boolean;encryptString(text:string):Buffer;decryptString(bytes:Buffer):string};
export type RestoreMode='merge'|'replace';
type Table=(typeof groups)[Group][number];
type Row=Record<string,SQLInputValue>;
type Asset={table:'recordings'|'event_media';id:string;name:string;bytes:number};
type Body={format:1;groups:Group[];rows:Partial<Record<Table,Row[]>>;assets:Asset[];missing:number};
const app='IMOU Camera Manager FIRE';
const allowed=Object.keys(groups) as Group[];
const config:Group[]=allowed.filter(key=>key!=='media'&&key!=='geminiKey');
const tables=[...new Set<Table>(Object.values(groups).flat())];
const shared=new Set<Table>(['physical_devices','logical_channels','channel_links']);
const secretTables=new Set<Table>(['physical_devices','telegram_settings','gemini_secret']);
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const clip=/^[0-9a-f-]{36}_\d{8}\.mp4$/i;
const portableError='Cấu trúc tệp sao lưu FIRE không hợp lệ.';
const canceled='Đã hủy thao tác sao lưu.';
const string=(v:unknown)=>String(v??'');
const data=(v:unknown)=>JSON.parse(string(v)||'{}') as Record<string,unknown>;
const bytes=(v:unknown)=>v instanceof Uint8Array?Buffer.from(v):Buffer.alloc(0);
const choose=(selection:string[])=>allowed.filter(key=>selection.includes(key));
const guid=()=>randomUUID();
function fileType(a:Asset){return a.table==='recordings'?'IMOU-FIRE-Recordings':'IMOU-FIRE-Events';}
function rows(db:DatabaseSync,table:Table){
 return db.prepare('SELECT * FROM '+table+(table==='fire_settings'?" WHERE key IN ('lastTab','backup','fullscreenFit114','ptzCollapsed114','aiCamera114','viewerBounds114','wall115-lan','wall115-nvr','temp115','quickHide116','overlayNames117','locations120','aiProfiles120')":'')).all() as Row[];
}
function packBody(body:Body) {
 const packed=packMetadata(body);
 for(const table of secretTables)for(const row of body.rows[table]||[])row.secret='';
 return packed;
}
function validate(body:Body){
 if(body?.format!==1||!Array.isArray(body.groups)||body.groups.length===0||body.groups.some(k=>!Object.hasOwn(groups,k))||
    !body.rows||!Array.isArray(body.assets))throw Error(portableError);
 const seen=new Set<string>(), names=new Set<string>();
 const assetRows=new Map<string,Row>();
 for(const [table,items] of Object.entries(body.rows)){
  if(!body.groups.some(key=>(groups[key] as readonly string[]).includes(table))||!Array.isArray(items)||
     items.some(row=>!row||typeof row!=='object'||Object.values(row).some(value=>!['string','number'].includes(typeof value)&&value!==null)))throw Error(portableError);
  if(table==='recordings'||table==='event_media')for(const row of items)assetRows.set(table+':'+row.id,row);
 }
 for(const a of body.assets){
  const key=a?.table+':'+a?.id;
  if(!a||!uuid.test(a.id)||!Number.isSafeInteger(a.bytes)||a.bytes<1||
     (a.table==='recordings'?!clip.test(a.name):a.table!=='event_media'||!['jpg','mp4'].some(ext=>a.name===a.id+'.'+ext))||
     seen.has(key)||names.has(a.table+':'+a.name)||assetRows.get(key)?.bytes!==a.bytes)throw Error(portableError);
  seen.add(key);names.add(a.table+':'+a.name);
 }
 return body;
}
function inScope(row:Row,selection:Group[]){
  return selection.includes(data(row.config).source==='nvr'?'nvr':'cameras');
 }
 function scopeRows(body:Body){
  const devices=body.rows.physical_devices;
  if(!devices)return;
  body.rows.physical_devices=devices.filter(row=>inScope(row,body.groups));
  const ids=new Set(body.rows.physical_devices.map(row=>row.id));
  body.rows.logical_channels=body.rows.logical_channels?.filter(row=>ids.has(row.device_id));
  const local=new Set(body.rows.logical_channels?.map(row=>row.id));
  body.rows.channel_links=body.rows.channel_links?.filter(row=>local.has(row.secondary));
 }
 function deviceKey(row:Row){
 const p=data(row.config);
 return JSON.stringify([p.source,p.ip,p.rtspPort,p.onvifPort,p.onvifPath,string(p.username).toLowerCase()]);
}
function channelKey(row:Row){
 const c=data(row.data);
 return JSON.stringify([row.device_id,c.channel,c.sourceId||'',c.mainPath||'',c.lensCrop||null]);
}
async function verifyFolder(path:string){
 if(!isAbsolute(path))throw Error('Hãy chọn thư mục đích trên máy này.');
 const absolute=resolve(path),real=await realpath(absolute).catch(()=> '');
 if(!real||(await lstat(real)).isSymbolicLink()||!(await lstat(real)).isDirectory())throw Error('Không truy cập được thư mục đã chọn.');
 return real;
}
type Captured={files:string[];directories:string[];cleanup:()=>Promise<void>};
function captured():Captured{
 const files:string[]=[],directories:string[]=[];
 return {files,directories,cleanup:async()=>{
  for(const file of files)await unlink(file).catch(()=>{});
  for(const dir of [...directories].reverse())await rmdir(dir).catch(()=>{});
 }};
}
class AssetSink{
 private pos=0;
 private offset=0;
 private fd?:FileHandle;
 readonly restored=new Map<string,{path:string;root:string;birth:number}>();
 constructor(private assets:Asset[],private root:string,private capture:Captured){}
 async feed(chunk:Buffer){
  while(chunk.length){
   const a=this.assets[this.pos];
   if(!a)throw Error(portableError);
   const root=join(this.root,fileType(a)),path=join(root,a.name);
   if(!this.fd){
    this.fd=await open(path,'wx',0o600);this.capture.files.push(path);
   }
   const count=Math.min(chunk.length,a.bytes-this.offset);
   const {bytesWritten}=await this.fd.write(chunk,0,count,null);
   if(!bytesWritten)throw Error('Ổ đĩa không ghi đủ dữ liệu.');
   this.offset+=bytesWritten;chunk=chunk.subarray(bytesWritten);
   if(this.offset===a.bytes){
    await this.fd.sync();
    const birth=Math.round((await this.fd.stat()).birthtimeMs);
    await this.close();this.restored.set(a.table+':'+a.id,{path,root,birth});this.pos++;this.offset=0;
   }
  }
 }
 complete(){if(this.pos!==this.assets.length||this.offset)throw Error(portableError);}
 async close(){const fd=this.fd;this.fd=undefined;await fd?.close();}
}
type Plan={body:Body;mode:RestoreMode;capture:Captured;media:Map<string,{path:string;root:string;birth:number}>};
type WorkState={state:'idle'|'export'|'inspect'|'restore';bytes:number;total:number};
export class PortableBackup{
 private running?:AbortController;
 private job?:Promise<unknown>;
 private timer?:NodeJS.Timeout;
 private lastAttempt=0;
 private historyKey='backupHistory';
 private progress:WorkState={state:'idle',bytes:0,total:0};
 constructor(private db:DatabaseSync,private home:string,private vault:Vault){}
 private work<T>(state:WorkState['state'],work:(signal:AbortSignal)=>Promise<T>){
  if(this.running)throw Error('Một tác vụ sao lưu đang chạy.');
  const ctrl=new AbortController();this.running=ctrl;this.progress={state,bytes:0,total:0};
  const promise=work(ctrl.signal).finally(()=>{this.running=undefined;this.job=undefined;this.progress={state:'idle',bytes:0,total:0};});
  this.job=promise;return promise;
 }
 status(){
  const prefs=readFire(this.db,'backup',defaultBackup);
  return {...this.progress,prefs,hasPassword:fireSecret(this.db,'backup').length>0,history:readFire(this.db,this.historyKey,[] as OwnedBackup[])};
 }
 cancel(){this.running?.abort();}
 async shutdown(skipSchedule=false){
  clearInterval(this.timer);this.cancel();await this.job?.catch(()=>{});
  if(!skipSchedule)await this.tick(true);
 }
 start(){this.timer=setInterval(()=>void this.tick(false),60_000);this.timer.unref();}
 estimate(mode:string,selection:string[]){
  const keys=mode==='data'||mode==='config'?allowed.filter(k=>(mode==='data'||config.includes(k)||k==='geminiKey')&&(k!=='geminiKey'||selection.includes(k))):choose(selection);
  const sizes=keys.includes('media')?['recordings','event_media'].map(t=>Number(this.db.prepare('SELECT COALESCE(SUM(bytes),0) AS n FROM '+t).get()?.n)): [0];
  return {groups:keys,bytes:sizes.reduce((n,v)=>n+v,0)};
 }
 private seal(value:string){
  if(!value)return Buffer.alloc(0);
  if(!this.vault.isEncryptionAvailable())throw Error('Windows DPAPI chưa sẵn sàng.');
  return this.vault.encryptString(value);
 }
 configure(input:Partial<typeof defaultBackup>,password?:string){
  if(this.running)throw Error('Chờ tác vụ sao lưu hiện tại hoàn tất.');
  const old=readFire(this.db,'backup',defaultBackup);
  const folder=typeof input.folder==='string'?input.folder:old.folder;
  const period=input.period&&(['off','day','week','month','exit'] as const).includes(input.period)?input.period:old.period;
  const integer=(value:unknown,min:number,max:number,prev:number)=>typeof value==='number'&&Number.isInteger(value)&&value>=min&&value<=max?value:prev;
  if(password&&(password.length<10||password.length>1024))throw Error('Mật khẩu sao lưu cần từ 10 đến 1024 ký tự.');
  if(period!=='off'&&(!isAbsolute(folder)||(!password&&!fireSecret(this.db,'backup').length)))throw Error('Chọn thư mục và mật khẩu trước khi bật sao lưu tự động.');
  const next={...old,folder,period,hour:integer(input.hour,0,23,old.hour),retain:integer(input.retain,1,100,old.retain),days:integer(input.days,1,730,old.days),
   groups:Array.isArray(input.groups)?choose(input.groups):old.groups,error:''};
  writeFire(this.db,'backup',next,password?this.seal(password):undefined);
  return this.status();
 }
 export(path:string,password:string,mode:string,selection:string[]){
  if(!isAbsolute(path)||!path.toLowerCase().endsWith('.firebackup'))throw Error('Chọn tên tệp có đuôi .firebackup.');
  const keys=this.estimate(mode,selection).groups;
  if(!keys.length)throw Error('Chọn ít nhất một nhóm dữ liệu.');
  return this.work('export',signal=>this.write(path,password,keys,signal));
 }
 private async write(path:string,password:string,keys:Group[],signal:AbortSignal){
  installHybridStorage(this.db);installResolution(this.db);
  const working=join(this.home,'backup-'+guid()+'.sqlite');
  const body:Body={format:1,groups:keys,rows:{},assets:[],missing:0};
  const sourcePaths=new Map<string,string>();
  try{
   await backup(this.db,working);guard(signal);
   const copy=new DatabaseSync(working,{readOnly:true});
   try{
    verifyDatabase(copy);
    const scopeDevices=new Set(rows(copy,'physical_devices').filter(row=>inScope(row,keys)).map(row=>row.id));
    const scopeChannels=new Set(rows(copy,'logical_channels').filter(row=>scopeDevices.has(row.device_id)).map(row=>row.id));
    for(const table of new Set<Table>(keys.flatMap(key=>[...groups[key]]))){
     const items=rows(copy,table).filter(row=>table==='physical_devices'?scopeDevices.has(row.id):
      table==='logical_channels'?scopeChannels.has(row.id):table==='channel_links'?scopeChannels.has(row.secondary):true);
     body.rows[table]=items;
     if(secretTables.has(table))for(const row of items){
      const encrypted=bytes(row.secret);
      try{row.secret=encrypted.length?this.vault.decryptString(encrypted):'';}
      catch{throw Error('Windows không giải mã được một thông tin xác thực. Hãy xuất từ tài khoản Windows đã lưu thông tin đó.');}
     }
     if(table==='fire_settings')for(const row of items){
      delete row.secret;
      if(row.key==='backup')row.data=JSON.stringify({...data(row.data),period:'off',folder:'',last:0,error:''});
     }
     if(table==='recordings'||table==='event_media')for(const row of items){
      guard(signal);
      const filename=basename(string(row.path));
      try{
       const info=table==='recordings'?await managedClip(row as unknown as Recording):await safeAsset(row as unknown as EventMedia);
       if(!info.size)throw Error(portableError);
       body.assets.push({table,id:string(row.id),name:filename,bytes:info.size});
       sourcePaths.set(table+':'+row.id,string(row.path));
      }catch{body.missing++;}
      row.path='';row.root='';
     }
    }
   }finally{copy.close();}
   // Rows for unavailable media cannot point at other files on the receiving computer.
   for(const table of ['recordings','event_media'] as const)if(body.rows[table])body.rows[table]=body.rows[table]!.filter(row=>sourcePaths.has(table+':'+row.id));
   const prefix=packBody(body);
   const progress=this.progress;
   progress.total=body.assets.reduce((sum,a)=>sum+a.bytes,0);
   if(progress.total+prefix.length>payloadLimit){prefix.fill(0);throw Error('Bản sao vượt giới hạn 60 GiB. Hãy chia dữ liệu ra trước khi sao lưu.');}
   async function* contents(){
    yield prefix;
    for(const a of body.assets){
     let size=0;
     for await(const chunk of createReadStream(sourcePaths.get(a.table+':'+a.id)!,{highWaterMark:1024*1024})){
      guard(signal);size+=(chunk as Buffer).length;
      if(size>a.bytes)throw Error('Tệp nguồn đã đổi kích thước trong khi sao lưu.');
      yield chunk as Buffer;progress.bytes+=(chunk as Buffer).length;
     }
     if(size!==a.bytes)throw Error('Tệp nguồn đã đổi kích thước trong khi sao lưu.');
    }
   }
   try{
    await encryptBackup(path,password,app,5,contents(),signal);
    return {path,assets:body.assets.length,missing:body.missing};
   }finally{prefix.fill(0);}
  }finally{await unlink(working).catch(()=>{});}
 }
 inspect(path:string,password:string){
  return this.work('inspect',async signal=>{
   const {header,body}=await this.read(path,password,signal);
   return {version:header.version,schema:header.schema,created:header.created,groups:body.groups,
    counts:Object.fromEntries(Object.entries(body.rows).map(([key,items])=>[key,items.length])),
    files:body.assets.length,bytes:body.assets.reduce((sum,a)=>sum+a.bytes,0),missing:body.missing,
    telegram:!!body.rows.telegram_settings?.[0]?.secret};
  });
 }
 private async read(path:string,password:string,signal:AbortSignal){
  const prefix=new PrefixReader();
  try{
   const header=await readBackup(path,password,chunk=>prefix.feed(chunk),signal);
   if(header.app!==app||header.schema>5||header.schema<4)throw Error('Phiên bản sao lưu FIRE chưa tương thích.');
   return {header,body:validate(prefix.read<Body>())};
  }finally{prefix.clear();}
 }
 prepare(path:string,password:string,mode:RestoreMode,selection:string[],folder:string){
  if(mode!=='merge'&&mode!=='replace')throw Error('Chế độ khôi phục không hợp lệ.');
  return this.work('restore',async signal=>{
   const {body,header}=await this.read(path,password,signal);
   const keys=choose(selection).filter(key=>body.groups.includes(key));
   if(!keys.length)throw Error('Chọn nhóm dữ liệu trong bản sao lưu.');
   const tablesSelected=new Set<Table>(keys.flatMap(key=>[...groups[key]]));
   for(const table of tables)if(!tablesSelected.has(table))delete body.rows[table];
   body.groups=keys;scopeRows(body);
   for(const table of secretTables)for(const row of body.rows[table]||[])row.secret=this.seal(string(row.secret));
   const capture=captured(),media=new Map<string,{path:string;root:string;birth:number}>();
   if(!keys.includes('media')||!body.assets.length)return {body,mode,capture,media};
   const root=join(await verifyFolder(folder),'FIRE-Restore-'+guid());
   let sink:AssetSink|undefined;
   try{
    await mkdir(root);capture.directories.push(root);
    for(const folder of new Set(body.assets.map(fileType))){
     const destination=join(root,folder);
     await mkdir(destination);capture.directories.push(destination);
    }
    sink=new AssetSink(body.assets,root,capture);
    this.progress.total=body.assets.reduce((sum,a)=>sum+a.bytes,0);
    const prefix=new PrefixReader(async chunk=>{await sink!.feed(chunk);this.progress.bytes+=chunk.length;});
    try{const second=await readBackup(path,password,chunk=>prefix.feed(chunk),signal);if(second.nonce!==header.nonce||second.salt!==header.salt)throw Error(portableError);sink.complete();}
    finally{prefix.clear();}
    for(const [id,file] of sink.restored)media.set(id,file);
    return {body,mode,capture,media};
   }catch(error){await sink?.close().catch(()=>{});await capture.cleanup();throw error;}
  });
 }
 async stage(plan:Plan,target:string){
  try{
   await backup(this.db,target);
   const db=new DatabaseSync(target);
   try{apply(db,plan);verifyDatabase(db);}
   finally{db.close();}
  }catch(error){await unlink(target).catch(()=>{});await plan.capture.cleanup();throw error;}
 }
 private async tick(exiting:boolean){
  const cfg=readFire(this.db,'backup',defaultBackup);
  if(this.running||cfg.period==='off'||(cfg.period==='exit')!==exiting)return;
  const now=new Date(),elapsed=Date.now()-this.lastAttempt;
  if(!exiting&&(now.getHours()<cfg.hour||elapsed<60*60_000||!due(cfg.period,cfg.last,now)))return;
  this.lastAttempt=now.getTime();
  try{
   const folder=await verifyFolder(cfg.folder);
   const pass=this.vault.decryptString(fireSecret(this.db,'backup'));
   const destination=join(folder,'FIRE-auto-'+now.toISOString().slice(0,10)+'-'+guid()+'.firebackup');
   await this.export(destination,pass,cfg.groups.length?'custom':'config',cfg.groups);
   const info=await lstat(destination);
   const recent:OwnedBackup={path:destination,time:now.getTime(),bytes:info.size,birth:info.birthtimeMs};
   const list=[recent,...readFire(this.db,this.historyKey,[] as OwnedBackup[])];
   const keep:OwnedBackup[]=[];
   let inFolder=0;
   for(const item of list){
    if(dirname(item.path).toLowerCase()!==folder.toLowerCase()){keep.push(item);continue;}
    if(++inFolder<=cfg.retain&&now.getTime()-item.time<=cfg.days*86_400_000){keep.push(item);continue;}
    await removeOwned(item).catch(()=>{keep.push(item);});
   }
   writeFire(this.db,this.historyKey,keep);
   writeFire(this.db,'backup',{...cfg,last:now.getTime(),error:''});
  }catch(error){writeFire(this.db,'backup',{...cfg,error:error instanceof Error&&error.message===canceled?canceled:'Không hoàn tất sao lưu tự động. Kiểm tra ổ đích và quyền DPAPI.'});}
 }
}
type OwnedBackup={path:string;time:number;bytes:number;birth:number};
async function removeOwned(item:OwnedBackup){
 if(!/^FIRE-auto-\d{4}-\d{2}-\d{2}-[a-f0-9-]{36}\.firebackup$/i.test(basename(item.path)))return;
 const info=await lstat(item.path);
 if(info.isFile()&&!info.isSymbolicLink()&&info.size===item.bytes&&info.birthtimeMs===item.birth&&
    (await realpath(item.path)).toLowerCase()===item.path.toLowerCase())await unlink(item.path);
}
function due(period:string,last:number,now:Date){
 if(!last)return true;
 const before=new Date(last);
 before.setHours(0,0,0,0);
 if(period==='week')before.setDate(before.getDate()+7);
 else if(period==='month'){
  const day=before.getDate();before.setDate(1);before.setMonth(before.getMonth()+1);
  const end=new Date(before.getFullYear(),before.getMonth()+1,0).getDate();before.setDate(Math.min(day,end));
 }else before.setDate(before.getDate()+1);
 return now>=before;
}
function upsert(db:DatabaseSync,table:Table,row:Row){
 const schema=db.prepare('PRAGMA table_info('+table+')').all();
 const columns=schema.map(c=>string(c.name)).filter(n=>Object.hasOwn(row,n));
 const pk=schema.filter(c=>c.pk).sort((a,b)=>Number(a.pk)-Number(b.pk)).map(c=>string(c.name));
 if(pk.some(n=>!columns.includes(n)))throw Error(portableError);
 const updates=columns.filter(col=>!pk.includes(col));
 const conflict=updates.length?'DO UPDATE SET '+updates.map(col=>col+'=excluded.'+col).join(','):'DO NOTHING';
 db.prepare('INSERT INTO '+table+'('+columns.join(',')+') VALUES('+columns.map(()=>'?').join(',')+') ON CONFLICT('+pk.join(',')+') '+conflict)
  .run(...columns.map(col=>row[col]));
}
function apply(db:DatabaseSync,plan:Plan){
 installHybridStorage(db);installResolution(db);
 const {body,mode,media}=plan;
 const include=new Set(body.groups.flatMap(key=>[...groups[key]]));
 const currentDevices=rows(db,'physical_devices');
 const hardware=data(db.prepare('SELECT data FROM preferences WHERE id=1').get()?.data);
 const targetDevices=new Map(currentDevices.map(row=>[deviceKey(row),string(row.id)]));
 const scopedDevices=new Set(currentDevices.filter(row=>inScope(row,body.groups)).map(row=>row.id));
 const targetChannels=new Map(rows(db,'logical_channels').map(row=>[channelKey(row),string(row.id)]));
 const deviceIds=new Map<string,string>(),channelIds=new Map<string,string>();
 const remap=(map:Map<string,string>,id:unknown)=>map.get(string(id))??string(id);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; BEGIN IMMEDIATE;');
 try{
  if(mode==='replace'){
   for(const table of [...tables].reverse()){
    if(!include.has(table))continue;
    // Keep live local-only backup bookkeeping and password; imported scheduler is saved below with a blank destination.
    if(table==='fire_settings'){db.exec("DELETE FROM fire_settings WHERE key IN ('lastTab','fullscreenFit114','ptzCollapsed114','aiCamera114','viewerBounds114','wall115-lan','wall115-nvr','temp115','quickHide116','overlayNames117','locations120','aiProfiles120')");continue;}
    // Remove stale rows after upserts. IDs shared with unselected groups retain their relationships.
    if(shared.has(table))continue;
    db.exec('DELETE FROM '+table);
   }
  }
  if(mode==='replace'&&include.has('channel_links')){
   const remove=db.prepare('DELETE FROM channel_links WHERE secondary=?');
   for(const row of rows(db,'logical_channels'))if(scopedDevices.has(row.device_id))remove.run(row.id);
  }
  if(include.has('telegram_settings'))db.exec('DELETE FROM notification_queue;');
  for(const table of tables){
   if(!include.has(table))continue;
   for(const entry of body.rows[table]||[]){
    const row={...entry};
    if(table==='physical_devices'){
     const profile=data(row.config);
     if(!uuid.test(string(row.id))||!privateIP(string(profile.ip)))throw Error('Bản sao chứa địa chỉ nằm ngoài mạng LAN hoặc ID thiết bị không hợp lệ.');
     const normal=cameraInput({...profile,id:'',name:'Thiết bị FIRE',channel:1,mainPath:'/fire-validation',password:''} as CameraInput);
     row.config=JSON.stringify(physical(normal));
     const key=deviceKey(row),id=targetDevices.get(key)||string(row.id);
     deviceIds.set(string(row.id),id);targetDevices.set(key,id);row.id=id;
     if(mode==='merge'&&!bytes(row.secret).length){
      row.secret=db.prepare('SELECT secret FROM physical_devices WHERE id=?').get(id)?.secret??Buffer.alloc(0);
     }
    }
    if(table==='logical_channels'){
     row.device_id=remap(deviceIds,row.device_id);
     const device=db.prepare('SELECT config FROM physical_devices WHERE id=?').get(row.device_id);
     if(!uuid.test(string(row.id))||!device)throw Error(portableError);
     const channel=data(row.data);
     const clean=cameraInput({...channel,...data(device.config),id:string(row.id),password:''} as CameraInput);
     const {id:channelId,name,protocol,channel:number,sourceId,mainPath,subPath,mode,start,end,fit,crop,lensCrop,hidden,quality,sdUnavailable,aspect,fitExplicit,recordEnabled,still}=clean;
     row.data=JSON.stringify({id:channelId,name,protocol,channel:number,sourceId,mainPath,subPath,mode,start,end,fit,crop,lensCrop,hidden,quality,sdUnavailable,aspect,fitExplicit,recordEnabled,still});
     const key=channelKey(row),id=targetChannels.get(key)||string(row.id);
     channelIds.set(string(row.id),id);targetChannels.set(key,id);row.id=id;row.data=JSON.stringify({...data(row.data),id});
    }
    if(table==='nvr_devices')row.id=remap(deviceIds,row.id);
    if(table==='nvr_removed')row.nvr_id=remap(deviceIds,row.nvr_id);
    for(const key of ['channel_id','camera_id','cameraId','secondary','primary_id'])if(Object.hasOwn(row,key))row[key]=remap(channelIds,row[key]);
    if(table==='channel_links'&&row.primary_id===row.secondary)continue;
    if(table==='view_layouts'){
     const view=data(row.data);
     if(Array.isArray(view.slots)){
      const incoming=view.slots.map(id=>id===null||id===''?id:remap(channelIds,id));
      if(mode==='merge'){
       const prev=data(db.prepare('SELECT data FROM view_layouts WHERE scope=?').get(row.scope)?.data);
       if(Array.isArray(prev.slots))for(const id of prev.slots)if(id&& !incoming.includes(id))incoming.push(id);
      }
      row.data=JSON.stringify({...view,slots:incoming});
     }
    }
    if(table==='channel_controls'){
     const pref=data(row.preferences);delete pref.microphone;delete pref.speaker;delete pref.micId;delete pref.speakerId;delete pref.mic;delete pref.output;
     row.preferences=JSON.stringify({...pref,listening:false});
    }
    if(table==='preferences'){
     const prefs=data(row.data);
     // A path that happens to exist on a different machine can belong to unrelated data.
     row.data=JSON.stringify({...prefs,root:mode==='merge'?string(hardware.root):'',login:hardware.login===true});
    }
    if(table==='gemini_settings')row.data=JSON.stringify(hybridSettings({...data(row.data),enabled:false}));
    if(table==='gemini_camera'&&!db.prepare('SELECT 1 FROM logical_channels WHERE id=?').get(row.camera_id))continue;
    if(table==='resolution_profiles'||table==='resolution_catalogs'){
     const camera=db.prepare("SELECT l.id,l.device_id,l.data,d.config,d.revision FROM logical_channels l JOIN physical_devices d ON d.id=l.device_id WHERE l.id=?").get(row.camera_id);
     if(!camera)continue;
     row.fingerprint=resolutionIdentity({...data(camera.config),...data(camera.data),id:string(camera.id),deviceId:string(camera.device_id),revision:Number(camera.revision)} as CameraInput);
     if(table==='resolution_profiles'){
      const profile=data(row.data);
      if(profile.id!==row.profile||!Number.isInteger(profile.width)||!Number.isInteger(profile.height)||Number(profile.width)<16||Number(profile.height)<16||
       Number(profile.width)>16384||Number(profile.height)>16384)continue;
     }else if(!Array.isArray(JSON.parse(string(row.data))))continue;
    }
    if(table==='telegram_settings'){
     const prefs=data(row.data);
     row.data=JSON.stringify({...prefs,enabled:false,needsActivation:prefs.enabled===true||prefs.needsActivation===true});
    }
    if(table==='fire_settings'){
     if(row.key==='backup')row.secret=Buffer.alloc(0);
     else if(!['lastTab','fullscreenFit114','ptzCollapsed114','aiCamera114','viewerBounds114','wall115-lan','wall115-nvr','temp115','quickHide116','overlayNames117'].includes(string(row.key)))continue;
     if(row.key==='aiCamera114')row.data=JSON.stringify(remap(channelIds,JSON.parse(string(row.data))));
    }
    if(table==='recordings'||table==='event_media'){
     const file=media.get(table+':'+row.id);
     if(!file)continue;
     row.path=file.path;row.root=file.root;
     if(table==='recordings')row.fileBirth=file.birth;
    }
    if(['channel_controls','favorite_scenes','channel_links'].includes(table)&&
       [row.channel_id,row.secondary,row.primary_id].some(id=>id!==undefined&&!db.prepare('SELECT 1 FROM logical_channels WHERE id=?').get(id)))continue;
    if(table==='event_clip_links'&&(!db.prepare('SELECT 1 FROM events WHERE id=?').get(row.eventId)||
      !db.prepare('SELECT 1 FROM event_media WHERE id=?').get(row.assetId)))continue;
    upsert(db,table,row);
   }
  }
  if(mode==='replace'&&include.has('physical_devices')){
   const removed=db.prepare('DELETE FROM logical_channels WHERE id=?');
   const active=new Set(channelIds.values());
   for(const row of rows(db,'logical_channels'))if(scopedDevices.has(row.device_id)&&!active.has(string(row.id)))removed.run(row.id);
   const prune=db.prepare('DELETE FROM physical_devices WHERE id=? AND NOT EXISTS(SELECT 1 FROM logical_channels WHERE device_id=?) AND NOT EXISTS(SELECT 1 FROM nvr_devices WHERE id=?)');
   const activeDevices=new Set(deviceIds.values());
   for(const row of currentDevices)if(scopedDevices.has(row.id)&&!activeDevices.has(string(row.id)))prune.run(row.id,row.id,row.id);
  }
  if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Không thể khôi phục vì có liên kết camera không hợp lệ.');
  db.exec('COMMIT');
 }catch(error){db.exec('ROLLBACK');throw error;}
}
