const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createCipheriv,createDecipheriv,randomBytes,randomUUID}=require('node:crypto');
const {createServer}=require('node:http');
const {copyFile,mkdir,mkdtemp,readFile,stat,writeFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {DataHome,verifyDatabase,databaseName}=require('../dist/main/data-home');
const {migrate112,readFire,writeFire}=require('../dist/main/settings112');
const {PortableBackup}=require('../dist/main/portable-backup');
const {managedClip}=require('../dist/main/recorder');
const {safeAsset}=require('../dist/main/security');
const {Telegram}=require('../dist/main/telegram');
const {onvif,onvifURL}=require('../dist/main/onvif');
const {Control}=require('../dist/main/control');
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
const scratch=()=>mkdtemp(join(resolve('..'),'v112-'));
const vault=()=>{
 const key=randomBytes(32);
 return {isEncryptionAvailable:()=>true,encryptString(text){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  return Buffer.concat([iv,cipher.update(text,'utf8'),cipher.final(),cipher.getAuthTag()]);
 },decryptString(data){
  const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12));cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(12,-16)),cipher.final()]).toString('utf8');
 }};
};
async function profile(dir,secret){
 const source=new Store(dir,secret);
 await source.upgrade(false);new SecurityStore(source.db);source.upgrade111();migrate112(source.db);verifyDatabase(source.db);
 return source;
}
const cam={id:'',name:'Kiểm thử camera lưu trữ',source:'camera',brand:'ezviz',ip:'192.168.100.22',username:'admin',password:'SYNTHETIC-VERIFICATION',
 onvifPort:80,onvifPath:'/onvif/device_service',rtspPort:554,model:'fixture',mainPath:'/ch1/main',subPath:'/ch1/sub',channel:1,
 protocol:'rtsp',mode:'off',start:'00:00',end:'00:00',aspect:'standard',fit:'stretch',fitExplicit:true};
