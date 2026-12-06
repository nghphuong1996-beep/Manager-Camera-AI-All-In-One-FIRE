
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
require('./fixture-vault.cjs');
const {profile}=require('../dist/main/control');
const {LocalVerificationHistory}=require('../dist/main/verification123');
const {SecurityStore}=require('../dist/main/security-store');
const {Telegram}=require('../dist/main/telegram');
const {TempMedia}=require('../dist/main/temp115');
const {resolve}=require('node:path');

test('dual-lens PTZ follows the one matching video source across documented RTSP URI shapes',async()=>{
 const camera={ip:'192.168.1.22',brand:'ezviz',source:'camera',protocol:'rtsp',rtspPort:554,channel:2,mainPath:'/ch2/main'};
 const p=(token,sourceId,ptzToken='')=>({token,sourceId,ptzToken});
 const uriFor=async(_camera,_device,source)=>'rtsp://192.168.1.22:554'+source.token;
 const sources=[{id:'fixed',profiles:1},{id:'motor',profiles:2}],profiles=[
  p('/Streaming/Channels/101','fixed'),
  p('/Streaming/Channels/201?transportmode=unicast','motor'),
  p('/Streaming/Channels/202','motor','motor-conf'),
 ];
 const device={ptz:{},sources,profiles};
 assert.equal((await profile(camera,device,uriFor)).ptzToken,'motor-conf');
 assert.equal(await profile({...camera,channel:1,mainPath:'/ch1/main'},device,uriFor),undefined);
 assert.equal(await profile(camera,{...device,profiles:[...profiles,p('/ch2/main','fixed','wrong')]},uriFor),undefined);
 assert.equal(await profile({...camera,lensCrop:{}},device,uriFor),undefined);
});
test('stationary recognition needs three separate corroborating skeletons and keeps thresholds for weak evidence',()=>{
 const judge=new LocalVerificationHistory(true),box={label:'person',x:.2,y:.2,w:.24,h:.5,score:.86};
 const track={id:'stationary',box};
 judge.update(1500,[track],[box],{box,quality:.91,tilt:0,skeleton:2});
 judge.update(1500,[track],[box],{box,quality:.91,tilt:0,skeleton:2});
 judge.update(2100,[track],[box],{box,quality:.92,tilt:1,skeleton:2});
 assert.equal(judge.person(track.id,box,2100),undefined);
 judge.update(2700,[track],[box],{box,quality:.94,tilt:1,skeleton:2});
 assert.equal(judge.person(track.id,box,2700).method,'pose');
 judge.clear();
 for(const at of [3000,3600,4200])judge.update(at,[track],[box],{box,quality:.87,tilt:0,skeleton:1});
 assert.equal(judge.person(track.id,box,4200),undefined);
});
test('pending or uncertain events stay quiet and optional fallback deduplicates after final clip failure',async()=>{
 const db=new DatabaseSync(':memory:'),prefs=new SecurityStore(db),camera={id:'lens-2',name:'Mắt 2'},chat='890123';
 prefs.botToken=()=> '1:FIXTURE_NOT_REAL_TOKEN_890123';
 prefs.saveAi(camera.id,{...prefs.ai(camera.id),notify:['person'],telegram:true,sendVideo:true,media:true});
 db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run(chat,'Fixture');
 const settings={enabled:true,media:true,chat,clipSeconds:20,verifiedFallback:false};
 const save=()=>db.prepare('INSERT OR REPLACE INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify(settings),Buffer.from([1]));
 save();
 const cache=new TempMedia(db,resolve('../backup-122-hotfix2/fixture-cache'));
 const outbound=[];
 const bot=new Telegram(prefs,{videoPrimary:true,cache,cameras:()=>[camera],storage:()=>({total:0,free:0}),snapshot:async()=>undefined},async(url,options)=>{
  outbound.push({method:url.split('/').at(-1),body:JSON.parse(options.body)});
  return Response.json({ok:true,result:{message_id:42}});
 });
 try{
  const verified=prefs.event(camera.id,camera.name,'person',Date.now(),'Medium',{verification:{version:1,method:'pose'}});
  const uncertain=prefs.event(camera.id,camera.name,'person',Date.now(),'Medium');
  bot.clipFailed(verified,'Tệp chưa hoàn tất.');await bot.dequeue();
  assert.equal(outbound.length,0);
  settings.verifiedFallback=true;save();
  bot.submit(verified);bot.clipFailed(uncertain,'Tệp chưa hoàn tất.');await bot.dequeue();
  assert.equal(outbound.length,0);
  bot.clipFailed(verified,'FFmpeg không hoàn tất MP4.');bot.clipFailed(verified,'FFmpeg không hoàn tất MP4.');
  await bot.dequeue();assert.equal(outbound.length,1);assert.equal(outbound[0].method,'sendMessage');
  assert.match(outbound[0].body.text,/AI cục bộ đã xác minh.*Video chưa khả dụng.*FFmpeg/);
  bot.clipFailed(verified,'Trùng.');bot.globalSlot=0;bot.chatReady.clear();await bot.dequeue();
  assert.equal(outbound.length,1);
  const rows=bot.eventDiagnostics(camera.id,Date.now()-60000,Date.now()+60000,'review');
  assert.equal(rows.length,1);assert.equal(rows[0].id,uncertain.id);
 }finally{await bot.stop();db.close();}
});

test('several events on the same camera wait independently and expire with the correct event ID',async()=>{
 const {Security}=require('../dist/main/security');
 const db=new DatabaseSync(':memory:'),prefs=new SecurityStore(db);
 const camera={id:'lens-2',name:'Mắt 2',mode:'off'};
 prefs.saveAi(camera.id,{...prefs.ai(camera.id),level:'person',notify:['person'],sendVideo:true,media:true});
 db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true}),Buffer.from([1]));
 db.exec("CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT NOT NULL,secret BLOB NOT NULL DEFAULT X'')");
 const security=new Security(prefs,{},{},resolve('runtime'),resolve('../backup-122-hotfix2'),()=>{});
 const failures=[];
 security.onClipFailure=(event,reason)=>failures.push([event.id,reason]);
 const now=Date.now(),id=Array.from({length:2},(_,n)=>prefs.event(camera.id,camera.name,'person',now+n,'Medium'));
 try{
  for(const event of id)await security.clip(camera,event,event.start);
  assert.equal(security.clipWaiting.get(camera.id).size,2);
  security.flushClipRequests(camera,{available:false},now+19000);
  assert.deepEqual(failures.map(item=>item[0]),id.map(event=>event.id));
  assert.equal(security.clipWaiting.has(camera.id),false);
  assert.ok(id.every(event=>security.temps.known(event.id,'mp4').state.includes('Hết thời gian')));
 }finally{await security.stop();db.close();}
});
