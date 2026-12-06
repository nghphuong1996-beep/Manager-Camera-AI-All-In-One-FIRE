import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, net, powerSaveBlocker, protocol, session, shell, Tray, safeStorage } from 'electron';
import { copyFile, readFile, stat, writeFile, unlink } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join, resolve, sep, isAbsolute, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { cameraInput, CameraInput, layouts, limitInt, Quality, validQuality, Settings, Crop, physicalKeys, LayoutSort, ViewScope } from './model';
import { discover, lan, onvif, onvifIdentity, sourceProfiles } from './onvif';
import { Store } from './store';
import { Media, run } from './media';
import { managedClip, Recorder } from './recorder';
import { AiConfig,SecuritySettings,SecurityStore } from './security-store';
import { Security,safeAsset } from './security';
import { Telegram } from './telegram';
import {shouldResetTelegramPairing} from './telegram-identity';
import { DataHome,dataHome,databaseName,verifyDatabase } from './data-home';
import { NvrScanner,ScanRequest } from './nvr';
import { Control } from './control';
import {seedReviewedPtz} from './ptz114';
import { randomUUID } from 'node:crypto';
import {Archive} from './archive113';
import {ResolutionManager} from './resolution117';
import {HybridAi,type CameraGrant} from './gemini115';
import { PortableBackup,RestoreMode } from './portable-backup';
import { defaultBackup,migrate112,readFire,writeFire } from './settings112';

import { diagnoseVpn,vpnAdapters } from './vpn121';
import {ImouMcp} from './imou122';
import type {Region} from './imou-oauth122';
import {remoteDiagnostics,tailscaleStatus} from './vpn122';
import { editLocations, locations, remoteOrigin, saveRemoteOrigin, setSmartProfile, smartProfile } from './catalog120';

const title = 'Manager Camera AI All In One FIRE';
const legacyName='IMOU Camera Manager FIRE';
app.setName(title);
app.setAppUserModelId('vn.local.imou-camera-manager-fire');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('allow-loopback-in-peer-connection');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-features','MediaRouter,OptimizationGuideModelDownloading,AutofillServerCommunication,WebRtcHideLocalIpsWithMdns');
protocol.registerSchemesAsPrivileged([{scheme:'app',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true,codeCache:true}}]);

let window: BrowserWindow;
let store: Store, media: Media, recorder: Recorder, tray: Tray;
let closing = false, quitReady = false;
let smart:Security,secure:SecurityStore,telegram:Telegram,hybrid:HybridAi,resolutions:ResolutionManager,control:Control,nvrScanner:NvrScanner,sleepBlock:number|undefined;
let migrationStatus={imported:false,restored:false,restoreError:'',addedSecond:false};
let resetPending=false;
let portable:PortableBackup;
let archive:Archive;
let imou:ImouMcp;
type ViewerPick=Awaited<ReturnType<Archive['item']>>;
const viewers=new Map<number,{window:BrowserWindow;pick:ViewerPick;siblings:string[]}>();
let currentViewer:number|undefined;
let restore:Awaited<ReturnType<PortableBackup['prepare']>>|undefined;
let backupSelection='',destination='';
const persistentOps=new Set(['telegramApplyAll','aiApplyBasic','save','cameraDisplay','recordSchedule','recordPolicy','settings','securitySettings','saveAi','telegramSave','telegramVerify','telegramPrefs112',
 'telegramRevoke','controlPrefs','listenSave','sceneSave','sceneRemove','sceneOrder','lastTab','gridSize','resolutionBulk117','overlayNames117','wall','view','nvrFilter','quality','nvrCommit','wallPrefs115','quickHide116','recordBulk115','tempPrefs115','geminiSave115','geminiAllow115','geminiDelete115',
 'nvrRemoveChannel','removePhysical','remove','link','hide','backupConfigure','eyesCommit','split']);
const cameraCreatingOps=new Set(['save','nvrCommit','split']);
const tabIds=['live','devices','recording','playback','settings','ai','telegram','vpn'];
function applyAwake() {
  const keep=secure.settings().keepAwake;
  if(keep&&sleepBlock===undefined)sleepBlock=powerSaveBlocker.start('prevent-app-suspension');
  if(!keep&&sleepBlock!==undefined){powerSaveBlocker.stop(sleepBlock);sleepBlock=undefined;}
}
const testMode = !app.isPackaged && process.env.FIRE_LOCAL_FIXTURE === '1' && app.commandLine.hasSwitch('user-data-dir');
const dataOverride = app.commandLine.getSwitchValue('user-data-dir');
const defaultHome=dataHome(app.getPath('appData'),process.env.LOCALAPPDATA);
const data=new DataHome(dataOverride&&isAbsolute(dataOverride)?dataOverride:defaultHome,
 dataOverride?[]:[join(app.getPath('appData'),legacyName,databaseName)]);
app.setPath('userData',data.root);
const devRoot = join(__dirname,'..','..');
const runtime = app.isPackaged ? join(process.resourcesPath,'runtime') : join(devRoot,'runtime');
const icon = app.isPackaged ? join(process.resourcesPath,'fire.ico') : join(devRoot,'assets','fire.ico');
const ui = join(__dirname,'..','ui');

function bringForward() {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

async function responseFor(request: Request) {
  const url = new URL(request.url);
  if (url.host !== 'fire' || !['GET','HEAD'].includes(request.method)) return new Response(null,{status:404});
  if(url.pathname.startsWith('/archive-progress/')){
    const video=archive.stream(url.pathname.slice('/archive-progress/'.length),request.signal);
    if(!video)return new Response(null,{status:404});
    const headers={'Content-Type':'video/mp4','Cache-Control':'no-store','Accept-Ranges':'none'};
    if(request.method==='HEAD')return new Response(null,{headers});
    return new Response(Readable.toWeb(Readable.from(video)) as ReadableStream,{headers});
  }
  if (url.pathname.startsWith('/clips/')||url.pathname.startsWith('/events/media/')||url.pathname.startsWith('/archive-cache/')) {
    const isEvent=url.pathname.startsWith('/events/media/');
    const asset=isEvent?secure.media(url.pathname.slice('/events/media/'.length)):undefined;
    const clip=isEvent?undefined:store.clip(url.pathname.slice('/clips/'.length));
    const cached=url.pathname.startsWith('/archive-cache/')?await archive.file(url.pathname.slice('/archive-cache/'.length)):undefined;
    const file=asset?.path||clip?.path||cached?.path;
    if(!file)return new Response(null,{status:404});
    try {
      const size=cached?.size??(asset?await safeAsset(asset):await managedClip(clip!)).size;
      if(size<1)return new Response(null,{status:404});
      let start=0,end=size-1;
      const requested=request.headers.get('range');
      if(requested) {
        const range=/^bytes=(\d*)-(\d*)$/.exec(requested);
        if(!range||!(range[1]||range[2]))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
        start=range[1]?Number(range[1]):Math.max(0,size-Number(range[2]));
        if(range[1]&&range[2])end=Math.min(end,Number(range[2]));
        if(start>end||start<0||!Number.isSafeInteger(start))return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}});
      }
      const headers:Record<string,string>={'Content-Type':asset?.type==='jpg'||cached&&url.pathname.endsWith('.jpg')?'image/jpeg':'video/mp4','Accept-Ranges':'bytes',
        'Content-Length':String(end-start+1),'Cache-Control':'no-store'};
      if(requested)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
      const body=request.method==='HEAD'?null:Readable.toWeb(createReadStream(file,{start,end})) as ReadableStream;
      return new Response(body,{status:requested?206:200,headers});
    }catch{return new Response(null,{status:404});}
  }
  try {
    const path=resolve(ui,'.'+decodeURIComponent(['/','/viewer'].includes(url.pathname) ? '/index.html' : url.pathname));
    if (!path.startsWith(ui+sep)) return new Response(null,{status:404});
    return await net.fetch(pathToFileURL(path).href,{method:request.method});
  } catch {return new Response(null,{status:404});}
}