test('Schema 4 from the installed profile upgrades on a copy; its pre-upgrade snapshot, IDs and DPAPI bytes survive', {skip:!process.env.FIRE_V111_DB},async()=>{
 const dir=await scratch(),source=process.env.FIRE_V111_DB;
 const fresh=join(dir,databaseName);await copyFile(source,fresh);
 const original=new DatabaseSync(source,{readOnly:true}),s=new Store(dir,vault());
 const home=new DataHome(dir);
 try{
  assert.equal(verifyDatabase(original),4);
  const saved=await home.snapshot(s.db,'pre-upgrade');assert.ok(saved);
  migrate112(s.db);migrate112(s.db);
  assert.equal(verifyDatabase(s.db),5);
  for(const name of ['physical_devices','logical_channels','telegram_settings','authorized_chats','view_layouts','event_media','events','favorite_scenes','recordings']){
   const sql='SELECT * FROM '+name+(name==='recordings'?' ORDER BY start,id':'');
   const rows=s.db.prepare(sql).all();
   if(name==='recordings')for(const row of rows)delete row.fileBirth;
   assert.deepEqual(rows,original.prepare(sql).all());
  }
  assert.equal(verifyDatabase(original),4);
 }finally{s.db.close();original.close();}
});
test('Versioned FIRE archive authenticates, rewraps camera/NVR/Telegram across vaults, restores independent channels and streams assets',async()=>{
 const dir=await scratch(),one=vault(),two=vault(),from=await profile(join(dir,'origin'),one),to=await profile(join(dir,'target'),two);
 try{
  const c=from.save(cam),other=from.save({...cam,id:'',deviceId:c.deviceId,name:'Mắt 2',channel:2,mainPath:'/ch2/main',subPath:'',password:''});
  const n=from.save({...cam,id:'',source:'nvr',ip:'192.168.100.4',name:'NVR',mainPath:'/stream/1',password:'SYNTHETIC-NVR'});
  from.db.prepare('INSERT OR IGNORE INTO nvr_devices VALUES(?,?)').run(n.deviceId,'NVR');
  from.db.prepare('INSERT INTO channel_links VALUES(?,?)').run(n.id,c.id);
  from.db.prepare('INSERT INTO channel_controls(channel_id,preferences) VALUES(?,?)').run(c.id,JSON.stringify({mic:'old id',speaker:'old id',protocol:'onvif'}));
  from.db.prepare('INSERT INTO favorite_scenes VALUES(?,?,?,?,?)').run(randomUUID(),c.id,'Vị trí',JSON.stringify({thumbnail:'data:image/jpeg;base64,dGVzdA=='}),0);
  from.setViewLayout('lan',{...from.viewLayout('lan'),slots:[other.id,null,c.id],locked:true});
  writeFire(from.db,'lastTab','settings');writeFire(from.db,'backup',{period:'exit',folder:'C:\\elsewhere'},one.encryptString('auto-source-password'));
  const token='123456789:SYNTHETIC_TELEGRAM_TOKEN';
  from.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,name:'Demo',chat:'123456'}),one.encryptString(token));
  from.db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run('123456','Allowed');
  const event=randomUUID(),img=randomUUID(),clipId=randomUUID(),recRoot=join(dir,'IMOU-FIRE-Recordings'),eventRoot=join(dir,'IMOU-FIRE-Events');
  await mkdir(recRoot);await mkdir(eventRoot);
  const recordingPath=join(recRoot,randomUUID()+'_00000001.mp4'),imagePath=join(eventRoot,img+'.jpg');
  const video=randomBytes(2*1024*1024+95),jpeg=randomBytes(50);
  await writeFile(recordingPath,video);await writeFile(imagePath,jpeg);
  from.addClip({id:clipId,cameraId:c.id,name:c.name,start:Math.round((await stat(recordingPath)).birthtimeMs),duration:12,bytes:video.length,path:recordingPath,root:recRoot});
  from.db.prepare('INSERT INTO events(id,cameraId,name,kind,start,last,severity) VALUES(?,?,?,?,?,?,?)').run(event,c.id,c.name,'person',400,400,'none');
  from.db.prepare('INSERT INTO event_media VALUES(?,?,?,?,?,?,?,?)').run(img,event,other.id,'jpg',imagePath,eventRoot,jpeg.length,400);
  const backup=new PortableBackup(from.db,join(dir,'origin'),one),restore=new PortableBackup(to.db,join(dir,'target'),two);
  const password='SYNTHETIC archive pass 112',file=join(dir,'complete.firebackup');
  assert.equal((await backup.export(file,password,'data',[])).assets,2);
  const encoded=await readFile(file);
  for(const secret of [password,cam.password,token,'SYNTHETIC-NVR','auto-source-password'])assert.equal(encoded.includes(Buffer.from(secret)),false);
  await assert.rejects(restore.inspect(file,'incorrect password'),/Sai mật khẩu/);
  const tamper=join(dir,'corrupt.firebackup');encoded[encoded.length-1]^=128;await writeFile(tamper,encoded);
  await assert.rejects(restore.inspect(tamper,password),/Sai mật khẩu/);
  const verified=await restore.inspect(file,password);assert.equal(verified.telegram,true);assert.equal(verified.files,2);
  const existing=to.save({...cam,id:'',name:'Tên máy đích',password:'SYNTHETIC-DEST'});
  const home=new DataHome(join(dir,'target'));await home.prepare();
  const plan=await restore.prepare(file,password,'merge',verified.groups,dir),stage=join(dir,'staged.sqlite');
  await restore.stage(plan,stage);await home.queueRestore(stage,true);to.db.close();assert.equal((await home.prepare()).restored,true);
  const imported=await profile(home.root,two);
  try{
   assert.equal(imported.cameras().length,3);assert.equal(imported.camera(existing.id).name,c.name);
   assert.equal(imported.password(existing.deviceId),cam.password);assert.equal(imported.password(n.deviceId),'SYNTHETIC-NVR');
   assert.equal(imported.camera(existing.id).aspect,'standard');assert.equal(imported.camera(existing.id).fit,'stretch');
   assert.equal(imported.linked(n.id),existing.id);assert.equal(imported.viewLayout('lan').slots[2],existing.id);
   assert.equal(JSON.parse(imported.db.prepare('SELECT preferences FROM channel_controls').get().preferences).mic,undefined);
   assert.equal(imported.db.prepare('SELECT channel_id FROM favorite_scenes').get().channel_id,existing.id);
   const bot=imported.db.prepare('SELECT * FROM telegram_settings').get();
   assert.equal(two.decryptString(Buffer.from(bot.secret)),token);
   assert.throws(()=>one.decryptString(Buffer.from(bot.secret)));
   assert.equal(JSON.parse(bot.data).enabled,false);
   assert.equal(JSON.parse(bot.data).needsActivation,true);
   assert.equal(imported.db.prepare('SELECT id FROM authorized_chats').get().id,'123456');
   assert.equal(readFire(imported.db,'lastTab',''),'settings');
   assert.equal(readFire(imported.db,'backup',{}).period,'off');
   const clip=imported.clip(clipId);
   assert.equal(clip.start,from.clip(clipId).start);assert.equal((await managedClip(clip)).size,video.length);
   assert.deepEqual(await readFile(clip.path),video);
   const image=new SecurityStore(imported.db).media(img);
   assert.equal((await safeAsset(image)).size,jpeg.length);
   assert.deepEqual(await readFile(image.path),jpeg);
   assert.ok((await home.listing()).some(b=>b.name.startsWith('pre-restore')));
  }finally{imported.db.close();}
 }finally{from.db.close();try{to.db.close();}catch{}}
});
test('Custom NVR-only package preserves existing LAN device and excludes the LAN credential',async()=>{
 const dir=await scratch(),one=vault(),two=vault(),from=await profile(join(dir,'origin'),one),to=await profile(join(dir,'target'),two);
 try{
  const LAN=to.save(cam);from.save({...cam,ip:'192.168.100.3'});
  const n=from.save({...cam,source:'nvr',ip:'192.168.100.4',name:'NVR'});
  from.db.prepare('INSERT OR IGNORE INTO nvr_devices VALUES(?,?)').run(n.deviceId,'NVR');
  const file=join(dir,'nvr.firebackup'),pass='test-password-for-NVR';
  const backup=new PortableBackup(from.db,join(dir,'origin'),one),restore=new PortableBackup(to.db,join(dir,'target'),two);
  await backup.export(file,pass,'custom',['nvr']);
  const info=await restore.inspect(file,pass);
  assert.deepEqual(info.groups,['nvr']);assert.equal(info.counts.physical_devices,1);
  const plan=await restore.prepare(file,pass,'replace',['nvr'],'');
  const stage=join(dir,'stage.sqlite');await restore.stage(plan,stage);
  const db=new DatabaseSync(stage,{readOnly:true});
  try{assert.equal(verifyDatabase(db),5);assert.ok(db.prepare('SELECT id FROM logical_channels WHERE id=?').get(LAN.id));
   assert.ok(db.prepare('SELECT id FROM nvr_devices WHERE id=?').get(n.deviceId));}finally{db.close();}
 }finally{from.db.close();to.db.close();}
});
test('Telegram worker yields after HTTP 409 without retry, and exposes the conflict',async()=>{
 const dir=await scratch(),v=vault(),s=await profile(dir,v);
 const security=new SecurityStore(s.db);
 security.botToken=()=> '123456789:SYNTHETIC_TELEGRAM_TOKEN';security.telegram=()=>({enabled:true,media:false});
 let polls=0;
 const bot=new Telegram(security,{cameras:()=>[],storage:()=>({total:0,free:0}),snapshot:async()=>undefined},async(url)=>{
  if(url.endsWith('/getUpdates'))polls++;
  return new Response('{"ok":false,"error_code":409}',{status:409});
 });
 try{bot.start();await sleep(2200);assert.equal(polls,1);assert.match(bot.status().lastError,/409/);}
 finally{bot.stop();s.db.close();}
});
test('Media 2 discovery maps PTZ to a matching ONVIF source and never moves the fixed eye',async()=>{
 const dir=await scratch(),v=vault(),s=await profile(dir,v),ops=[];
 const root='http://127.0.0.1';
 const server=createServer(async(req,res)=>{
  let request='';for await(const b of req)request+=b;
  const method=/<s:Body><m:(\w+)/.exec(request)?.[1];ops.push([method,request.includes('motorProfile')]);
  const p='<Configurations><VideoSource><SourceToken>motor</SourceToken></VideoSource><VideoEncoder><Resolution><Width>1920</Width><Height>1080</Height></Resolution></VideoEncoder><PTZ token="node-config"><NodeToken>motor-node</NodeToken></PTZ></Configurations>';
  const answers={
   GetServices:'<Service><Namespace>http://www.onvif.org/ver20/media/wsdl</Namespace><XAddr>'+root+':'+server.address().port+'/m2</XAddr></Service><Service><Namespace>http://www.onvif.org/ver20/ptz/wsdl</Namespace><XAddr>'+root+':'+server.address().port+'/ptz</XAddr></Service>',
   GetCapabilities:'<Capabilities/>',
   GetProfiles:'<Profiles token="fixedProfile"><Configurations><VideoSource><SourceToken>fixed</SourceToken></VideoSource></Configurations></Profiles><Profiles token="motorProfile">'+p+'</Profiles>',
   GetStreamUri:'<Uri>rtsp://127.0.0.1:554/ch'+(request.includes('motorProfile')?2:1)+'/main</Uri>',
   GetDeviceInformation:'<Model>Fixture</Model><FirmwareVersion>1.2</FirmwareVersion>',
   GetStatus:'<PTZStatus/>',GetNodes:'<PTZNode token="motor-node"/>',GetPresets:'',
   GetConfigurations:'<PTZConfiguration token="node-config"><NodeToken>motor-node</NodeToken></PTZConfiguration>',
   GetConfigurationOptions:'<PTZConfigurationOptions><Spaces><ContinuousPanTiltVelocitySpace><XRange><Min>-1</Min><Max>1</Max></XRange><YRange><Min>-1</Min><Max>1</Max></YRange></ContinuousPanTiltVelocitySpace></Spaces></PTZConfigurationOptions>',
   ContinuousMove:'',Stop:'',
  };
  res.end('<Envelope><Body><'+method+'Response>'+(answers[method]||'')+'</'+method+'Response></Body></Envelope>');
 });
 await new Promise(done=>server.listen(0,'127.0.0.1',done));
 const control=new Control(s,{audioCapabilities:async()=>({input:false,output:false,codecs:[]}),stopTalk:()=>{}},()=>{});
 try{
  const fixed=s.save({...cam,ip:'127.0.0.1',onvifPort:server.address().port});
  const motor=s.save({...cam,ip:'127.0.0.1',onvifPort:server.address().port,deviceId:fixed.deviceId,channel:2,mainPath:'/ch2/main'});
  const device=await onvif(s.device(motor.id),false);
  assert.equal(device.sources.length,2);
  assert.match(await onvifURL({...s.device(motor.id),sourceId:'motor'},device,'hd'),/\/ch2\/main$/);
  assert.equal((await control.inspect(fixed.id)).capabilities.pan,false);
  const proof=await control.inspect(motor.id);
  assert.equal(proof.capabilities.pan,true);assert.match(proof.capabilities.diagnostic,/Cần xác nhận motor/);
  await control.hold(motor.id,1,0,0,.5);await control.end(motor.id);
  assert.deepEqual(ops.filter(([op])=>op==='ContinuousMove'),[['ContinuousMove',true]]);
  const remapTarget=s.save({...cam,ip:'127.0.0.1',onvifPort:server.address().port,deviceId:fixed.deviceId,name:'Video có route riêng',channel:3,mainPath:'/other'});
  control.savePrefs(remapTarget.id,{protocol:'onvif',mapping:{owner:motor.id,profile:'motorProfile',source:'motor',node:'motor-node',confirmed:false}});
  assert.equal((await control.inspect(remapTarget.id)).capabilities.pan,false);
  control.savePrefs(remapTarget.id,{protocol:'onvif',mapping:{owner:motor.id,profile:'motorProfile',source:'motor',node:'motor-node',confirmed:true}});
  assert.equal((await control.inspect(remapTarget.id)).capabilities.pan,true);
  await control.hold(remapTarget.id,1,0,0,.5);await control.end(remapTarget.id);
  assert.equal(s.camera(remapTarget.id).mainPath,'/other');
  assert.deepEqual(ops.filter(([op])=>op==='ContinuousMove'),[['ContinuousMove',true],['ContinuousMove',true]]);
  control.savePrefs(motor.id,{protocol:'off'});assert.equal(control.read(motor.id).capabilities.pan,false);
  await assert.rejects(control.hold(motor.id,1,0,0,.5));
 }finally{await control.close();server.closeAllConnections();await new Promise(done=>server.close(done));s.db.close();}
});

test('Automatic exit backup uses protected password and retains only its registered files',async()=>{
 const dir=await scratch(),v=vault(),s=await profile(join(dir,'local'),v);
 const manager=new PortableBackup(s.db,join(dir,'local'),v);
 try{
  const outside=join(dir,'FIRE-auto-2025-01-01-'+randomUUID()+'.firebackup');
  await writeFile(outside,'independent file');
  const password='synthetic scheduler password';
  manager.configure({period:'exit',folder:dir,retain:1,groups:['app']},password);
  await manager.shutdown();const first=manager.status().history[0];
  assert.ok(first?.path);assert.equal((await manager.inspect(first.path,password)).groups[0],'app');
  await manager.shutdown();const second=manager.status().history[0];
  await assert.rejects(stat(first.path),{code:'ENOENT'});
  assert.notEqual(second.path,first.path);
  assert.equal((await readFile(outside,'utf8')),'independent file');
 }finally{s.db.close();}
});
