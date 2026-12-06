import { safeStorage } from 'electron';
import { backup, DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Camera, CameraInput, defaultSettings, Layout, physical, physicalKeys, Recording, Settings, sorts, ViewScope, Quality } from './model';

type Vault = Pick<typeof safeStorage,'isEncryptionAvailable'|'encryptString'|'decryptString'>;
type ChannelRow = { data:string; config:string; device_id:string; revision:number; hasPassword:number; secret?:Uint8Array };
const channelQuery = 'SELECT c.*,d.config,d.revision,length(d.secret) AS hasPassword FROM logical_channels c JOIN physical_devices d ON d.id=c.device_id';
const connectionKeys = ['protocol','channel','sourceId','mainPath','subPath'] as const;
const presets = [
  ['EZVIZ Sân Huế','192.168.1.201','CS-C6N-AO-1C2WFR-MUL'],
  ['EZVIZ Camera (Cha)','192.168.1.29','CS-C6N-R101-1G2WF'],
  ['EZVIZ Sân Thảo','192.168.1.22','CS-H7c-R100-8G44WF'],
  ['EZVIZ Sau Hè','192.168.1.6','CS-CV310-A0-1C2WFR-C'],
];
export type NvrDevice={id:string;name:string;ip:string;rtspPort:number;model:string;brand?:Camera['brand'];username:string;onvifPort:number;onvifPath:string;hasPassword:boolean};
export type ViewLayout=Layout&{size:number;filter:string};
export class Store {
  readonly db:DatabaseSync;
  private readonly dir:string;
  private readonly existed:boolean;
  private readonly version:number;
  private scoped=false;
  constructor(dir:string,private vault:Vault=safeStorage) {
    this.dir=dir;
    mkdirSync(dir,{recursive:true});
    this.db=new DatabaseSync(join(dir,'camera-manager.sqlite'));
    this.version=Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    this.existed=this.version===1;
    this.scoped=this.version>=4;
    if (this.version>5) throw Error('Cơ sở dữ liệu cần phiên bản ứng dụng mới hơn.');
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;');
  }
  async upgrade(seed=true) {
    if (this.version>=3) return;
    if (this.existed||this.version===2) {
      const backups=join(this.dir,'backups');
      mkdirSync(backups,{recursive:true});
      await backup(this.db,join(backups,'pre-1.1.0-'+Date.now()+'.sqlite'));
    }
    if(this.version===2)return;
    this.transaction(()=>{
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS recordings(id TEXT PRIMARY KEY,cameraId TEXT NOT NULL,name TEXT NOT NULL,start INTEGER NOT NULL,duration REAL NOT NULL,bytes INTEGER NOT NULL,path TEXT UNIQUE NOT NULL,root TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS recordings_start ON recordings(start);
        CREATE TABLE IF NOT EXISTS pending(run TEXT PRIMARY KEY,cameraId TEXT NOT NULL,name TEXT NOT NULL,root TEXT NOT NULL);
        CREATE TABLE physical_devices(id TEXT PRIMARY KEY,config TEXT NOT NULL,secret BLOB NOT NULL,revision INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE logical_channels(id TEXT PRIMARY KEY,device_id TEXT NOT NULL REFERENCES physical_devices(id),data TEXT NOT NULL,position INTEGER NOT NULL);
        CREATE INDEX logical_by_device ON logical_channels(device_id);
        CREATE TABLE wall_layout(id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
      `);
      if (this.existed) {
        for (const row of this.db.prepare('SELECT * FROM cameras ORDER BY position,id').all()) {
          const data=JSON.parse(String(row.data)) as Camera;
          const isPreset=presets.find(entry=>entry[1]===data.ip);
          const brand=isPreset?'ezviz':'imou';
          const logical:Camera={...data,brand,fit:'cover',sourceId:''};
          const deviceId=randomUUID();
          this.db.prepare('INSERT INTO physical_devices(id,config,secret) VALUES(?,?,?)')
            .run(deviceId,JSON.stringify(physical(logical)),row.secret as Uint8Array);
          this.putChannel(logical,deviceId,Number(row.position));
        }
        this.db.exec('DROP TABLE cameras');
      }
      if (seed) this.seed();
      this.writeLayout({slots:this.cameras().map(c=>c.id),locked:false,sort:'manual'});
      this.db.exec('PRAGMA user_version=2');
    });
  }
  private transaction<T>(work:()=>T):T {
    this.db.exec('BEGIN IMMEDIATE');
    try {const value=work();this.db.exec('COMMIT');return value;}
    catch(error) {this.db.exec('ROLLBACK');throw error;}
  }
  private seed() {
    const seen=new Set(this.cameras().map(c=>c.ip));
    for (const [name,ip,model] of presets) {
      if (seen.has(ip)) continue;
      const deviceId=randomUUID(),id=randomUUID();
      const camera:Camera={id,name,ip,model,brand:'ezviz',username:'admin',rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',
        source:'camera',protocol:'rtsp',channel:1,mainPath:'',subPath:'',mode:'off',start:'00:00',end:'00:00',fit:'cover',sourceId:''};
      this.db.prepare('INSERT INTO physical_devices(id,config,secret) VALUES(?,?,?)').run(deviceId,JSON.stringify(physical(camera)),Buffer.alloc(0));
      this.putChannel(camera,deviceId,this.position());
    }
  }
  private position() {
    return Number(this.db.prepare('SELECT COALESCE(MAX(position),-1)+1 AS position FROM logical_channels').get()?.position);
  }
  private unpack(row:ChannelRow):Camera {
    const state={...JSON.parse(row.data),...JSON.parse(row.config),deviceId:row.device_id,revision:row.revision,hasPassword:row.hasPassword>0};
    if(this.scoped&&state.source==='nvr')state.nvrName=String(this.db.prepare('SELECT name FROM nvr_devices WHERE id=?').get(row.device_id)?.name||'');
    return state;
  }
  private putChannel(camera:Camera,deviceId:string,position:number) {
    const { id,name,protocol,channel,sourceId,mainPath,subPath,mode,start,end,ptz,fit,crop,lensCrop,hidden,quality,sdUnavailable,aspect,fitExplicit,recordEnabled,still }=camera;
    const data={id,name,protocol,channel,sourceId,mainPath,subPath,mode,start,end,ptz,fit,crop,lensCrop,hidden,quality,sdUnavailable,aspect,fitExplicit,recordEnabled,still};
    this.db.prepare('INSERT INTO logical_channels VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET device_id=excluded.device_id,data=excluded.data')
      .run(id,deviceId,JSON.stringify(data),position);
  }
  cameras():Camera[] {
    return this.db.prepare(channelQuery+' ORDER BY c.position,c.id').all().map(row=>this.unpack(row as ChannelRow));
  }
  camera(id:string):Camera|undefined {
    const row=this.db.prepare(channelQuery+' WHERE c.id=?').get(id) as ChannelRow|undefined;
    return row?this.unpack(row):undefined;
  }
  device(id:string):CameraInput {
    const camera=this.camera(id);
    if (!camera) throw Error('Camera không tồn tại.');
    return {...camera,password:this.password(camera.deviceId!)};
  }
  password(deviceId:string):string {
    const row=this.db.prepare('SELECT secret FROM physical_devices WHERE id=?').get(deviceId);
    if (!row) return '';
    const bytes=Buffer.from(row.secret as Uint8Array);
    if (!bytes.length) return '';
    try {return this.vault.decryptString(bytes);}
    catch {throw Error('Không thể giải mã mật khẩu bằng tài khoản Windows hiện tại.');}
  }
  save(camera:CameraInput):Camera {return this.transaction(()=>this.saveInside(camera));}
  private saveInside(camera:CameraInput):Camera {
      const existing=camera.id?this.camera(camera.id):undefined;
      const baseId=existing?.deviceId||camera.deviceId;
      const base=baseId?this.db.prepare('SELECT config,secret,revision FROM physical_devices WHERE id=?').get(baseId):undefined;
      const baseConfig=base?JSON.parse(String(base.config)) as Camera:undefined;
      const endpointChanged=!!baseConfig && physicalKeys.some(key=>baseConfig[key]!==camera[key]);
      const siblings=base ? Number(this.db.prepare('SELECT count(*) AS n FROM logical_channels WHERE device_id=?').get(baseId!)?.n) : 0;
      const fork=!!base && (endpointChanged||!!camera.password) && (siblings>1 || !existing);
      const deviceId=base&&!fork ? baseId! : randomUUID();
      const id=existing?.id||randomUUID();
      const connectionChanged=!existing||endpointChanged||!!camera.password||connectionKeys.some(key=>(existing[key]||'')!==(camera[key]||''));
      const duplicates=this.cameras().some(other=>other.id!==id && other.ip===camera.ip && other.rtspPort===camera.rtspPort &&
        other.protocol===camera.protocol && other.channel===camera.channel && (other.sourceId||'')===(camera.sourceId||'') &&
        other.mainPath===camera.mainPath && other.subPath===camera.subPath && JSON.stringify(other.lensCrop)===JSON.stringify(camera.lensCrop));
      if (duplicates) throw Error('Đã có camera dùng cùng kênh, nguồn và vùng hình này.');
      let secret=base?.secret as Uint8Array|undefined || Buffer.alloc(0);
      if (camera.password) {
        if (!this.vault.isEncryptionAvailable()) throw Error('Windows DPAPI chưa sẵn sàng.');
        secret=this.vault.encryptString(camera.password);
      }
      const revision=Number(base?.revision||0)+Number(endpointChanged||!!camera.password);
      this.db.prepare(`INSERT INTO physical_devices VALUES(?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET config=excluded.config,secret=excluded.secret,revision=excluded.revision`)
        .run(deviceId,JSON.stringify(physical(camera)),secret,revision);
      const actual={...camera,id,quality:camera.quality??existing?.quality,ptz:camera.lensCrop?false:camera.ptz ?? (connectionChanged?undefined:existing?.ptz)};
      if(this.scoped&&actual.source==='nvr')this.db.prepare('INSERT OR IGNORE INTO nvr_devices VALUES(?,?)').run(deviceId,camera.nvrName||camera.model||camera.ip);
      this.putChannel(actual,deviceId,this.position());
      if (!existing||existing.source!==actual.source) this.repairLayouts();
      return this.camera(id)!;
  }
  split(id:string, first:CameraInput, second:CameraInput) {
    return this.transaction(()=>{
      const original=this.camera(id);
      if (!original?.hasPassword || original.lensCrop) throw Error('Cần một camera gốc đã có mật khẩu để chia nguồn ghép.');
      const left=this.saveInside({...first,id,deviceId:original.deviceId,password:''});
      const right=this.saveInside({...second,id:'',deviceId:left.deviceId,password:''});
      return [left,right];
    });
  }
  separateEyes(id:string,originalEye:1|2){
    return this.transaction(()=>{
      const first=this.camera(id);
      if(!first?.hasPassword||first.brand!=='ezviz'||first.source!=='camera')throw Error('Cần một camera EZVIZ trực tiếp đã có mật khẩu.');
      const root=first.name.replace(/ - Mắt [12]$/,'');
      const fields=(eye:1|2)=>({channel:eye,name:root+' - Mắt '+eye,protocol:'rtsp' as const,mainPath:'/ch'+eye+'/main',subPath:'/ch'+eye+'/sub',
        sourceId:'',lensCrop:undefined,crop:undefined,ptz:undefined});
      const otherEye=originalEye===1?2:1;
      const other=this.cameras().find(c=>c.deviceId===first.deviceId&&c.id!==id&&(c.channel===otherEye||c.mainPath==='/ch'+otherEye+'/main'));
      this.putChannel({...first,...fields(originalEye)},first.deviceId!,this.position());
      if(!other)this.putChannel({...first,...fields(otherEye),id:randomUUID(),mode:'off',hidden:false},first.deviceId!,this.position());
      this.repairLayouts();
      return this.cameras().filter(c=>c.deviceId===first.deviceId);
    });
  }
  setPtz(id:string,available:boolean) {
    const camera=this.camera(id);
    if (camera) this.putChannel({...camera,ptz:available},camera.deviceId!,this.position());
  }
  remove(id:string) {
    this.transaction(()=>{
      const camera=this.camera(id);
      if(this.scoped&&camera?.source==='nvr')this.db.prepare('INSERT OR IGNORE INTO nvr_removed VALUES(?,?)').run(camera.deviceId!,camera.channel);
      this.db.prepare('DELETE FROM logical_channels WHERE id=?').run(id);
      this.repairLayouts();
    });
  }
  removePhysical(id:string) {
    this.transaction(()=>{
      this.db.prepare('DELETE FROM logical_channels WHERE device_id=?').run(id);
      if(this.scoped){this.db.prepare('DELETE FROM nvr_removed WHERE nvr_id=?').run(id);this.db.prepare('DELETE FROM nvr_devices WHERE id=?').run(id);}
      this.db.prepare('DELETE FROM physical_devices WHERE id=?').run(id);
      this.repairLayouts();
    });
  }
  layout():Layout {
    const row=this.db.prepare('SELECT data FROM wall_layout WHERE id=1').get();
    return this.normalizeLayout(row?JSON.parse(String(row.data)):{slots:[],locked:false,sort:'manual'});
  }
  private normalizeLayout(value:Layout,scope?:ViewScope):Layout {
    const ids=this.cameras().filter(c=>!scope||(c.source==='nvr')===(scope==='nvr')).map(c=>c.id), available=new Set(ids);
    const clean=(input:(string|null)[]|undefined,fill:boolean)=>{
      const seen=new Set<string>();
      const result=(Array.isArray(input)?input:[]).slice(0,4096).map(id=>{
        if (!id||!available.has(id)||seen.has(id)) return null;
        seen.add(id);
        return id;
      });
      if (fill) for (const id of ids) if (!seen.has(id)) {
        const index=result.indexOf(null);
        if (index < 0) result.push(id); else result[index]=id;
      }
      return result;
    };
    return {slots:clean(value.slots,true),locked:value.locked===true,sort:sorts.includes(value.sort)?value.sort:'manual',
      undo:Array.isArray(value.undo)?clean(value.undo,true):undefined};
  }
  writeLayout(value:Layout) {
    const layout=this.normalizeLayout(value);
    this.db.prepare('INSERT INTO wall_layout VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(layout));
    return layout;
  }
  order(ids:string[]) {
    if (!this.layout().locked) this.writeLayout({...this.layout(),slots:ids,sort:'manual'});
  }
  upgrade111() {
    if(this.scoped)return {addedSecond:false};
    const old=this.layout(),size=this.settings().layout;
    let addedSecond=false;
    this.transaction(()=>{
      this.db.exec(`
        CREATE TABLE view_layouts(scope TEXT PRIMARY KEY CHECK(scope IN ('lan','nvr')),data TEXT NOT NULL);
        CREATE TABLE live_state(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL);
        CREATE TABLE nvr_devices(id TEXT PRIMARY KEY REFERENCES physical_devices(id),name TEXT NOT NULL);
        CREATE TABLE nvr_removed(nvr_id TEXT NOT NULL,number INTEGER NOT NULL,PRIMARY KEY(nvr_id,number));
        CREATE TABLE channel_links(secondary TEXT PRIMARY KEY REFERENCES logical_channels(id) ON DELETE CASCADE,primary_id TEXT NOT NULL REFERENCES logical_channels(id) ON DELETE CASCADE);
        CREATE TABLE channel_controls(channel_id TEXT PRIMARY KEY REFERENCES logical_channels(id) ON DELETE CASCADE,caps TEXT NOT NULL DEFAULT '{}',preferences TEXT NOT NULL DEFAULT '{}');
        CREATE TABLE favorite_scenes(id TEXT PRIMARY KEY,channel_id TEXT NOT NULL REFERENCES logical_channels(id) ON DELETE CASCADE,name TEXT NOT NULL,data TEXT NOT NULL,position INTEGER NOT NULL);
        INSERT INTO live_state VALUES(1,'lan');
      `);
      for(const c of this.cameras().filter(c=>c.source==='nvr')){
        this.db.prepare('INSERT OR IGNORE INTO nvr_devices VALUES(?,?)').run(c.deviceId!,c.model||c.ip);
      }
      for(const scope of ['lan','nvr'] as const)this.setViewLayout(scope,{...old,size,filter:''});
      // Upgrade only an existing matching source. The owner verified ch2/main offline from FIRE.
      const siblings=this.cameras().filter(c=>c.ip==='192.168.1.22'&&c.source==='camera');
      const first=siblings.find(c=>c.brand==='ezviz'&&c.protocol==='rtsp'&&c.channel===1&&!c.lensCrop&&['','/ch1/main','/Streaming/Channels/101'].includes(c.mainPath));
      if(first?.hasPassword&&!siblings.some(c=>c.channel===2||c.mainPath==='/ch2/main'||c.lensCrop)){
        this.putChannel({...first,name:first.name.replace(/ - Mắt [12]$/,'')+' - Mắt 1'},first.deviceId!,this.position());
        this.putChannel({...first,id:randomUUID(),name:first.name.replace(/ - Mắt [12]$/,'')+' - Mắt 2',channel:2,sourceId:'',mainPath:'/ch2/main',subPath:'/ch2/sub',
          ptz:undefined,mode:'off',crop:undefined,hidden:false},first.deviceId!,this.position());
        this.setViewLayout('lan',this.viewLayout('lan'));
        addedSecond=true;
      }
      if(this.db.prepare('PRAGMA foreign_key_check').get())throw Error('Migration tạo liên kết kênh không hợp lệ.');
      this.db.exec('PRAGMA user_version=4');
    });
    this.scoped=true;
    return {addedSecond};
  }
  private repairLayouts(){
    if(!this.scoped){this.writeLayout(this.layout());return;}
    for(const scope of ['lan','nvr'] as const)this.setViewLayout(scope,this.viewLayout(scope));
  }
  viewLayout(scope:ViewScope):ViewLayout {
    const row=this.db.prepare('SELECT data FROM view_layouts WHERE scope=?').get(scope);
    const parsed=(row?JSON.parse(String(row.data)):{slots:[],locked:false,sort:'manual',filter:'',size:this.settings().layout}) as ViewLayout;
    return {...this.normalizeLayout(parsed,scope),size:parsed.size,filter:scope==='nvr'?String(parsed.filter||''):''};
  }
  setViewLayout(scope:ViewScope,value:ViewLayout) {
    const layout={...this.normalizeLayout(value,scope),size:value.size,filter:scope==='nvr'&&this.nvr(value.filter)?value.filter:''};
    this.db.prepare('INSERT INTO view_layouts VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET data=excluded.data').run(scope,JSON.stringify(layout));
    return layout;
  }
  lastView():ViewScope {
    return this.db.prepare('SELECT scope FROM live_state WHERE id=1').get()?.scope==='nvr'?'nvr':'lan';
  }
  setLastView(scope:ViewScope){this.db.prepare('UPDATE live_state SET scope=? WHERE id=1').run(scope);}
  setQuality(id:string,quality:Quality){
    const c=this.camera(id);
    if(c)this.putChannel({...c,quality},c.deviceId!,this.position());
  }
  setHidden(id:string,hidden:boolean){
    const c=this.camera(id);
    if(c)this.putChannel({...c,hidden},c.deviceId!,this.position());
  }
  nvrs():NvrDevice[] {
    return this.db.prepare('SELECT n.id,n.name,d.config,length(d.secret) AS n FROM nvr_devices n JOIN physical_devices d ON d.id=n.id ORDER BY n.name').all()
      .map(row=>({...JSON.parse(String(row.config)),id:String(row.id),name:String(row.name),hasPassword:Number(row.n)>0}));
  }
  nvr(id:string){return id?this.nvrs().find(n=>n.id===id):undefined;}
  deletedNvrChannel(id:string,number:number) {
    return !!this.db.prepare('SELECT 1 FROM nvr_removed WHERE nvr_id=? AND number=?').get(id,number);
  }
  installNvr(c:CameraInput,name:string,rows:Camera[],restore:boolean) {
    return this.transaction(()=>{
      const prior=this.nvr(c.deviceId||'')||this.nvrs().find(n=>n.ip===c.ip&&n.rtspPort===c.rtspPort&&n.username===c.username);
      const id=prior?.id||randomUUID();
      const original=this.db.prepare('SELECT secret,config,revision FROM physical_devices WHERE id=?').get(id);
      let blob=original?.secret as Uint8Array|undefined||Buffer.alloc(0);
      if(c.password){
        if(!this.vault.isEncryptionAvailable())throw Error('Windows DPAPI chưa sẵn sàng.');
        blob=this.vault.encryptString(c.password);
      }
      if(!blob.byteLength)throw Error('Cần nhập thông tin xác thực đầu ghi.');
      const config=JSON.stringify(physical({...c,source:'nvr'}));
      const changed=!!original&&(config!==original.config||!!c.password);
      this.db.prepare('INSERT INTO physical_devices(id,config,secret,revision) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config,secret=excluded.secret,revision=excluded.revision')
        .run(id,config,blob,Number(original?.revision||0)+Number(changed));
      this.db.prepare('INSERT INTO nvr_devices VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name').run(id,name);
      const current=this.cameras().filter(camera=>camera.deviceId===id);
      let added=0,skipped=0;
      for(const row of rows) {
        if(current.some(camera=>camera.channel===row.channel||!!row.sourceId&&camera.sourceId===row.sourceId)||this.deletedNvrChannel(id,row.channel)&&!restore){skipped++;continue;}
        this.putChannel({...row,id:randomUUID(),name:row.name,mode:'off',hidden:false},id,this.position());
        this.db.prepare('DELETE FROM nvr_removed WHERE nvr_id=? AND number=?').run(id,row.channel);
        added++;
      }
      this.repairLayouts();
      return {id,added,skipped,changed};
    });
  }
  link(secondary:string,primary:string) {
    if(!primary){this.db.prepare('DELETE FROM channel_links WHERE secondary=?').run(secondary);return;}
    const a=this.camera(secondary),b=this.camera(primary);
    if(!a||!b||a.source!=='nvr'||b.source!=='camera')throw Error('Chỉ liên kết kênh NVR với camera LAN do bạn xác nhận.');
    this.db.prepare('INSERT INTO channel_links VALUES(?,?) ON CONFLICT(secondary) DO UPDATE SET primary_id=excluded.primary_id').run(secondary,primary);
  }
  linked(id:string){
    return this.scoped?String(this.db.prepare('SELECT primary_id FROM channel_links WHERE secondary=?').get(id)?.primary_id||''):'';
  }
  settings():Settings {
    const row=this.db.prepare('SELECT data FROM preferences WHERE id=1').get();
    return {...defaultSettings,...(row?JSON.parse(String(row.data)):{})};
  }
  setSettings(settings:Settings) {
    this.db.prepare('INSERT INTO preferences VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(JSON.stringify(settings));
  }
  migrateRecording115(){
    const prefs=this.settings();
    if(prefs.recordingEnabled===undefined)return;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(prefs.recordingEnabled===false)this.db.exec("UPDATE logical_channels SET data=json_set(data,'$.recordEnabled',json('false'))");
      delete prefs.recordingEnabled;this.setSettings(prefs);
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  recordPolicy(ids:string[],mode:'always'|'event',enabled:boolean,still?:boolean,convert=false){
    if(!Array.isArray(ids)||ids.length<1||ids.length>512||!['always','event'].includes(mode))throw Error('Chọn camera và chế độ ghi hợp lệ.');
    const cameras=[...new Set(ids)].map(id=>this.camera(id));
    if(cameras.some(c=>!c))throw Error('Một camera đã chọn không còn tồn tại.');
    if(enabled&&!convert&&cameras.some(c=>c?.mode==='schedule'))throw Error('Xác nhận trước khi đổi lịch ghi cũ.');
    const set=this.db.prepare("UPDATE logical_channels SET data=json_set(data,'$.mode',?,'$.recordEnabled',json(?),'$.still',json(?)) WHERE id=?");
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const c of cameras){
        if(!c)continue;
        set.run(c.mode==='schedule'&&!convert?c.mode:mode,String(enabled),String(still??c.still??c.mode==='hybrid'),c.id);
      }
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  recordings(from=0,to=Number.MAX_SAFE_INTEGER,cameraId=''):Recording[] {
    return this.db.prepare("SELECT * FROM recordings WHERE start>=? AND start<? AND (?='' OR cameraId=?) ORDER BY start DESC").all(from,to,cameraId,cameraId) as unknown as Recording[];
  }
  clip(id:string) { return this.db.prepare('SELECT * FROM recordings WHERE id=?').get(id) as Recording|undefined; }
  addClip(c:Recording) { this.db.prepare('INSERT OR IGNORE INTO recordings(id,cameraId,name,start,duration,bytes,path,root) VALUES(?,?,?,?,?,?,?,?)').run(c.id,c.cameraId,c.name,c.start,c.duration,c.bytes,c.path,c.root); }
  dropClip(id:string) { this.db.prepare('DELETE FROM recordings WHERE id=?').run(id); }
  beginRun(run:string,camera:Camera,root:string) { this.db.prepare('INSERT INTO pending VALUES(?,?,?,?)').run(run,camera.id,camera.name,root); }
  endRun(run:string) { this.db.prepare('DELETE FROM pending WHERE run=?').run(run); }
  runs() {return this.db.prepare('SELECT * FROM pending').all() as {run:string;cameraId:string;name:string;root:string}[];}
}
