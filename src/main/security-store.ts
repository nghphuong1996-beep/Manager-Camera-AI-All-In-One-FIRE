import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { safeStorage } from 'electron';
import {personDefaults} from './person114';
import type {PersonOptions} from './person114';
import { Crop, validCrop } from './model';
import {readFire,writeFire} from './settings112';
export type Kind='motion'|'person'|'car'|'motorcycle'|'bicycle'|'dog'|'cat'|'fall'|'intrusion'|'tripwire'|'loiter'|'night'|'immobile'|'tamper'|'covered'|'offline'|'online'|'storage'|'recording';
export const visualEvent=(kind:Kind)=>!['offline','online','storage','recording'].includes(kind);
export function verifiedEvent(event:Alert){
 try{return JSON.parse(event.data)?.verification?.version===1;}catch{return false;}
}
export type Zone={name:string;rect:Crop;type:'include'|'ignore'|'privacy'|'tripwire';start:string;end:string};
export type AiConfig=PersonOptions&{level:'off'|'motion'|'person'|'full';sensitivity:number;minArea:number;minDuration:number;fps:number;confidence:number;presence:number;cooldown:number;
 classes:string[];zones:Zone[];fall:boolean;confirmSeconds:number;immobileSeconds:number;night:boolean;loiterSeconds:number;notify:Kind[];media:boolean;sendPhoto?:boolean;sendVideo?:boolean;telegram?:boolean};
export type SecuritySettings={interval:number;jpeg:number;pre:number;post:number;freeGb:number;snapshotDays:number;eventDays:number;emergencyDays:number;keepAwake:boolean};
export type Alert={id:string;cameraId:string;name:string;kind:Kind;start:number;last:number;severity:string;state:string;protected:number;data:string};
export type EventMedia={id:string;eventId:string;cameraId:string;type:'jpg'|'mp4';path:string;root:string;bytes:number;time:number};
export const labels:Record<Kind,string>={motion:'Chuyển động',person:'Phát hiện người',car:'Ô tô',motorcycle:'Xe máy',bicycle:'Xe đạp',dog:'Chó',cat:'Mèo',
 fall:'Nghi vấn té ngã',intrusion:'Xâm nhập vùng',tripwire:'Qua đường ảo',loiter:'Lưu lại lâu',night:'Chuyển động ban đêm',
 immobile:'Bất động kéo dài',tamper:'Thay đổi góc nhìn',covered:'Camera có thể bị che',offline:'Camera mất tín hiệu',online:'Camera đã kết nối',
 storage:'Ổ lưu gần đầy',recording:'Lỗi ghi hình'};
export const defaults:AiConfig={...personDefaults,level:'off',sensitivity:55,minArea:2,minDuration:2,fps:2,confidence:.45,presence:2,cooldown:25,classes:['person'],zones:[],
 fall:false,confirmSeconds:4,immobileSeconds:12,night:false,loiterSeconds:20,notify:[],media:false};