function credentials(raw:CameraInput) {
  const camera=cameraInput(raw,testMode);
  const saved=camera.id?store.camera(camera.id):undefined;
  camera.deviceId=saved?.deviceId||camera.deviceId;
  if (!camera.password && camera.deviceId) camera.password=store.password(camera.deviceId);
  return camera;
}
const lensProofs=new Map<string,{expires:number;key:string}>();
const checked=new Map<string,{expires:number;ptz:boolean;values:string;ok:boolean}>();
const probeKey=(input:CameraInput)=>JSON.stringify([...physicalKeys.map(key=>input[key]),input.protocol,input.channel,input.sourceId,input.mainPath,input.subPath]);
const handlers: Record<string,(...values:any[]) => unknown> = {
  performanceState:()=>app.getAppMetrics().map(m=>({type:m.type,cpu:m.cpu.percentCPUUsage,workingSetKb:m.memory.workingSetSize})),
  state:()=>({cameras:store.cameras(),settings:store.settings(),lan:lan(),wall:store.viewLayout('lan'),walls:{lan:store.viewLayout('lan'),nvr:store.viewLayout('nvr')},lastView:store.lastView(),nvrs:store.nvrs(),version:app.getVersion()}),
  view:(scope:ViewScope)=>store.setLastView(scope==='nvr'?'nvr':'lan'),
  gridSize:(scope:ViewScope,size:number)=>{
    const key=scope==='nvr'?'nvr':'lan';
    if(!layouts.includes(size))throw Error('Bố cục không hợp lệ.');
    return store.setViewLayout(key,{...store.viewLayout(key),size});
  },
  nvrFilter:(id:string)=>store.setViewLayout('nvr',{...store.viewLayout('nvr'),filter:id}),
  quality:(id:string,q:Quality)=>{if(validQuality(q))store.setQuality(id,q);},
  resolutionState117:(id?:string)=>resolutions.state(typeof id==='string'?id:''),
  resolutionScan117:(ids:string[])=>resolutions.queue(ids),
  resolutionBulk117:(ids:string[],q:string)=>resolutions.apply(ids,q),
  resolutionFrame117:(id:string,q:Quality,width:number,height:number,variant:number)=>resolutions.observe(id,q,width,height,resolutions.variant(id,q,variant)),
  resolutionInactive117:(id:string)=>resolutions.inactive(id),
  overlayNames117:(raw?:{normal:boolean;fullscreen:boolean;size:number;opacity:number})=>{
   const defaults={normal:true,fullscreen:true,size:14,opacity:55};
   if(raw&&[raw.size,raw.opacity].every(Number.isFinite)){
    writeFire(store.db,'overlayNames117',{normal:raw.normal!==false,fullscreen:raw.fullscreen!==false,
     size:Math.max(10,Math.min(22,Math.round(raw.size))),opacity:Math.max(0,Math.min(90,Math.round(raw.opacity)))});
   }
   return readFire(store.db,'overlayNames117',defaults);
  },
  quickHide116:(seconds?:number)=>{
   if(typeof seconds==='number'&&[2,3,5,8].includes(seconds))writeFire(store.db,'quickHide116',seconds);
   return readFire(store.db,'quickHide116',3);
  },
  wallPrefs115:(scope:string,mode?:string,fit?:string)=>{
   if(scope!=='lan'&&scope!=='nvr')throw Error('Chọn nguồn LAN hoặc NVR.');
   const key='wall115-'+scope;
   if(mode&&fit&&['auto','equal','mixed','priority','four','thirteen'].includes(mode)&&['contain','cover','stretch'].includes(fit))writeFire(store.db,key,{mode,fit});
   return readFire(store.db,key,{mode:'auto',fit:'contain'});
  },
  reconnect:(id:string)=>{
    const camera=store.camera(id);
    if(!camera)throw Error('Không tìm thấy kênh.');
    control.invalidate(id);media.allowAuth({...camera,password:''});media.clear(id);smart.configChanged(id);
  },
  reconnectNvr:(id:string)=>{
    for(const c of store.cameras().filter(camera=>camera.deviceId===id)){
      control.invalidate(c.id);media.allowAuth({...c,password:''});media.clear(c.id);smart.configChanged(c.id);
    }
  },
  nvrBegin:(raw:CameraInput,request:ScanRequest)=>{
    const input=cameraInput({...raw,source:'nvr'},testMode);
    const found=store.nvr(input.deviceId||'')||store.nvrs().find(n=>n.ip===input.ip&&n.rtspPort===input.rtspPort&&n.username===input.username);
    if(found)input.deviceId=found.id;
    return nvrScanner.begin(credentials(input),request,!!raw.password);
  },
  nvrStatus:(id:string)=>nvrScanner.status(id),
  nvrPreview:(id:string,channel:number)=>nvrScanner.preview(id,channel),
  nvrCancel:(id:string)=>nvrScanner.cancel(id),
  nvrCommit:(id:string,channels:number[],restore:boolean,remote?:unknown)=>{
    const origin=remoteOrigin(store.db,remote);
    const before=origin?new Set(store.cameras().map(camera=>camera.id)):undefined;
    const result=nvrScanner.commit(id,channels,restore===true);
    if(result.changed)for(const c of store.cameras().filter(channel=>channel.deviceId===result.id)){
      control.invalidate(c.id);media.clear(c.id);recorder.reset(c.id,true);smart.configChanged(c.id);
    }
    if(origin&&before)saveRemoteOrigin(store.db,store.cameras().filter(c=>c.deviceId===result.id&&!before.has(c.id)).map(c=>c.id),origin);
    return result;
  },
  hide:(id:string,value:boolean)=>store.setHidden(id,value===true),
  link:(id:string,primary:string)=>{store.link(id,primary);control.invalidate(id);recorder.reset(id);smart.configChanged(id);},
  links:()=>Object.fromEntries(store.cameras().flatMap(c=>store.linked(c.id)?[[c.id,store.linked(c.id)]]:[])),
  preferences112:()=>{const tab=readFire<string>(store.db,'lastTab','live');return {tab:tab==='cloud'?'vpn':tab};},
  lastTab:(tab:string)=>{if(tabIds.includes(tab))writeFire(store.db,'lastTab',tab);},
  backupState:()=>({...portable.status(),lastSaved:readFire(store.db,'lastSaved',0),lastManual:readFire(store.db,'lastManualBackup',0)}),
  backupEstimate:(mode:string,groups:string[])=>portable.estimate(mode,groups),
  backupCancel:()=>portable.cancel(),
  backupFolder:async()=>{
   const picked=await dialog.showOpenDialog(window,{title:'Chọn thư mục sao lưu hoặc lưu video khôi phục',properties:['openDirectory','createDirectory']});
   if(picked.canceled||!picked.filePaths[0])return '';
   destination=picked.filePaths[0];return destination;
  },
  backupConfigure:(options:Partial<typeof defaultBackup>,password?:string)=>{
   const current=portable.status().prefs.folder;
   if(options.folder&&options.folder!==current&&options.folder!==destination)throw Error('Hãy chọn thư mục bằng hộp thoại Windows.');
   return portable.configure(options,password);
  },
  backupExport:async(password:string,mode:string,groups:string[])=>{
   const target=await dialog.showSaveDialog(window,{title:'Tạo bản sao lưu FIRE mã hóa',defaultPath:'FIRE-'+new Date().toISOString().slice(0,10)+'-'+randomUUID().slice(0,8)+'.firebackup',filters:[{name:'FIRE Backup',extensions:['firebackup']}]});
   if(target.canceled||!target.filePath)return null;
   const result=await portable.export(target.filePath,password,mode,groups);
   writeFire(store.db,'lastManualBackup',Date.now());return result;
  },
  backupChoose:async()=>{
   const selected=await dialog.showOpenDialog(window,{title:'Mở bản sao lưu FIRE',properties:['openFile'],filters:[{name:'FIRE Backup',extensions:['firebackup']}]});
   backupSelection=selected.canceled?'':selected.filePaths[0]||'';
   return backupSelection?basename(backupSelection):'';
  },
  backupInspect:(password:string)=>{if(!backupSelection)throw Error('Chọn bản sao lưu trước.');return portable.inspect(backupSelection,password);},
  backupRestore:async(password:string,mode:RestoreMode,groups:string[],folder:string)=>{
   if(resetPending||!backupSelection)throw Error('Chọn bản sao lưu hoặc chờ khởi động lại hoàn tất.');
   if(folder&&folder!==destination)throw Error('Hãy chọn thư mục bằng hộp thoại Windows.');
   const prompt=await dialog.showMessageBox(window,{type:'warning',title:'Khôi phục bản sao lưu FIRE',
    message:mode==='replace'?'Thay dữ liệu trong các nhóm đã chọn?':'Hợp nhất dữ liệu trong các nhóm đã chọn?',
    detail:'FIRE sẽ sao lưu cơ sở dữ liệu đích, kết thúc các phiên ghi và khởi động lại. Telegram nhập từ bản sao sẽ chờ kích hoạt.',
    buttons:['Hủy','Sao lưu và khôi phục'],defaultId:0,cancelId:0});
   if(prompt.response!==1)return false;
   if(resetPending)throw Error('Đang chuẩn bị khởi động lại.');
   resetPending=true;
   try {restore=await portable.prepare(backupSelection,password,mode,groups,folder);app.quit();return true;}
   catch(error){resetPending=false;throw error;}
  },
  dataInfo:async()=>({path:data.root,backups:await data.listing(),schema:Number(store.db.prepare('PRAGMA user_version').get()?.user_version),migration:migrationStatus}),
  dataOpen:async()=>{const error=await shell.openPath(data.root);if(error)throw Error('Không thể mở thư mục dữ liệu.');},
  dataBackup:()=>data.snapshot(store.db),
  dataCheck:()=>({schema:verifyDatabase(store.db),ok:true}),
  dataExport:async()=>{
   const chosen=await dialog.showSaveDialog(window,{title:'Xuất cấu hình và chỉ mục mã hóa',defaultPath:'FIRE-cau-hinh-'+Date.now()+'.sqlite',filters:[{name:'SQLite',extensions:['sqlite']}]});
   if(chosen.filePath&&!chosen.canceled){await data.export(store.db,chosen.filePath);return true;}return false;
  },
  dataRestore:async(name?:string)=>{
   if(resetPending)throw Error('Đang chuẩn bị khởi động lại.');
   let filename=name||'';
   if(!filename){
    const selected=await dialog.showOpenDialog(window,{title:'Nhập bản cấu hình SQLite',properties:['openFile'],filters:[{name:'SQLite',extensions:['sqlite','db']}]});
    if(selected.canceled||!selected.filePaths[0])return false;
    filename=selected.filePaths[0];
   }
   const prompt=await dialog.showMessageBox(window,{type:'warning',title:'Khôi phục dữ liệu FIRE',message:'Thay cấu hình và chỉ mục hiện tại bằng bản sao đã chọn?',
    detail:'Ứng dụng sẽ tạo thêm bản sao hiện tại, kết thúc luồng ghi và khởi động lại. Các tệp video trên ổ lưu được giữ nguyên.',
    buttons:['Hủy','Sao lưu và khôi phục'],defaultId:0,cancelId:0});
   if(prompt.response!==1)return false;
   await data.queueRestore(filename,!name);
   resetPending=true;
   app.relaunch();setImmediate(()=>app.quit());
   return true;
  },
  livePrefs114:()=>({fit:readFire(store.db,'fullscreenFit114','cover'),collapsed:readFire(store.db,'ptzCollapsed114',false),aiCamera:readFire(store.db,'aiCamera114','')}),
  liveFit114:(fit:string)=>{if(fit==='cover'||fit==='contain')writeFire(store.db,'fullscreenFit114',fit);},
  ptzCollapse114:(collapsed:boolean)=>writeFire(store.db,'ptzCollapsed114',collapsed===true),
  aiLive114:(id:string)=>smart.preview(id),
  cameraThumbnails:(ids:unknown)=>smart.cameraThumbnails(ids),
  cameraThumbFrame:(id:string,jpeg:string,identity:string)=>smart.acceptDecodedThumbnail(id,jpeg,identity),
  locations120:()=>locations(store.db),
  location120:(action:string,value:string,site:string)=>editLocations(store.db,action,value,site,id=>!!store.camera(id)),
  aiProfile120:(id:string,profile?:Parameters<typeof setSmartProfile>[2],all?:boolean)=>{
   if(!store.camera(id))throw Error('Không tìm thấy camera.');
   if(profile)setSmartProfile(store.db,all===true?store.cameras().map(c=>c.id):[id],profile);
   return smartProfile(store.db,id);
  },
  aiFeedback120:(id:string)=>{
   if(!store.camera(id))throw Error('Không tìm thấy camera.');
   return store.db.prepare(
    `SELECT kind,COALESCE(NULLIF(state,''),'pending') AS feedback,
     CASE WHEN CAST(strftime('%H',start/1000,'unixepoch','localtime') AS INTEGER) BETWEEN 6 AND 17 THEN 'day' ELSE 'night' END AS period,
     COUNT(*) AS total FROM events WHERE cameraId=? AND start>=? GROUP BY kind,feedback,period ORDER BY total DESC`
   ).all(id,Date.now()-30*86400000);
  },
  imouStatus122:()=>imou.status(),
  imouLogin122:(region:Region)=>imou.login(region),
  imouCancel122:()=>imou.cancel(),
  imouScan122:()=>imou.scan(),
  imouSave122:(values:unknown)=>imou.saveChannels(values,id=>locations(store.db).sites.some(site=>site.id===id)),
  imouRemove122:(id:string)=>imou.unassign(id),
  imouLogout122:()=>imou.logout(),
  imouInspect122:(id:string,action:'snapshot'|'motion'|'events')=>imou.inspect(id,action),
  imouLink122:async (id:string,cameraId:string)=>{
   const channel=imou.channel(id);
   if(!channel||channel.channel===null)throw Error('Imou chưa cung cấp mã kênh cần thiết để xác minh.');
   const camera=store.device(cameraId);
   if(camera.source!=='camera'||camera.lensCrop||camera.channel!==1)throw Error('Cần xác minh định danh kênh từ hãng trước khi ghép đầu ghi, kênh nhiều mắt hoặc kênh ảo.');
   const [identity,device]=await Promise.all([onvifIdentity(camera),onvif(camera,false)]);
   const profiles=sourceProfiles(camera,device);
   if(!identity.serial||device.sources.length!==1||!profiles.length||profiles.some(profile=>profile.sourceId!==device.sources[0].id))
    throw Error('ONVIF chưa xác minh được serial và một nguồn video vật lý.');
   return imou.bind(id,cameraId,{serial:identity.serial,channel:camera.channel,single:true});
  },
  vpnCopy122:(id:string)=>{
   const commands={tailscaleStatus:'tailscale status --json',windowsRoute:'route print -4'};
   if(!Object.hasOwn(commands,id))throw Error('Lệnh chẩn đoán không hợp lệ.');
   clipboard.writeText(commands[id as keyof typeof commands]);
  },
  vpnStatus121:()=>vpnAdapters(),
  vpnStatus122:()=>tailscaleStatus(),
  vpnTest122:(ip:string,port:number,onvifPort?:number,cidr?:string)=>remoteDiagnostics(ip,port,onvifPort,cidr),
  vpnTest121:(ip:string,port:number)=>diagnoseVpn(ip,port),
  vpnOpen121:(page:string)=>{
   const urls={windows:'ms-settings:network-vpn',local:'https://tailscale.com/download/windows',subnet:'https://tailscale.com/docs/features/subnet-routers',wireguard:'https://www.wireguard.com/install/',wgGuide:'https://www.wireguard.com/quickstart/',
    tailscaleAdmin:'https://login.tailscale.com/admin/machines',tailscaleCli:'https://tailscale.com/docs/reference/tailscale-cli',
    imou:'https://open.imoulife.com/book/07-solutions/02.ai-assistant-mcp.html',ezviz:'https://isgpopen.ezvizlife.com/developer'};
   const url=Object.hasOwn(urls,page)?urls[page as keyof typeof urls]:undefined;
   if(!url)throw Error('Đường dẫn VPN không hợp lệ.');
   return shell.openExternal(url);
  },

  aiFalse114:(id:string)=>secure.db.prepare("SELECT id,name,kind,start,data FROM events WHERE cameraId=? AND state='Báo động nhầm' ORDER BY start DESC LIMIT 50").all(id),
  aiCamera114:(id:string)=>{if(store.camera(id))writeFire(store.db,'aiCamera114',id);},
  copyPtzDiagnostic:(id:string)=>{
   const state=control.read(id);
   if(state.capabilities.diagnostic)clipboard.writeText('FIRE · PTZ '+state.preferences.protocol+'\n'+state.capabilities.diagnostic);
  },
  controlState:(id:string)=>control.read(id),
  controlInspect:(id:string)=>control.inspect(id),
  controlPrefs:(id:string,value:Parameters<Control['savePrefs']>[1])=>control.savePrefs(id,value),
  listenSettings:(id:string)=>{
   const {volume,speaker,listening}=control.prefs(id);return {volume,speaker,listening};
  },
  listenSave:(id:string,on:boolean)=>{control.savePrefs(id,{listening:on===true});},
  ptzHold:(id:string,x:number,y:number,z:number,speed:number)=>control.hold(id,x,y,z,speed),
  ptzTest115:(id:string)=>control.testMove(id),
  ptzTouch:(id:string)=>control.touch(id),
  ptzEnd:(id?:string)=>control.end(id),
  controlClose:(id:string)=>control.panelClosed(id),
  sceneSave:(id:string,name:string,thumb?:string,key?:string)=>control.saveScene(id,name,thumb,key),
  sceneRename:(id:string,key:string,name:string)=>control.rename(id,key,name),
  sceneZones:(id:string,key:string)=>control.zones(id,key,secure.ai(id).zones),
  sceneRemove:(id:string,key:string,hardware:boolean)=>control.remove(id,key,hardware===true),
  sceneOrder:(id:string,keys:string[])=>control.order(id,keys),
  sceneSync:(id:string)=>control.sync(id),
  sceneGo:(id:string,key:string)=>control.go(id,key),
  sceneHome:(id:string)=>control.home(id),
  patrol:(id:string,action:string)=>control.patrol(id,action),
  talkStart:(id:string)=>control.talk(id),
  talkTouch:(id:string)=>control.touchTalk(id),
  micTest:(id:string)=>control.testMic(id),
  talkStop:()=>control.stopTalk(),
  network:()=>lan(),
  discover:(address:string)=>discover(address),
  probe:async(raw:CameraInput)=>{
    const c=credentials(raw);
    const saved=c.id?store.camera(c.id):undefined;
    const result=await media.test(c,!!saved&&!raw.password&&probeKey(c)===probeKey({...saved,password:'' }));
    if (c.id && !raw.password && probeKey(c)===probeKey({...store.camera(c.id),password:''} as CameraInput)) {
      if (result.hd.ok||result.sd.ok) store.setPtz(c.id,result.ptz);
    }
    // Store only a short-lived comparison result, never a password or RTSP URI.
    checked.set(c.id,{expires:Date.now()+90000,ptz:result.ptz,values:probeKey(c),ok:result.hd.ok||result.sd.ok});
    return result;
  },
  lensImages:async(raw:CameraInput,parentId:string)=>{
    const original=store.device(parentId),next=credentials(raw);
    if(!raw.deviceId||original.deviceId!==raw.deviceId)throw Error('Hai kênh cần cùng thiết bị gốc.');
    const samples=await Promise.all([media.preview(original),media.preview(next)]);
    if(samples[0]===samples[1])throw Error('Hai ảnh trả về trùng nhau. Kiểm tra lại kênh hoặc nguồn.');
    return samples;
  },
  eyesProbe:async(id:string)=>{
    const original=store.device(id);
    if(original.brand!=='ezviz'||original.source!=='camera'||!original.password)throw Error('Cần camera EZVIZ trực tiếp có mật khẩu.');
    const images=await Promise.all([1,2].map(channel=>media.preview({...original,channel,protocol:'rtsp',sourceId:'',mainPath:'/ch'+channel+'/main'})));
    if(images[0]===images[1])throw Error('Hai khung trả về giống nhau. Không tách tự động.');
    lensProofs.set(id,{expires:Date.now()+120000,key:probeKey(original)});
    return images;
  },
  eyesCommit:(id:string,eye:1|2,confirmed:boolean)=>{
    const proof=lensProofs.get(id),original=store.device(id);
    if(!confirmed||!proof||proof.expires<Date.now()||proof.key!==probeKey(original)||eye!==1&&eye!==2)throw Error('Xem và xác nhận hai khung trước khi lưu.');
    lensProofs.delete(id);
    const siblings=store.separateEyes(id,eye);
    for(const c of siblings){control.invalidate(c.id);media.clear(c.id);recorder.reset(c.id,true);smart.configChanged(c.id);}
    return siblings;
  },
  save:(raw:CameraInput&{gridPosition?:number;confirmedDistinct?:boolean;remote?:unknown})=>{
    const origin=remoteOrigin(store.db,raw.remote);
    const c=cameraInput(raw,testMode);
    const previous=c.id?store.camera(c.id):undefined;
    const proof=checked.get(c.id);
    if(!c.id&&c.deviceId&&!c.lensCrop&&(!raw.confirmedDistinct||!proof?.ok||proof.expires<Date.now()||proof.values!==probeKey(c)))
      throw Error('Kiểm tra được video và xác nhận hai hình khác nhau trước khi lưu mắt riêng.');
    if(proof&&proof.expires>Date.now()&&proof.values===probeKey(c)) c.ptz=proof.ptz;
    checked.delete(c.id);
    const saved=store.save(c);
    if(origin)saveRemoteOrigin(store.db,[saved.id],origin);
    if (previous) {
      const connectionChanged=probeKey({...previous,password:''})!==probeKey({...saved,password:''})||previous.revision!==saved.revision||previous.deviceId!==saved.deviceId;
      if (connectionChanged) {
        media.allowAuth({...previous,password:''});
        media.allowAuth({...saved,password:''});media.clear(saved.id);control.invalidate(saved.id);
      }
      if (connectionChanged || JSON.stringify(previous.lensCrop)!==JSON.stringify(saved.lensCrop)) recorder.reset(saved.id,true);
      if(connectionChanged||previous.mode!==saved.mode||JSON.stringify(previous.lensCrop)!==JSON.stringify(saved.lensCrop))smart.configChanged(saved.id);
    }
    if(!previous&&saved.hasPassword)void control.inspect(saved.id).catch(()=>{});
    if(Number.isInteger(raw.gridPosition)&&raw.gridPosition!>0&&raw.gridPosition!<=4096){
      const scope=saved.source==='nvr'?'nvr':'lan',wall=store.viewLayout(scope),from=wall.slots.indexOf(saved.id),target=raw.gridPosition!-1;
      if(!wall.locked&&wall.sort==='manual'&&from>=0&&from!==target){
        const slots=Array.from({length:Math.max(wall.slots.length,target+1)},(_,i)=>wall.slots[i]||null);
        [slots[from],slots[target]]=[slots[target],slots[from]];
        store.setViewLayout(scope,{...wall,slots,undo:wall.slots});
      }
    }
    return saved;
  },
  cameraDisplay:(id:string,input:Pick<CameraInput,'name'|'fit'|'fitExplicit'|'aspect'|'crop'>)=>{
   const old=store.camera(id);
   if(!old)throw Error('Camera không tồn tại.');
   const next=cameraInput({...old,...{name:input.name,fit:input.fit,fitExplicit:input.fitExplicit,aspect:input.aspect,crop:input.crop},password:''},testMode);
   return store.save(next);
  },
  split:(id:string,axis:'vertical'|'horizontal')=>{
    const c=store.camera(id);
    if (!c||c.lensCrop) throw Error('Chọn camera gốc có hình ghép để chia.');
    if (axis!=='vertical'&&axis!=='horizontal') throw Error('Chọn cách chia hình.');
    const left:Crop=axis==='vertical'?{x:0,y:0,w:.5,h:1}:{x:0,y:0,w:1,h:.5};
    const right:Crop=axis==='vertical'?{x:.5,y:0,w:.5,h:1}:{x:0,y:.5,w:1,h:.5};
    const base={...c,password:'',crop:undefined,ptz:false};
    const created=store.split(id,{...base,name:c.name+' - Mắt 1',lensCrop:left},{...base,name:c.name+' - Mắt 2',lensCrop:right,mode:'off'});
    recorder.reset(c.id,true);smart.configChanged(c.id);
    return created;
  },
  remove:(id:string)=>{
    control.invalidate(id);store.remove(id);hybrid.forget(id);recorder.reset(id);smart.configChanged(id);media.clear(id);
  },
  removePhysical:(deviceId:string)=>{
    const channels=store.cameras().filter(camera=>camera.deviceId===deviceId);
    for(const c of channels){hybrid.forget(c.id);control.invalidate(c.id);recorder.reset(c.id);smart.configChanged(c.id);media.clear(c.id);}
    store.removePhysical(deviceId);
  },
  order:(ids:string[])=>store.order(ids),
  wall:(action:string,index?:number,target?:number,sort?:LayoutSort,input:ViewScope='lan')=>{
    const scope=input==='nvr'?'nvr':'lan',value=store.viewLayout(scope);
    if(action==='lock')return store.setViewLayout(scope,{...value,locked:!value.locked});
    if(action==='save')return store.setViewLayout(scope,value);
    if(value.locked)throw Error('Mở khóa bố cục trước khi sắp xếp.');
    if(action==='sort')return store.setViewLayout(scope,{...value,sort:sort||'manual'});
    if(action==='reset')return store.setViewLayout(scope,{...value,slots:store.cameras().filter(c=>(c.source==='nvr')===(scope==='nvr')).map(c=>c.id),sort:'manual',undo:value.slots});
    if(action==='undo')return value.undo?store.setViewLayout(scope,{...value,slots:value.undo,sort:'manual',undo:undefined}):value;
    if(action==='move'&&value.sort==='manual'){
      const from=limitInt(index,0,4095,'Ô nguồn'),to=limitInt(target,0,4095,'Ô đích');
      if(from===to||!value.slots[from])return value;
      const slots=Array.from({length:Math.max(value.slots.length,to+1)},(_,i)=>value.slots[i]||null);
      [slots[from],slots[to]]=[slots[to],slots[from]];
      return store.setViewLayout(scope,{...value,slots,undo:value.slots});
    }
    return value;
  },
  stream:async(id:string,quality:Quality,_only=false,variant=0)=>{
    const camera=store.device(id);
    return (await media.get(camera,quality,resolutions.variant(id,quality,limitInt(variant,0,2,'Profile RTSP')))).ws;
  },
  record: (id:string,enabled:boolean) => recorder.toggle(id,enabled===true),
  ai:(id:string)=>secure.ai(id),
  aiApplyBasic:(id:string)=>{
   if(!store.camera(id))throw Error('Camera không tồn tại.');
   const source=secure.ai(id),db=store.db;
   db.exec('BEGIN IMMEDIATE');
   try{
    for(const c of store.cameras()){
     const current=secure.ai(c.id);
     secure.saveAi(c.id,{...current,sensitivity:source.sensitivity,minArea:source.minArea,minDuration:source.minDuration,
      fps:source.fps,confidence:source.confidence,presence:source.presence,cooldown:source.cooldown,classes:source.classes});
    }
    db.exec('COMMIT');
   }catch(error){db.exec('ROLLBACK');throw error;}
  },
  saveAi:(id:string,value:AiConfig)=>{if(!store.camera(id))throw Error('Camera không tồn tại.');const result=secure.saveAi(id,value);smart.configChanged(id);return result;},
  aiSnapshot115:async(id:string)=>{
   const asset=await smart.snapshot(id);
   if(!asset)return '';
   try{return 'data:image/jpeg;base64,'+(await readFile(asset.path)).toString('base64');}
   finally{await smart.temps.discard(asset).catch(()=>{});}
  },
  security:async()=>{await smart.disk();return {settings:secure.settings(),storage:smart.storageSummary(),telemetry:smart.telemetry};},
  securitySettings:(value:SecuritySettings)=>{const result=secure.setSettings(value);applyAwake();return result;},
  eventList:(from:number,to:number,cameraId='',kind='',falseOnly=false)=>secure.events(from,to,1200,cameraId,kind,falseOnly).map(event=>({...event,recording:smart.eventRecording(event.cameraId,event.id)})),
  eventMedia:(from:number,to:number,cameraId:string)=>secure.recent(cameraId,from,to),
  eventMark:(id:string,state:string,keep?:boolean)=>secure.mark(id,state,keep),
  eventExport:async(id:string)=>{
    const asset=secure.media(id);if(!asset)throw Error('Tệp sự kiện không tồn tại.');
    await safeAsset(asset);
    const target=await dialog.showSaveDialog(window,{defaultPath:'FIRE-'+asset.id+'.'+asset.type,filters:[{name:'Tệp sự kiện',extensions:[asset.type]}]});
    if(!target.canceled&&target.filePath)await copyFile(asset.path,target.filePath);
  },
  eventReport:async(from:number,to:number,cameraId='',kind='',falseOnly=false)=>{
    const rows=secure.events(from,to,1200,cameraId,kind,falseOnly).map(({id,name,kind,start,severity,state})=>({id,camera:name,event:kind,date:new Date(start).toISOString(),severity,state}));
    const target=await dialog.showSaveDialog(window,{defaultPath:'FIRE-events.json',filters:[{name:'JSON',extensions:['json']}]});
    if(!target.canceled&&target.filePath)await writeFile(target.filePath,JSON.stringify(rows,null,2),'utf8');
  },
  telegramDiagnostics:()=>telegram.diagnostics(),
  telegramEventDiagnostics:(id:string,from:number,to:number,filter:string)=>telegram.eventDiagnostics(id,from,to,filter),
  telegramCopyDiagnostic:()=>clipboard.writeText(JSON.stringify(telegram.diagnostics(),null,2)),
  telegramTestCamera:(kind:'jpg'|'mp4',id:string)=>{if(!['jpg','mp4'].includes(kind))throw Error('Chọn ảnh hoặc video.');return telegram.testCamera(kind,id);},
  telegramApplyAll:(id:string)=>{
   if(!store.camera(id))throw Error('Camera không tồn tại.');
   const {notify,media,sendPhoto,sendVideo,telegram:enabled}=secure.ai(id);
   const db=store.db;db.exec('BEGIN IMMEDIATE');
   try{for(const c of store.cameras())secure.saveAi(c.id,{...secure.ai(c.id),notify,media,sendPhoto,sendVideo,telegram:enabled});db.exec('COMMIT');}
   catch(error){db.exec('ROLLBACK');throw error;}
  },
  telegramState:()=>telegram.status(),
  telegramVerify:async(token?:string)=>{
   const supplied=typeof token==='string'?token.trim():'';
   const masked=/^(?:[•●*·]){4,}$/.test(supplied),candidate=supplied&&!masked?supplied:undefined;
   const result=await telegram.verify(candidate);
   let saved=false;
   if(!candidate||secure.telegram().hasToken&&candidate===secure.botToken()){
    secure.saveTelegram({...secure.telegram(),botId:result.id,botUsername:result.username,token:undefined});saved=true;
   }
   return {...result,saved};
  },
  telegramSave:async(value:Parameters<SecurityStore['saveTelegram']>[0])=>{
   const supplied=typeof value.token==='string'?value.token.trim():'';
   const masked=/^(?:[•●*·]){4,}$/.test(supplied);
   const token=supplied&&!masked?supplied:undefined;
   if(value.enabled&&!token){
    if(!secure.telegram().hasToken)throw Error('Chưa có Bot Token đã lưu. Nhập Token mới hoặc dùng lại Token đã lưu.');
    secure.botToken();
   }
   const current=secure.telegram();
   const oldToken=token&&current.hasToken?secure.botToken():'';
   const replacement=!!token&&oldToken!==token;
   let identity:{id:string;username:string}|undefined;
   let resetPairing=false;
   if(value.enabled&&current.needsActivation){
    const prompt=await dialog.showMessageBox(window,{type:'question',title:'Chuyển Telegram Bot',
     message:'Đã dừng Telegram Bot ở máy cũ và muốn bật trên máy này?',buttons:['Hủy','Xác minh và bật bot'],defaultId:0,cancelId:0});
    if(prompt.response!==1)throw Error('Telegram vẫn đang chờ kích hoạt.');
    identity=await telegram.verify(token);
   }
   if(replacement){
    if(!identity)identity=await telegram.verify(token);
    const oldIdentity=current.botId||(oldToken?await telegram.verify().then(result=>result.id).catch(()=>""):"");
    const chats=Number(secure.db.prepare('SELECT count(*) AS n FROM authorized_chats').get()?.n||0);
    resetPairing=shouldResetTelegramPairing(oldIdentity,identity.id,chats);
   }
   const next={...value,token,...(identity?{botId:identity.id,botUsername:identity.username}:{}),...(resetPairing?{chat:''}:{})};
   secure.db.exec('BEGIN IMMEDIATE');
   try{if(resetPairing)secure.db.exec('DELETE FROM authorized_chats; DELETE FROM notification_queue;');const result=secure.saveTelegram(next);secure.db.exec('COMMIT');
    telegram.reconfigure();return {...result,pairingReset:resetPairing};
   }catch(error){secure.db.exec('ROLLBACK');throw error;}
  },
  telegramPrefs112:(value:Parameters<SecurityStore['saveTelegram']>[0])=>{
   const old=secure.telegram();
   if(old.needsActivation)return old;
   const result=secure.saveTelegram({...value,enabled:value.enabled,token:undefined});
   if(old.enabled!==result.enabled)telegram.reconfigure();
   return result;
  },
  telegramPair:()=>{
   const current=secure.telegram();
   if(!current.hasToken||!current.enabled||current.needsActivation)throw Error('Lưu Bot Token và bật bot trước khi tạo mã.');
   return telegram.pairing();
  },
  telegramUsePrimary:(id:string)=>telegram.setPrimary(id),
  telegramCopyId:(id:string)=>{if(!telegram.authorized(id))throw Error('Chat chưa được cấp quyền.');clipboard.writeText(id);},
  telegramBotFather:()=>shell.openExternal('https://t.me/BotFather'),
  telegramRevoke:(id:string)=>telegram.revoke(id),
  geminiState115:(id?:string)=>hybrid.state(typeof id==='string'?id:''),
  geminiSave115:(value:Parameters<HybridAi['configure']>[0],key?:string,grant?:CameraGrant)=>hybrid.configure(value,typeof key==='string'?key:undefined,grant),
  geminiVerify115:(key?:string)=>hybrid.verify(typeof key==='string'?key:undefined),
  geminiDelete115:()=>hybrid.deleteKey(),
  geminiAllow115:(ids:string[],enabled:boolean,confirmed:boolean)=>hybrid.allow(ids,enabled===true,confirmed===true),
  geminiCopy117:()=>clipboard.writeText(JSON.stringify(hybrid.diagnostic(),null,2)),
  geminiHelp116:(page:string)=>{
   const urls={setup:'https://aistudio.google.com/api-keys',key:'https://ai.google.dev/gemini-api/docs/api-key',pricing:'https://ai.google.dev/gemini-api/docs/pricing',
    quota:'https://ai.google.dev/gemini-api/docs/rate-limits',terms:'https://ai.google.dev/gemini-api/terms'} as const;
   if(!Object.hasOwn(urls,page))throw Error('Tài liệu Gemini này chưa được hỗ trợ.');
   return shell.openExternal(urls[page as keyof typeof urls]);
  },
  geminiEvidence115:(id:string)=>{
   if(!hybrid.permits(id))return [];
   return secure.db.prepare('SELECT m.id,m.type,m.time,e.kind FROM event_media m JOIN events e ON e.id=m.eventId WHERE m.cameraId=? AND e.cameraId=? ORDER BY m.time DESC LIMIT 24').all(id,id);
  },
  geminiTest115:async(id:string,mediaId?:string)=>{
   const c=store.camera(id);
   if(!c||!hybrid.permits(id))throw Error('Cấp quyền Gemini cho camera đã chọn.');
   const source=typeof mediaId==='string'&&mediaId?secure.media(mediaId):undefined;
   if(mediaId&&(!source||source.cameraId!==id))throw Error('Tệp đã chọn không thuộc camera.');
   const event=source&&secure.alert(source.eventId);
   if(source&&(!event||event.cameraId!==id))throw Error('Không xác minh được sự kiện của tệp.');
   const now=Date.now(),syntheticId=randomUUID();
   const input={id:syntheticId,cameraId:id,name:c.name,start:now,last:now,kind:event?event.kind:'motion' as const,severity:'Medium',state:'',protected:0,data:'{}'};
   const bytes=source?await smart.geminiMedia(source,AbortSignal.timeout(15000)):await smart.geminiFrame(id);
   return hybrid.inspect(input,[{mime:source?.type==='mp4'?'video/mp4':'image/jpeg',bytes,at:now}]);
  },
  tempPrefs115:(value?:Parameters<typeof smart.temps.set>[0])=>{if(value)smart.temps.set(value);return smart.temps.stats();},
  tempClean115:()=>smart.temps.clean(true),
  telegramRetry115:(camera:string,event?:string)=>telegram.retryMedia(camera,event),
  telegramTest:(kind:'message'|'jpg'|'mp4',chat:string)=>telegram.test(kind,chat),
  recordSchedule:(id:string,mode:CameraInput['mode'],start:string,end:string)=>{
   const c=store.camera(id);
   if(!c)throw Error('Camera không tồn tại.');
   const next=store.save(cameraInput({...c,mode,start,end,password:''},testMode));
   if(next.mode!==c.mode)smart.configChanged(id);
   return next;
  },
  recordBulk115:(ids:string[],mode:'always'|'event',enabled:boolean,convert:boolean)=>store.recordPolicy(ids,mode,enabled===true,undefined,convert===true),
  recordPolicy:(id:string,mode:'always'|'event',enabled:boolean,still:boolean,convert:boolean)=>{
   store.recordPolicy([id],mode,enabled===true,still===true,convert===true);
   return store.camera(id);
  },
  recordStatus:()=>recorder.status().map(row=>({...row,state:smart.eventRecording(row.id)?'Đang ghi video sự kiện':row.state})),
  archiveList:(from:number,to:number,camera:string,scope:string,kind:string,eventKind?:string)=>archive.list(from,to,camera,scope,kind,typeof eventKind==='string'?eventKind:''),
  archiveOpen:(id:string,compat?:boolean,nativeHevc?:boolean,progressive?:boolean)=>archive.open(id,compat===true,nativeHevc===true,progressive===true),
  archiveProgress:(id:string,key:string)=>archive.status(id,key),
  archiveThumb:(id:string)=>archive.thumb(id),
  archiveViewer:(id:string,siblings?:string[],separate?:boolean)=>openViewer(id,siblings,separate),
  archiveScan:(apply?:boolean)=>archive.recover(store.settings().root,apply===true,data.root),
  archiveWrite:()=>archive.writable(store.settings().root),
  archiveFolder:async()=>{
   const path=store.settings().root;if(!path)throw Error('Chọn thư mục ghi hình trước.');
   const error=await shell.openPath(path);if(error)throw Error('Không mở được thư mục ghi hình.');
  },
  archiveReveal:async(id:string)=>{const item=await archive.original(id);shell.showItemInFolder(item.path);},
  archiveExport:async(id:string)=>{
   const item=await archive.original(id);
   const target=await dialog.showSaveDialog(window,{defaultPath:'FIRE-'+new Date(item.start).toISOString().replace(/[:.]/g,'-')+'.mp4',filters:[{name:'Video MP4',extensions:['mp4']}]});
   if(target.canceled||!target.filePath)return false;
   await copyFile(item.path,target.filePath,1);return true;
  },
  recordings: (from:number,to:number,cameraId:string) => store.recordings(limitInt(from,0,Number.MAX_SAFE_INTEGER,'Mốc đầu'),limitInt(to,0,Number.MAX_SAFE_INTEGER,'Mốc cuối'),typeof cameraId==='string' ? cameraId : '')
    .slice(0,1000).map(({path,root,...clip}) => clip),
  folder: async () => (await dialog.showOpenDialog(window,{title:'Chọn ổ hoặc thư mục lưu video',properties:['openDirectory','createDirectory']})).filePaths[0] || '',
  settings: async (raw:Settings) => {
    const previous=store.settings();
    const root=typeof raw.root==='string' && isAbsolute(raw.root) ? raw.root : '';
    if (root!==previous.root && root && !(await stat(root)).isDirectory()) throw Error('Thư mục lưu không hợp lệ.');
    const next:Settings={root,retentionDays:limitInt(raw.retentionDays,1,3650,'Số ngày lưu'),maxGb:limitInt(raw.maxGb,1,100000,'Dung lượng'),
      segmentMinutes:limitInt(raw.segmentMinutes,1,60,'Độ dài đoạn'),login:raw.login===true,tray:raw.tray===true,
      layout:layouts.includes(raw.layout) ? raw.layout : previous.layout,
      latency:raw.latency==='balanced'||raw.latency==='smooth'?raw.latency:'ultra'};
    if (next.login!==previous.login) {
      app.setLoginItemSettings({openAtLogin:next.login,args:['--tray-start']});
      if (app.getLoginItemSettings({args:['--tray-start']}).openAtLogin!==next.login) throw Error('Windows không lưu được tùy chọn khởi động.');
    }
    store.setSettings(next);
    if (next.root!==previous.root || next.segmentMinutes!==previous.segmentMinutes) {
      for (const c of store.cameras()) recorder.reset(c.id,true);
    }
    return next;
  },
  layout: (layout:number) => {
    if (layouts.includes(layout)) store.setSettings({...store.settings(),layout});
  },
  fullscreen:(enabled?:boolean)=>new Promise<boolean>(done=>{
   const view=window,target=typeof enabled==='boolean'?enabled:!view.isFullScreen();
   if(view.isFullScreen()===target){done(target);return;}
   const finished=(actual:boolean)=>{
    clearTimeout(deadline);
    if(target)view.removeListener('enter-full-screen',confirmed);else view.removeListener('leave-full-screen',confirmed);
    done(actual);
   };
   const read=()=>!view.isDestroyed()&&view.isFullScreen();
   const confirmed=()=>finished(target);
   const deadline=setTimeout(()=>finished(read()),2000);
   if(target)view.once('enter-full-screen',confirmed);else view.once('leave-full-screen',confirmed);
   try{view.setFullScreen(target);}catch{finished(read());}
  }),
  snapshot: async (base64:string) => {
    if (typeof base64!=='string'||base64.length>26*1024*1024||!base64.startsWith('data:image/jpeg;base64,')) throw Error('Ảnh chụp không hợp lệ.');
    const result=await dialog.showSaveDialog(window,{defaultPath:'IMOU-FIRE-'+Date.now()+'.jpg',filters:[{name:'Ảnh JPEG',extensions:['jpg']}]});
    if (!result.canceled && result.filePath) await writeFile(result.filePath,Buffer.from(base64.slice(23),'base64'));
  },
  export: async (id:string) => {
    const clip=store.clip(id);
    if (!clip) throw Error('Đoạn ghi không tồn tại.');
    await managedClip(clip);
    const output=await dialog.showSaveDialog(window,{defaultPath:'IMOU-FIRE-'+new Date(clip.start).toISOString().replace(/[:.]/g,'-')+'.mp4',filters:[{name:'Video MP4',extensions:['mp4']}]});
    if (!output.canceled && output.filePath) {
      if (output.filePath.toLowerCase()===clip.path.toLowerCase()) throw Error('Hãy chọn vị trí khác cho bản xuất.');
      await copyFile(clip.path,output.filePath);
    }
  }
};

