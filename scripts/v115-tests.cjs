const {test}=require('node:test');
const assert=require('node:assert/strict');
const {copyFile,mkdtemp,stat,writeFile,readFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {migrate112}=require('../dist/main/settings112');
const {Media}=require('../dist/main/media');
const {Security}=require('../dist/main/security');
const {TempMedia}=require('../dist/main/temp115');
const {Telegram}=require('../dist/main/telegram');
const vault=require('./fixture-vault.cjs');
async function setup(){
 const root=await mkdtemp(join(resolve('..'),'v115-'));
 const s=new Store(root,vault);await s.upgrade(false);const ai=new SecurityStore(s.db);s.upgrade111();migrate112(s.db);
 let channel=0; const camera=(name,mode='event')=>s.save({id:'',name,ip:'192.168.1.90',brand:'imou',source:'camera',username:'admin',password:'fixture',model:'',protocol:'rtsp',rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',channel:++channel,mainPath:'/main',subPath:'/sub',mode,start:'10:00',end:'11:00'});
 return {root,s,ai,camera};
}
async function wait(check){
 for(let i=0;i<160;i++){const value=await check();if(value)return value;await delay(70);}
 throw Error('Fixture state timeout');
}
test('Layout solver supports 1–25, avoids overlap, and keeps four large plus nine small on the 13 tile pattern',async()=>{
 const ts=require('typescript'), src=await readFile('src/ui/layout115.ts','utf8');
 const exports={};new Function('exports',ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(exports);
 const verify=cells=>{
  for(let i=0;i<cells.length;i++){
   const a=cells[i];assert.ok(a.x>=0&&a.y>=0&&a.x+a.w<=1.00001&&a.y+a.h<=1.00001);
   for(const b of cells.slice(i+1))assert.ok(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)<=1e-8||Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)<=1e-8);
  }
 };
 for(const ratio of [16/9,4/3,21/9,3/4])for(let n=1;n<=25;n++){const cells=exports.solveLayout(n,n,'equal',ratio);assert.equal(cells.length,n);verify(cells);}
 const smart=exports.solveLayout(0,11,'auto',16/9);assert.equal(smart.length,13);assert.equal(smart.filter(c=>c.large).length,4);
 assert.ok(smart.every(c=>Math.abs(c.w/c.h-1)<1e-8));verify(smart);
 assert.equal(exports.solveLayout(0,11,'auto',4/3).length,11);
 for(const mode of ['priority','mixed','four'])verify(exports.solveLayout(13,11,mode,16/9));
});
test('Global recording disabled migrates to per-camera off with legacy schedule, credentials and layout kept; bulk rolls back on missing IDs',async()=>{
 const {s,camera}=await setup();
 try{
  const a=camera('Một','always'),b=camera('Hai','schedule');
  s.setSettings({...s.settings(),recordingEnabled:false});
  const bytes=s.db.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all();
  s.migrateRecording115();s.migrateRecording115();
  assert.equal(s.settings().recordingEnabled,undefined);
  assert.equal(s.camera(a.id).recordEnabled,false);assert.equal(s.camera(b.id).recordEnabled,false);
  assert.equal(s.camera(b.id).mode,'schedule');
  assert.throws(()=>s.recordPolicy([a.id,'missing'],'event',true));
  assert.equal(s.camera(a.id).recordEnabled,false);
  assert.throws(()=>s.recordPolicy([a.id,b.id],'event',true,undefined,false));
  s.recordPolicy([a.id,b.id],'event',true,undefined,true);
  assert.ok(s.cameras().every(c=>c.mode==='event'&&c.recordEnabled));
  assert.deepEqual(s.db.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all(),bytes);
 }finally{s.db.close();}
});
test('Real dimensions label the observed view without advertising an unsupported megapixel tier',async()=>{
 const {s,camera}=await setup(),id=camera('Fixture').id;
 const {ResolutionManager}=require('../dist/main/resolution117');
 const manager=new ResolutionManager(s,{authBlocked:()=>false,surveyProfiles:async()=>({profiles:[],options:[],error:''})});
 try{
  assert.deepEqual(manager.state(id).cameras[id].profiles,[]);
  manager.observe(id,'sd',640,360);manager.observe(id,'hd',2592,1944);manager.observe(id,'auto',4096,2160);
  const choices=manager.state(id).cameras[id].profiles;
  assert.equal(choices.length,2);assert.match(choices[0].label,/2592 × 1944 · 5.04 MP$/);
 }finally{await manager.close();s.db.close();}
});
test('Temporary quota, pinning, recovery, quality limits and expiration with a persisted queue',async()=>{
 const {root,s,ai}=await setup();
 const cache=new TempMedia(s.db,join(root,'cache','telegram-media')); new Telegram(ai,{cameras:()=>[],snapshot:async()=>undefined,storage:()=>({total:0,free:0})});
 try{
  cache.set({ramMb:32,diskMb:80,retainHours:1,preSeconds:10});
  const release=await cache.reserve(78_000_000);
  await assert.rejects(cache.reserve(10_000_000),/đầy/);release();
  const dir=await cache.rootPath(),id=randomUUID(),path=join(dir,id+'.jpg'),event=ai.event('','Sự kiện','motion',Date.now(),'Medium');
  await writeFile(path,Buffer.alloc(180));cache.register({id,path,root:dir,type:'jpg',bytes:180,time:event.start,eventId:event.id,cameraId:''});
  s.db.prepare('INSERT INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run('pending','123',event.id,'jpg',id,10,Date.now(),0,Date.now());
  await cache.clean(true);assert.equal((await stat(path)).size,180);
  const restarted=new TempMedia(s.db,dir);
  assert.ok(restarted.get(id));
  s.db.prepare('UPDATE temp_event_media SET expires=0 WHERE id=?').run(id);
  const unpin=restarted.pin(id);
  assert.equal(await restarted.clean(),0);assert.ok(restarted.get(id));unpin();
  assert.equal(await restarted.clean(),180);assert.equal(restarted.get(id),undefined);
  assert.equal(s.db.prepare('SELECT count(*) n FROM notification_queue').get().n,0);
  await assert.rejects(stat(path),{code:'ENOENT'});
 }finally{s.db.close();}
});
test('With disk recording off, AI event makes temporary JPEG and H.264 from real captured media and retries without deleting or duplicating', {skip:!process.env.FIRE_REAL114},async()=>{
 const fixture=JSON.parse(await readFile(process.env.FIRE_REAL114,'utf8'))[0];
 const {root,s,ai,camera}=await setup(),c=camera('Camera thử','off');
 const chat='777777777';
 ai.saveAi(c.id,{...ai.ai(c.id),level:'motion',notify:['motion'],telegram:true,media:true,sendPhoto:true,sendVideo:true});
 ai.botToken=()=> '123456:SYNTHETIC_TOKEN'; s.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true,chat,clipSeconds:20}),Buffer.from([1]));
 s.db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run(chat,'Tester');
 const media=new Media(resolve('runtime'));
 const security=new Security(ai,s,media,resolve('runtime'),root,(event,asset)=>bot.submit(event,asset));
 const sent=[],attempts=new Map();
 const bot=new Telegram(ai,{cameras:()=>[c],storage:()=>({total:0,free:0}),snapshot:async()=>undefined,
  cache:security.temps,prepare:(asset,seconds)=>security.telegramAsset(asset,seconds)},async (url,opts)=>{
   const kind=url.split('/').at(-1),n=(attempts.get(kind)||0)+1;attempts.set(kind,n);
   if(kind==='sendVideo'&&n===1)return Response.json({ok:false,error_code:429,parameters:{retry_after:1}},{status:429});
   if(kind==='sendPhoto'||kind==='sendVideo'){
    const file=opts.body.get(kind==='sendPhoto'?'photo':'video');
    assert.ok(file.size>100);sent.push([kind,file.size]);
   }
   return Response.json({ok:true,result:{message_id:42}});
  });
 security.rings.set(c.id,{available:true,extend:()=>false,stop:async()=>{},trigger(file,pre,post,complete){
  assert.equal(pre,10);assert.equal(post,10);
  void copyFile(fixture.path,file).then(()=>complete(file));return true;
 }});
 try{
  const frame=Buffer.alloc(416*234*3,120),now=Date.now(),f={id:c.id,events:new Map()};
  const event=security.emit(c,f,'motion',now,{sample:{pixels:frame,at:now}});
  const records=await wait(()=>{const r=security.temps.entries();return r.length===2?r:false;});
  assert.equal(ai.assets(event.id).length,0);
  assert.ok(records.every(m=>m.root.startsWith(root)&&m.eventId===event.id&&m.cameraId===c.id));
  const jpg=records.find(m=>m.type==='jpg'),mp4=records.find(m=>m.type==='mp4');
  const queueDue=()=>s.db.exec('UPDATE notification_queue SET due=0, created=created-20000');
  queueDue();await bot.dequeue();bot.globalSlot=0;bot.chatReady.clear();
  queueDue();await bot.dequeue();
  assert.equal(attempts.get('sendPhoto'),1);assert.equal(attempts.get('sendVideo'),1);
  await security.temps.clean();assert.ok(security.temps.get(mp4.id));
  bot.floodUntil=0;bot.globalSlot=0;bot.chatReady.clear();queueDue();await bot.dequeue();
  await wait(async()=>{await security.temps.clean();return !security.temps.get(mp4.id)&&!security.temps.get(jpg.id);});
  bot.submit(event,mp4);assert.equal(s.db.prepare("SELECT count(*) n FROM notification_queue WHERE type='mp4'").get().n,0);
  assert.deepEqual(sent.map(x=>x[0]),['sendPhoto','sendVideo']);
 }finally{await bot.stop();await security.stop();media.stop();s.db.close();}
});