export const securityDefaults:SecuritySettings={interval:30,jpeg:75,pre:10,post:10,freeGb:2,snapshotDays:7,eventDays:14,emergencyDays:60,keepAwake:false};
const number=(value:unknown,min:number,max:number,fallback:number)=>typeof value==='number'&&Number.isFinite(value)?Math.max(min,Math.min(max,value)):fallback;
const interval=[5,10,15,30,60,120,300];
export class SecurityStore {
 constructor(readonly db:DatabaseSync,private readonly vault:Pick<typeof safeStorage,'isEncryptionAvailable'|'encryptString'|'decryptString'>=safeStorage) {
  db.exec('BEGIN IMMEDIATE');
  try {
   db.exec(`
    CREATE TABLE IF NOT EXISTS ai_settings(camera_id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS security_settings(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,cameraId TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,start INTEGER NOT NULL,last INTEGER NOT NULL,severity TEXT NOT NULL,state TEXT NOT NULL DEFAULT '',protected INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL DEFAULT '{}');
    CREATE INDEX IF NOT EXISTS events_time ON events(start);
    CREATE INDEX IF NOT EXISTS events_camera_time ON events(cameraId,start);
    CREATE TABLE IF NOT EXISTS event_media(id TEXT PRIMARY KEY,eventId TEXT NOT NULL,cameraId TEXT NOT NULL,type TEXT NOT NULL,path TEXT NOT NULL UNIQUE,root TEXT NOT NULL,bytes INTEGER NOT NULL,time INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS event_media_event ON event_media(eventId);
    CREATE INDEX IF NOT EXISTS event_media_recent_camera ON event_media(cameraId,type,time);
    CREATE TABLE IF NOT EXISTS camera_thumbnails(camera_id TEXT PRIMARY KEY REFERENCES logical_channels(id) ON DELETE CASCADE, stamp TEXT NOT NULL, taken INTEGER NOT NULL,jpeg BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS event_clip_links(eventId TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,assetId TEXT NOT NULL REFERENCES event_media(id) ON DELETE CASCADE,PRIMARY KEY(eventId,assetId));
    CREATE INDEX IF NOT EXISTS event_clip_links_asset ON event_clip_links(assetId);
    CREATE TABLE IF NOT EXISTS telegram_settings(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL,secret BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS authorized_chats(id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notification_queue(id TEXT PRIMARY KEY,chat TEXT NOT NULL,event TEXT NOT NULL,type TEXT NOT NULL,media TEXT NOT NULL,priority INTEGER NOT NULL,due INTEGER NOT NULL,attempts INTEGER NOT NULL,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS notification_due ON notification_queue(due);
    CREATE TABLE IF NOT EXISTS notification_history(id TEXT PRIMARY KEY,event TEXT NOT NULL,kind TEXT NOT NULL,time INTEGER NOT NULL,result TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS telegram_delivery(id TEXT PRIMARY KEY,event TEXT NOT NULL,camera TEXT NOT NULL,type TEXT NOT NULL,queued INTEGER NOT NULL,started INTEGER NOT NULL,finished INTEGER NOT NULL,retry INTEGER NOT NULL,status TEXT NOT NULL,message INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS telegram_delivery_time ON telegram_delivery(finished);
    CREATE INDEX IF NOT EXISTS telegram_delivery_event ON telegram_delivery(event,type);
    CREATE INDEX IF NOT EXISTS notification_queue_event ON notification_queue(event,type);
    CREATE TABLE IF NOT EXISTS temp_media_notes(event TEXT NOT NULL,camera TEXT NOT NULL,type TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL,bytes INTEGER NOT NULL,PRIMARY KEY(event,type));

   `);
   if(Number(db.prepare('PRAGMA user_version').get()?.user_version)<3)db.exec('PRAGMA user_version=3');
   db.exec('COMMIT');
  } catch(error){db.exec('ROLLBACK');throw error;}
 }
 ai(id:string):AiConfig {
  const row=this.db.prepare('SELECT data FROM ai_settings WHERE camera_id=?').get(id);
  return {...defaults,...(row?JSON.parse(String(row.data)):{})};
 }
 motionUpgradeCandidates(){
  if(readFire(this.db,'telegramMotionUpgrade',false))return [];
  const bot=this.telegram();
  if(!bot.media||!bot.hasToken||!this.db.prepare("SELECT 1 FROM authorized_chats WHERE ?='' OR id=? LIMIT 1").get(bot.chat,bot.chat))return [];
  return this.db.prepare('SELECT camera_id,data FROM ai_settings WHERE camera_id IN (SELECT id FROM logical_channels) AND camera_id NOT IN (SELECT secondary FROM channel_links)').all()
   .filter(row=>{
    const config=JSON.parse(String(row.data)) as AiConfig;
    return config.level!=='off'&&config.telegram!==false&&(config.sendVideo??config.media)&&
     Array.isArray(config.notify)&&config.notify.length>0&&!config.notify.includes('motion');
   }).map(row=>String(row.camera_id));
 }
 upgradeMotionNotifications(ids:string[]){
  if(readFire(this.db,'telegramMotionUpgrade',false))return;
  this.db.exec('BEGIN IMMEDIATE');
  try{
   const enable=this.db.prepare("UPDATE ai_settings SET data=json_insert(data,'$.notify[#]','motion') WHERE camera_id=?");
   for(const id of ids)enable.run(id);
   writeFire(this.db,'telegramMotionUpgrade',true);
   this.db.exec('COMMIT');
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 saveAi(id:string,v:AiConfig) {
  const possible=['person','car','motorcycle','bicycle','dog','cat'];
  const value:AiConfig={
   personConfidence:number(v.personConfidence,.3,.95,personDefaults.personConfidence),
   personFrames:Math.round(number(v.personFrames,3,8,personDefaults.personFrames)),
   personLost:number(v.personLost,2,20,personDefaults.personLost),
   personMinArea:number(v.personMinArea,.0005,.12,personDefaults.personMinArea),
   personSeconds:number(v.personSeconds,.5,5,personDefaults.personSeconds),
   level:['off','motion','person','full'].includes(v.level)?v.level:'off',sensitivity:number(v.sensitivity,1,100,55),
   minArea:number(v.minArea,.1,70,2),minDuration:number(v.minDuration,.5,60,2),fps:number(v.fps,.5,5,2),confidence:number(v.confidence,.15,.95,.45),
   presence:number(v.presence,.5,60,2),cooldown:number(v.cooldown,2,3600,25),classes:Array.isArray(v.classes)?possible.filter(x=>v.classes.includes(x)):[],
   zones:Array.isArray(v.zones)?v.zones.slice(0,12).map(z=>({name:String(z.name||'Vùng').slice(0,64),rect:validCrop(z.rect)!,
     type:['include','ignore','privacy','tripwire'].includes(z.type)?z.type:'include',
     start:/^\d\d:\d\d$/.test(z.start)?z.start:'00:00',end:/^\d\d:\d\d$/.test(z.end)?z.end:'00:00'})).filter(z=>z.rect):[],
   fall:v.fall===true,confirmSeconds:number(v.confirmSeconds,1,30,4),immobileSeconds:number(v.immobileSeconds,3,180,12),
   night:v.night===true,loiterSeconds:number(v.loiterSeconds,5,300,20),notify:Array.isArray(v.notify)?v.notify.filter(k=>Object.hasOwn(labels,k)):[],media:v.media===true,
   telegram:typeof v.telegram==='boolean'?v.telegram:undefined,sendPhoto:typeof v.sendPhoto==='boolean'?v.sendPhoto:undefined,sendVideo:typeof v.sendVideo==='boolean'?v.sendVideo:undefined
  };
  this.db.prepare('INSERT INTO ai_settings VALUES(?,?) ON CONFLICT(camera_id) DO UPDATE SET data=excluded.data').run(id,JSON.stringify(value));
  return value;
 }
 settings():SecuritySettings {
  const row=this.db.prepare('SELECT data FROM security_settings WHERE id=1').get();
  return {...securityDefaults,...(row?JSON.parse(String(row.data)):{})};
 }
 setSettings(v:SecuritySettings) {
  const value={interval:interval.includes(v.interval)?v.interval:30,jpeg:Math.round(number(v.jpeg,35,95,75)),pre:number(v.pre,0,30,10),
   post:number(v.post,5,120,10),freeGb:number(v.freeGb,0,1000,2),snapshotDays:number(v.snapshotDays,1,3650,7),eventDays:number(v.eventDays,1,3650,14),
   emergencyDays:number(v.emergencyDays,1,3650,60),keepAwake:v.keepAwake===true};
  this.db.prepare('INSERT INTO security_settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(value));
  return value;
 }
 event(cameraId:string,name:string,kind:Kind,now:number,severity:string,data={}) {
  const out:Alert={id:randomUUID(),cameraId,name,kind,start:now,last:now,severity,state:'',protected:0,data:JSON.stringify(data)};
  this.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?)').run(out.id,cameraId,name,kind,now,now,severity,'',0,out.data);
  return out;
 }
 alert(id:string) {return this.db.prepare('SELECT * FROM events WHERE id=?').get(id) as Alert|undefined;}
 events(from=0,to=Number.MAX_SAFE_INTEGER,limit=200,cameraId='',kind='',falseOnly=false) {
  const filter=kind==='snapshot'?'@snapshot':kind;
  return this.db.prepare("SELECT * FROM events WHERE start>=? AND start<? AND (?='' OR cameraId=?) AND (?='' OR kind=?) "+
   "AND (?=0 OR state='Báo động nhầm') ORDER BY start DESC,id DESC LIMIT ?").all(from,to,cameraId,cameraId,filter,filter,Number(falseOnly===true),limit) as Alert[];
 }
 mark(id:string,state:string,keep:boolean|undefined) {
  const possible=['','Đã kiểm tra','Người quen','Khách lạ','Báo động nhầm'];
  if (!possible.includes(state)) throw Error('Trạng thái sự kiện không hợp lệ.');
  this.db.prepare('UPDATE events SET state=?,protected=COALESCE(?,protected) WHERE id=?').run(state,keep===undefined?null:Number(keep),id);
 }
 addMedia(file:EventMedia) {this.db.prepare('INSERT INTO event_media VALUES(?,?,?,?,?,?,?,?)').run(file.id,file.eventId,file.cameraId,file.type,file.path,file.root,file.bytes,file.time);}
 media(id:string) {return this.db.prepare('SELECT * FROM event_media WHERE id=?').get(id) as EventMedia|undefined;}
 belongs(asset:EventMedia,event:Alert){
  return asset.cameraId===event.cameraId&&(asset.eventId===event.id||asset.type==='mp4'&&!!this.db.prepare('SELECT 1 FROM event_clip_links WHERE eventId=? AND assetId=?').get(event.id,asset.id));
 }
 linkClip(eventId:string,asset:EventMedia){
  if(this.alert(eventId)?.cameraId===asset.cameraId)this.db.prepare('INSERT OR IGNORE INTO event_clip_links VALUES(?,?)').run(eventId,asset.id);
 }
 assets(eventId:string,type:string='') {
  return this.db.prepare("SELECT * FROM event_media WHERE (eventId=? OR id IN (SELECT assetId FROM event_clip_links WHERE eventId=?)) AND (?='' OR type=?) ORDER BY time DESC").all(eventId,eventId,type,type) as EventMedia[];
 }
 recent(cameraId:string,from:number,to:number) {
  return this.db.prepare("WITH media AS (SELECT id,eventId,cameraId,type,bytes,time FROM event_media UNION ALL SELECT m.id,l.eventId,m.cameraId,m.type,m.bytes,e.start AS time FROM event_clip_links l JOIN event_media m ON m.id=l.assetId JOIN events e ON e.id=l.eventId) SELECT * FROM media WHERE time>=? AND time<? AND (?='' OR cameraId=?) ORDER BY time DESC LIMIT 1500").all(from,to,cameraId,cameraId);
 }
 telegram() {
  const row=this.db.prepare('SELECT data,length(secret) AS size FROM telegram_settings WHERE id=1').get();
  return {enabled:false,name:'',chat:'',media:false,reminder:0,clipSeconds:20,verifiedFallback:false,botId:'',botUsername:'',...(row?JSON.parse(String(row.data)):{}),hasToken:Number(row?.size)>0} as
    {enabled:boolean;name:string;chat:string;media:boolean;hasToken:boolean;reminder:number;clipSeconds:number;verifiedFallback:boolean;needsActivation?:boolean;botId?:string;botUsername?:string};
 }
 botToken() {
  const row=this.db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get();
  const bytes=Buffer.from(row?.secret as Uint8Array|undefined||Buffer.alloc(0));
  if (!bytes.length) return '';
  try {return this.vault.decryptString(bytes);} catch {throw Error('Không giải mã được Token bằng tài khoản Windows này.');}
 }
 saveTelegram(v:ReturnType<SecurityStore['telegram']>&{token?:string}) {
  let bytes=this.db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get()?.secret as Uint8Array|undefined||Buffer.alloc(0);
  const supplied=typeof v.token==='string'?v.token.trim():'';
  const masked=/^(?:[•●*·]){4,}$/.test(supplied);
  if (supplied&&!masked) {
   if (!/^\d+:[A-Za-z0-9_-]{15,200}$/.test(supplied)) throw Error('Bot Token không đúng định dạng.');
   if (!this.vault.isEncryptionAvailable()) throw Error('Windows DPAPI chưa sẵn sàng.');
   bytes=this.vault.encryptString(supplied);
  }
  if (v.enabled&&!bytes.byteLength) throw Error('Nhập và lưu Bot Token trước.');
  const data={enabled:v.enabled===true,name:String(v.name||'').slice(0,60),chat:/^-?\d{3,25}$/.test(v.chat)?v.chat:'',media:v.media===true,
    needsActivation:v.enabled===true?false:this.telegram().needsActivation===true,verifiedFallback:v.verifiedFallback===true,
    reminder:number(v.reminder,0,600,0),clipSeconds:[10,15,20,30,60].includes(v.clipSeconds)?v.clipSeconds:20,
    botId:/^\d{1,20}$/.test(v.botId||'')?v.botId:this.telegram().botId||'',
    botUsername:/^[A-Za-z0-9_]{3,32}$/.test(v.botUsername||'')?v.botUsername:this.telegram().botUsername||''};
  this.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,secret=excluded.secret').run(JSON.stringify(data),bytes);
  return this.telegram();
 }
}