async function openViewer(id:string,siblings:string[]=[],separate=false){
 const item=await archive.item(id);
 const ids=item.type==='jpg'&&Array.isArray(siblings)?[...new Set(siblings.slice(0,150).filter(a=>typeof a==='string'&&secure.media(a)?.type==='jpg'))]:[];
 if(ids.length&&!ids.includes(id))ids.unshift(id);
 const prior=!separate&&currentViewer!==undefined?viewers.get(currentViewer):undefined;
 if(prior&&!prior.window.isDestroyed()){
  prior.pick=item;prior.siblings=ids;
  prior.window.setTitle(item.name);await prior.window.loadURL('app://fire/viewer');prior.window.show();return true;
 }
 if(viewers.size>=4)throw Error('Đã mở bốn cửa sổ xem lại. Đóng một cửa sổ để mở thêm.');
 const bounds=readFire(dataStore(),'viewerBounds114',{width:980,height:625});
 const viewer=new BrowserWindow({title:item.name,width:Math.min(1500,Math.max(480,bounds.width)),height:Math.min(1050,Math.max(330,bounds.height)),
  minWidth:480,minHeight:340,show:false,backgroundColor:'#101217',icon,
  webPreferences:{preload:join(__dirname,'preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
 const key=viewer.webContents.id;
 viewers.set(key,{window:viewer,pick:item,siblings:ids});currentViewer=key;
 viewer.webContents.setWindowOpenHandler(()=>({action:'deny'}));viewer.webContents.on('will-navigate',event=>event.preventDefault());
 viewer.on('close',()=>{if(!closing){const {width,height}=viewer.getNormalBounds();writeFire(dataStore(),'viewerBounds114',{width,height});}});
 viewer.on('closed',()=>{viewers.delete(key);if(currentViewer===key)currentViewer=undefined;if(window?.isDestroyed()&&!viewers.size)app.quit();});
 viewer.once('ready-to-show',()=>viewer.show());
 try{await viewer.loadURL('app://fire/viewer');return true;}
 catch(error){viewer.destroy();throw error;}
}
const dataStore=()=>store.db;
const viewerOperations=new Set(['archiveOpen','archiveProgress','archiveReveal','archiveExport','eventExport','snapshot']);
function open() {
  const image=nativeImage.createFromPath(icon);
  window=new BrowserWindow({title,width:1420,height:920,minWidth:920,minHeight:660,show:false,backgroundColor:'#101217',icon:image,
    webPreferences:{preload:join(__dirname,'preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
  window.webContents.setWindowOpenHandler(() => ({action:'deny'}));
  window.webContents.on('will-navigate',event => event.preventDefault());
  window.on('blur',()=>{if(control){void control.panelClosed();control.stopTalk();}});
  window.on('close',event => {
    if (!closing && store.settings().tray) {event.preventDefault(); window.hide();}
  });
  window.once('ready-to-show',() => {if (!process.argv.includes('--tray-start') || !store.settings().tray) bringForward();});
  tray=new Tray(image);
  tray.setToolTip(title);
  tray.on('double-click',bringForward);
  tray.setContextMenu(Menu.buildFromTemplate([{label:'Mở bảng điều khiển',click:bringForward},{label:'Thoát',click:() => app.quit()}]));
  void window.loadURL('app://fire/');
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',bringForward);
  app.on('window-all-closed',()=>app.quit());
  app.on('before-quit',event => {
    if (quitReady || !recorder) return;
    event.preventDefault();
    if (closing) return;
    closing=true;
    void (async()=>{
      await Promise.allSettled([recorder.close(),resolutions?.close(),control?.close(),archive?.close(),smart?.stop(),telegram?.stop(),hybrid?.stop(),imou?.stop(),portable?.shutdown(!!restore||resetPending)]);
      if(restore){
       const staged=join(data.root,'restore-'+randomUUID()+'.sqlite');
       try{await portable.stage(restore,staged);await data.queueRestore(staged,true);}
       catch{await restore.capture.cleanup();dialog.showErrorBox(title,'Khôi phục không hoàn tất. Cơ sở dữ liệu đích hiện tại được giữ lại.');}
       finally{await unlink(staged).catch(()=>{});}
       app.relaunch();
      }
    })().finally(()=>{
      media.stop();store.db.close();tray?.destroy();quitReady=true;app.quit();
    });
  });
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((wc,permission,answer,details)=>{
      const allowed=wc===window?.webContents&&permission==='media'&&details.requestingUrl.startsWith('app://fire/')&&control?.microphone()&&
        (details as {mediaTypes?:string[]}).mediaTypes?.join(',')==='audio';
      answer(!!allowed);
    });
    session.defaultSession.setPermissionCheckHandler((wc,permission,origin,details)=>
      !!(wc===window?.webContents&&permission==='media'&&origin==='app://fire'&&control?.microphone()&&(details as {mediaType?:string}).mediaType==='audio'));
    // Deny all renderer HTTP(S) and external WebSocket traffic.
    session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(info,cb) => {
      cb({cancel:!/^ws:\/\/127\.0\.0\.1:\d+\//.test(info.url)});
    });
    const vault = testMode && process.env.FIRE_FIXTURE_VAULT === '1' ? require(join(devRoot,'scripts','fixture-vault.cjs')) : undefined;
    const boot=await data.prepare();
    store=new Store(data.root,vault);
    const old=Number(store.db.prepare('PRAGMA user_version').get()?.user_version);
    if(old>0&&(old<5||store.settings().recordingEnabled===false))await data.snapshot(store.db,'pre-upgrade');
    await store.upgrade(false);
    secure=new SecurityStore(store.db);
    const upgraded=store.upgrade111();
    migrate112(store.db);
    store.migrateRecording115();
    seedReviewedPtz(store);
    const motionUpgrade=secure.motionUpgradeCandidates();
    if(motionUpgrade.length)await data.snapshot(store.db,'pre-upgrade');
    secure.upgradeMotionNotifications(motionUpgrade);
    verifyDatabase(store.db);
    portable=new PortableBackup(store.db,data.root,vault||safeStorage);
    migrationStatus={...boot,...upgraded};
    if(old!==5||boot.restored||boot.restoreError)await data.receipt({previous:old,current:5,...migrationStatus,channels:store.cameras().length,nvrs:store.nvrs().length});

    imou=new ImouMcp(store.db,vault||safeStorage,url=>shell.openExternal(url));
    media=new Media(runtime);
    resolutions=new ResolutionManager(store,media);
    recorder=new Recorder(store,media);
    archive=new Archive(store,secure,media,join(data.root,'playback-cache'));
    smart=new Security(secure,store,media,runtime,app.getPath('userData'),(event,asset)=>telegram.submit(event,asset));
    nvrScanner=new NvrScanner(media,store);
    control=new Control(store,media,(id,until,scene)=>smart.ptz(id,until,scene));
    telegram=new Telegram(secure,{cameras:()=>store.cameras().map(c=>({...c,linked:!!store.linked(c.id)})),storage:()=>smart.storageSummary(),snapshot:id=>smart.snapshot(id),clip:id=>smart.testClip(id),cache:smart.temps,captureStatus:id=>smart.eventCaptureStatus(id),videoPrimary:true,caption:id=>hybrid.caption(id),prepare:(asset,length,event)=>smart.telegramAsset(asset,length,event)});
    hybrid=new HybridAi(store.db,vault||safeStorage,{camera:id=>!!store.camera(id),cameras:()=>store.cameras().map(c=>c.id),video:(asset,signal)=>smart.geminiMedia(asset,signal),notify:(event,text)=>telegram.supplement(event,text)});
    smart.hybrid=hybrid;
    smart.onClipFailure=(event,reason)=>telegram.clipFailed(event,reason);
    smart.telegramEventPhoto=event=>telegram.wantsEventPhoto(event);
    applyAwake();
    smart.start();telegram.start();hybrid.start();portable.start();resolutions.start();
    protocol.handle('app',responseFor);
    ipcMain.handle('fire',async (event,operation:string,...args:unknown[]) => {
      const child=viewers.get(event.sender.id);
      const viewer=!!child&&event.senderFrame?.url==='app://fire/viewer'&&event.sender===child.window.webContents;
      const dashboard=event.sender===window?.webContents&&event.senderFrame?.url==='app://fire/';
      if(closing||!dashboard&&!viewer)throw Error('Yêu cầu nội bộ không hợp lệ.');
      try {
        if(viewer&&child){
         if(operation==='viewerState')return {ok:true,value:{...child.pick,count:child.siblings.length,index:child.siblings.indexOf(child.pick.id)}};
         if(operation==='viewerClose'){child.window.close();return {ok:true,value:true};}
         if(operation==='viewerNavigate'){
          const i=child.siblings.indexOf(child.pick.id),step=args[0]===1?1:args[0]===-1?-1:0;
          const id=child.siblings[i+step];
          if(i<0||!id||!step)return {ok:false,error:'Đã đến cuối danh sách ảnh.'};
          child.pick=await archive.item(id);child.window.setTitle(child.pick.name);
          return {ok:true,value:{...child.pick,count:child.siblings.length,index:i+step}};
         }
         if(!viewerOperations.has(operation)||operation!=='snapshot'&&args[0]!==child.pick.id)throw Error('Chức năng không có trong cửa sổ xem lại.');
        }
        if(!Object.hasOwn(handlers,operation))throw Error('Không tìm thấy thao tác được yêu cầu.');
        const before=hybrid.followsNewCameras()&&cameraCreatingOps.has(operation)?new Set(store.cameras().map(c=>c.id)):undefined;
        const result=await handlers[operation](...args);
        if(before)hybrid.noteNew(store.cameras().filter(c=>!before.has(c.id)).map(c=>c.id));
        if(persistentOps.has(operation))try{writeFire(store.db,'lastSaved',Date.now());}catch{}
        return {ok:true,value:result};
      } catch (error) {
        const message=error instanceof Error ? error.message : String(error);
        const safe=message.includes('://') || /[A-Z]:\\/i.test(message) || !/[^\x00-\x7f]/.test(message) ? 'Không thể hoàn tất thao tác. Kiểm tra kết nối, thiết bị và quyền ghi.' : message;
        return {ok:false,error:safe};
      }
    });
    open();
    void imou.restore();
    void recorder.recover().finally(() => {if (!closing) recorder.start();});
  }).catch(() => {
    dialog.showErrorBox(title,'Không thể mở dữ liệu FIRE. Bản gốc vẫn ở thư mục cũ; kiểm tra quyền LocalAppData hoặc mở bản sao đã xác minh.');
    app.exit(1);
  });
}


