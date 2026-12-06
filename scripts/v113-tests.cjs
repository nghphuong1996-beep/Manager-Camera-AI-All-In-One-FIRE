const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {mkdtemp,mkdir,copyFile,writeFile,readFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {encode}=require('jpeg-js');
const {Store}=require('../dist/main/store');
const {SecurityStore,defaults}=require('../dist/main/security-store');
const {migrate112}=require('../dist/main/settings112');
const {Archive}=require('../dist/main/archive113');
const {probeVideo,rememberAsset}=require('../dist/main/recording113');
const {Telegram}=require('../dist/main/telegram');
const vault=require('./fixture-vault.cjs');
const media={ffmpeg:resolve('runtime/ffmpeg.exe'),ffprobe:resolve('runtime/ffprobe.exe')};
const operator=()=>mkdtemp(join(resolve('..'),'v113-'));
const delay=ms=>new Promise(done=>setTimeout(done,ms));
const camera={id:'',name:'Nguồn thử',source:'camera',brand:'ezviz',ip:'192.168.100.22',model:'test',username:'admin',
 password:'SYNTHETIC-113',onvifPort:80,onvifPath:'/onvif/device_service',rtspPort:554,protocol:'rtsp',channel:2,sourceId:'',
 mainPath:'/ch2/main',subPath:'',mode:'event',start:'00:00',end:'00:00'};
async function setup(dir){
 const s=new Store(dir,vault);await s.upgrade(false);const ai=new SecurityStore(s.db);s.upgrade111();migrate112(s.db);return {s,ai};
}
test('Exact layouts 1–25 and retained camera recording preferences',async()=>{
 const dir=await operator(),{s}=await setup(dir);
 try{
  const c=s.save({...camera,recordEnabled:false,still:true});
  assert.equal(s.camera(c.id).recordEnabled,false);
  assert.equal(s.camera(c.id).still,true);
  for(let n=0;n<=25;n++)for(const scope of ['lan','nvr']){
   s.setViewLayout(scope,{...s.viewLayout(scope),size:n});
   assert.equal(s.viewLayout(scope).size,n);
  }
 }finally{s.db.close();}
});
test('Real backed-up H.264 + H.265 event clips, Unicode path, unified timeline, recovery only with attribution and compatible output', {skip:!process.env.FIRE_REAL113},async()=>{
 const dir=await operator(),data=JSON.parse(await readFile(process.env.FIRE_REAL113,'utf8')),p=join(dir,'Lưu Trữ Camera');
 const root=join(p,'IMOU-FIRE-Events');await mkdir(root,{recursive:true});
 const {s,ai}=await setup(join(dir,'profile')),c=s.save(camera);
 const archive=new Archive(s,ai,media,join(dir,'playback-cache'));
 const assets=[];
 try{
  for(const item of data){
   const id=randomUUID(),path=join(root,id+'.mp4'),event=ai.event(c.id,'Nguồn đã ghi','person',Date.now(),'Medium');
   await copyFile(item.path,path);
   const verified=await probeVideo(media,path,true);assert.equal(verified.codec,item.codec);
   const asset={id,root,path,eventId:event.id,cameraId:c.id,bytes:verified.bytes,type:'mp4',time:event.start};
   ai.addMedia(asset);assets.push(asset);
  }
  const found=archive.list(Date.now()-60000,Date.now()+60000,c.id,'lan','event');
  assert.equal(found.rows.length,2);
  for(const asset of assets){
   const player=await archive.open(asset.id);
   assert.ok(player.duration>0);
   if(player.compatible){const file=await archive.file(player.url.split('/').at(-1));assert.ok(file);assert.equal((await probeVideo(media,file.path,true)).codec,'h264');}
  }
  const candidate=assets[0],orphan=join(root,randomUUID()+'.mp4');
  await copyFile(candidate.path,orphan);
  s.db.prepare('DELETE FROM event_media WHERE id=?').run(candidate.id);
  rememberAsset(s,candidate.id,candidate);
  const summary=await archive.recover(p,true,join(dir,'profile'));
  assert.equal(summary.recovered,1);assert.equal(summary.orphan,1);assert.ok(ai.media(candidate.id));
  assert.deepEqual(await readFile(orphan),await readFile(candidate.path));
  assert.equal(await archive.writable(p),true);
 }finally{await archive.close();s.db.close();}
});
test('Telegram photo permission and mapping, photo validation, independent urgent/text/photo/video lanes and dedup',async()=>{
 const dir=await operator(),{s,ai}=await setup(dir);
 const c=s.save(camera),n=s.save({...camera,source:'nvr',ip:'192.168.100.4',name:'Kênh NVR'});
 const chat='12345678',root=join(dir,'IMOU-FIRE-Events');
 await mkdir(root);s.db.prepare("INSERT INTO authorized_chats VALUES(?,?)").run(chat,'Mock');
 s.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true,chat}),Buffer.from([1]));
 ai.botToken=()=> '12345678:TEST_CREDENTIAL_NOT_REAL';
 ai.saveAi(c.id,{...defaults,notify:['person','fall'],media:false,sendPhoto:true,sendVideo:true});
 ai.saveAi(n.id,{...defaults,notify:['person'],media:false,sendPhoto:false,sendVideo:false});
 const entered=[],sent=[];
 const bot=new Telegram(ai,{cameras:()=>s.cameras(),storage:()=>({total:0,free:0}),snapshot:async()=>undefined},async(url,params)=>{
  const method=url.split('/').at(-1);entered.push([method,Date.now()]);
  if(method==='sendVideo')await delay(2100);
  if(method==='sendPhoto')assert.ok(params.body.get('photo').size>100);
  const text=params.body instanceof FormData?params.body.get('caption'):JSON.parse(params.body).text;
  assert.match(String(text),/Manager Camera AI All In One/);
  sent.push([method,Date.now()]);
  return Response.json({ok:true,result:{message_id:entered.length}});
 });
 try{
  const old=ai.event(c.id,'Camera', 'person', Date.now()-17000,'Medium');
  const make=async(event,type,payload,cameraId=event.cameraId)=>{
   const id=randomUUID(),path=join(root,id+'.'+type);
   await writeFile(path,payload);
   const asset={id,path,root,type,bytes:payload.length,cameraId,eventId:event.id,time:event.start};ai.addMedia(asset);return asset;
  };
  const video=await make(old,'mp4',Buffer.from('mock upload only'));
  bot.submit(old,video);const uploading=bot.dequeue();await delay(1200);
  const alert=ai.event(c.id,c.name,'fall',Date.now(),'Emergency');bot.submit(alert);await bot.dequeue();
  assert.equal(sent[0][0],'sendMessage');
  assert.ok(!sent.some(([op])=>op==='sendVideo'));
  await uploading;await delay(350);
  const pix=Buffer.alloc(40*30*4,120);
  for(let i=0;i<pix.length;i+=16)pix[i]=240;
  const jpeg=encode({data:pix,width:40,height:30},78).data;
  const event=ai.event(c.id,c.name,'person',Date.now(),'Medium'),wrong=await make(event,'jpg',jpeg,n.id);
  bot.submit(event,wrong);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM notification_queue WHERE type='jpg'").get().n,0);
  const photo=await make(event,'jpg',jpeg);
  bot.submit(event);bot.submit(event,photo);bot.submit(event,photo);await bot.dequeue();
  assert.equal(sent.filter(([op])=>op==='sendPhoto').length,1);
  bot.submit(event,photo);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM notification_queue").get().n,0);
  const denied=ai.event(n.id,n.name,'person',Date.now(),'Medium');
  bot.submit(denied,await make(denied,'jpg',jpeg));assert.equal(s.db.prepare("SELECT count(*) AS n FROM notification_queue").get().n,0);
  assert.equal(bot.diagnostics().grouped.find(row=>row.type==='mp4').count,1);
  console.log('Mock queue timing ms (urgent start since upload start, upload total):',entered.find(([op])=>op==='sendMessage')[1]-entered[0][1],sent.find(([op])=>op==='sendVideo')[1]-entered[0][1]);
 }finally{await bot.stop();s.db.close();}
});
test('A V1.1.2 writer can export a .firebackup that V1.1.3 restores after rebranding',{skip:!process.env.FIRE_OLD112_JS},async()=>{
 const dir=await operator(),{s}=await setup(join(dir,'one')),{s:target}=await setup(join(dir,'two'));
 const old=require(join(process.env.FIRE_OLD112_JS,'portable-backup.js'));
 const {PortableBackup}=require('../dist/main/portable-backup');
 try{
  const saved=s.save(camera);const file=join(dir,'old.firebackup'),pass='SYNTHETIC back-compatible password';
  await new old.PortableBackup(s.db,join(dir,'one'),vault).export(file,pass,'config',[]);
  const portable=new PortableBackup(target.db,join(dir,'two'),vault),info=await portable.inspect(file,pass);
  const plan=await portable.prepare(file,pass,'merge',info.groups,'');
  const destination=join(dir,'restored.sqlite');await portable.stage(plan,destination);
  const check=new DatabaseSync(destination,{readOnly:true});
  try{assert.ok(check.prepare('SELECT id FROM logical_channels WHERE id=?').get(saved.id));assert.ok(check.prepare('SELECT length(secret) AS n FROM physical_devices WHERE id=?').get(saved.deviceId).n>0);}
  finally{check.close();}
 }finally{s.db.close();target.db.close();}
});
