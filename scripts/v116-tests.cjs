const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile,mkdtemp,mkdir,stat,copyFile}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {randomUUID}=require('node:crypto');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {migrate112}=require('../dist/main/settings112');
const {Telegram}=require('../dist/main/telegram');
const {HybridAi}=require('../dist/main/gemini115');
const vault=require('./fixture-vault.cjs');
const key='fixture_Gemini_SingleKey_012345678901';
const rotated='fixture_Gemini_RotatedKey_01234567890';

async function initialize(){
 const root=await mkdtemp(join(resolve('..'),'v116-')),store=new Store(root,vault);await store.upgrade(false);
 const ai=new SecurityStore(store.db);store.upgrade111();migrate112(store.db);
 let channel=0;
 const camera=(brand='imou')=>store.save({id:'',name:'Kênh '+(channel+1),ip:'192.168.1.90',brand,source:'camera',username:'admin',password:'fixture',
  model:'',protocol:'rtsp',rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',channel:++channel,mainPath:'/main',subPath:'/sub',mode:'off',start:'00:00',end:'00:00'});
 return {root,store,ai,camera};
}
const answer=e=>JSON.stringify({eventId:e.id,eventType:e.kind,personPresent:true,personCountEstimate:1,vehiclePresent:false,animalPresent:false,motionPresent:true,
 observableAction:'Đứng trước cổng',suspectedFall:null,personLyingStill:false,possibleFalseAlarm:false,evidenceDescription:'Có hình người',uncertainty:'low',
 suggestedAlertLevel:'medium',vietnameseSummary:'Một người đang đứng trước cổng.'});
const still=[{mime:'image/jpeg',bytes:Buffer.alloc(100),at:Date.now()}];

test('The screenshot path Auto → 13 returns the canonical 4 main, 4 right and 5 bottom cells across aspect ratios',async()=>{
 const ts=require('typescript'),text=await readFile('src/ui/layout115.ts','utf8'),api={};
 new Function('exports',ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(api);
 for(const aspect of [4/3,16/9,1.82,21/9]){
  const result=api.solveLayout(13,11,'auto',aspect);
  assert.deepEqual(result,api.thirteen());
  assert.equal(result.filter(x=>x.large).length,4);
  assert.equal(result.slice(4,8).every(x=>x.x===.8&&x.y<.8&&x.w===.2),true);
  assert.equal(result.slice(8).every(x=>x.y===.8&&x.h===.2),true);
 }
 assert.ok(api.solveLayout(13,11,'equal',16/9).every(x=>!x.large));
});

test('One shared client for 11 channels, explicit atomic apply, key rotation, revoke and shared usage statistics',async()=>{
 const {store,ai,camera}=await initialize();
 const cameras=Array.from({length:11},(_,i)=>camera(i%2?'ezviz':'imou'));
 const clients=[];
 const options={camera:id=>!!store.camera(id),cameras:()=>store.cameras().map(c=>c.id),video:async()=>Buffer.alloc(0),notify:()=>{}};
 const hybrid=new HybridAi(store.db,vault,options,secret=>{
  clients.push(secret);
  return {models:async()=>['gemini-2.5-flash-lite'],generate:async(_model,_media,event)=>({text:answer(event),tokens:120})};
 });
 try{
  hybrid.configure({enabled:true,mode:'image',daily:12,perCamera:1},key);
  assert.equal(hybrid.state().allowed.length,0);
  assert.throws(()=>hybrid.configure({enabled:true},rotated,{scope:'all',confirmed:false}),/Xác nhận/);
  assert.equal(vault.decryptString(store.db.prepare('SELECT secret FROM gemini_secret').get().secret),key);
  const applied=hybrid.configure({},undefined,{scope:'all',confirmed:true});
  assert.equal(applied.cameraCount,11);assert.equal(applied.allowed.length,11);
  assert.equal(applied.settings.scope,'all');
  const run=c=>hybrid.inspect(ai.event(c.id,c.name,'person',Date.now(),'Medium'),still);
  for(const c of cameras)assert.equal((await run(c)).status,'Gemini đã xác minh');
  assert.deepEqual(clients,[key]);
  assert.match((await run(cameras[0])).error,/giới hạn/);
  const stats=hybrid.state();
  assert.equal(stats.requests,11);assert.equal(stats.images,11);assert.equal(stats.videos,0);
  assert.equal(stats.tokens,1320);assert.equal(stats.completed,11);assert.equal(stats.failed,1);
  assert.ok(stats.perCamera.every(row=>row.calls===1));
  hybrid.configure({perCamera:2},rotated);
  assert.equal(hybrid.state().allowed.length,11);
  assert.equal((await run(cameras[0])).status,'Gemini đã xác minh');
  assert.deepEqual(clients,[key,rotated]);
  assert.match((await run(cameras[1])).error,/giới hạn/);
  hybrid.allow([cameras[2].id],false,false);
  assert.equal(hybrid.permits(cameras[2].id),false);
  const reopened=new HybridAi(store.db,vault,options);
  assert.equal(reopened.state().hasKey,true);assert.equal(reopened.state().allowed.length,10);
  assert.equal(reopened.state().requests,12);
  await reopened.stop();
 }finally{await hybrid.stop();store.db.close();}
});

test('New cameras wait for a separate privacy confirmation and pending status survives restart',async()=>{
 const {store,camera}=await initialize(),existing=camera();
 const deps={camera:id=>!!store.camera(id),cameras:()=>store.cameras().map(c=>c.id),video:async()=>Buffer.alloc(0),notify:()=>{}};
 const one=new HybridAi(store.db,vault,deps);
 try{
  assert.equal(one.followsNewCameras(),false);
  one.configure({enabled:true,autoNew:true},key,{scope:'selected',ids:[existing.id],confirmed:true});
  const next=camera('ezviz');
  one.noteNew([next.id]);
  assert.deepEqual(one.state().pendingCameras,[next.id]);
  assert.equal(one.permits(next.id),false);
  const again=new HybridAi(store.db,vault,deps);
  assert.deepEqual(again.state().pendingCameras,[next.id]);
  assert.throws(()=>again.allow([next.id],true,false));
  again.allow([next.id],true,true);
  assert.equal(again.permits(next.id),true);
  assert.deepEqual(again.state().pendingCameras,[]);
  const other=camera();again.noteNew([other.id]);again.configure({autoNew:false});
  assert.deepEqual(again.state().pendingCameras,[]);
  assert.equal(again.permits(other.id),false);
  await again.stop();
 }finally{await one.stop();store.db.close();}
});

test('Telegram sends only completed locally verified event clips, including urgent events, with no legacy text fallback',
 {skip:!process.env.FIRE_REAL114},async()=>{
 const {root,store,ai,camera}=await initialize(),c=camera(),chat='765432';
 ai.botToken=()=> '1:MOCK_TELEGRAM_TOKEN_DO_NOT_USE';
 ai.saveAi(c.id,{...ai.ai(c.id),level:'motion',notify:['motion','fall','offline'],telegram:true,media:true,sendPhoto:true,sendVideo:true});
 store.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true,chat,clipSeconds:20}),Buffer.from([1]));
 store.db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run(chat,'Fixture');
 const opened=JSON.parse(await readFile(process.env.FIRE_REAL114,'utf8'))[0];
 const dir=join(root,'IMOU-FIRE-Events');await mkdir(dir);
 const requests=[];
 let failVideo=false,geminiPending=false;
 const bot=new Telegram(ai,{videoPrimary:true,caption:()=>({pending:geminiPending,text:geminiPending?'':'Có người bước vào khung hình.'}),
  cameras:()=>[c],snapshot:async()=>undefined,storage:()=>({total:0,free:0})},async(url,init)=>{
  const op=url.split('/').at(-1);requests.push([op,init.body instanceof FormData?init.body:JSON.parse(init.body)]);
  return Response.json(failVideo&&op==='sendVideo'?{ok:false,error_code:422}:{ok:true,result:{message_id:87}});
 });
 const reset=()=>{bot.globalSlot=0;bot.chatReady.clear();};
 const verification={version:1,method:'pose',frames:2,label:'person',at:Date.now()};
 try{
  const event=ai.event(c.id,c.name,'motion',Date.now(),'Medium',{verification});
  const id=randomUUID(),path=join(dir,id+'.mp4');await copyFile(opened.path,path);
  const file={id,type:'mp4',cameraId:c.id,eventId:event.id,time:event.start,bytes:(await stat(path)).size,root:dir,path};
  ai.addMedia(file);
  bot.submit(event);bot.submit(event,{...file,type:'jpg'});
  await bot.dequeue();assert.equal(requests.length,0);
  assert.equal(store.db.prepare('SELECT count(*) n FROM notification_queue').get().n,0);
  bot.supplement(event,'Nội dung riêng');bot.submit(event,file);bot.submit(event,file);
  await bot.dequeue();
  assert.deepEqual(requests.map(([op])=>op),['sendVideo']);
  const form=requests[0][1],caption=form.get('caption'),buttons=JSON.parse(form.get('reply_markup')).inline_keyboard.flat();
  assert.match(caption,/Phân tích Gemini: Có người bước vào khung hình/);assert.ok(caption.includes('\n')&&!caption.includes('\\n'));
  const falseButton=buttons.find(btn=>btn.callback_data.startsWith('false:'));
  assert.ok(falseButton);assert.ok(form.get('video').size>100);
  await bot.handle({callback_query:{id:'denied',data:falseButton.callback_data,message:{chat:{id:'999999'}}}});
  assert.equal(ai.alert(event.id).state,'');
  await bot.handle({callback_query:{id:'accepted',data:falseButton.callback_data,message:{chat:{id:chat}}}});
  assert.equal(ai.alert(event.id).state,'Báo động nhầm');
  assert.equal(requests.at(-1)[0],'answerCallbackQuery');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM notification_queue').get().n,0);
  assert.equal(store.db.prepare("SELECT status FROM telegram_delivery WHERE event=? AND type='message'").get(event.id),undefined);
  bot.submit(event);bot.submit(event,file);reset();await bot.dequeue();assert.equal(requests.filter(([op])=>op==='sendVideo').length,1);
  const emergency=ai.event(c.id,c.name,'fall',Date.now(),'Emergency',{verification});
  const without=ai.event(c.id,c.name,'motion',Date.now(),'Medium');
  bot.submit(emergency);bot.supplement(emergency,'Phân tích riêng');bot.submit(without);
  store.db.prepare('INSERT INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run('legacy-text',chat,emergency.id,'message','',18,0,0,Date.now());
  reset();await bot.dequeue();assert.equal(requests.filter(([op])=>op==='sendMessage').length,0);
  const makeClip=async alert=>{
   const id=randomUUID(),path=join(dir,id+'.mp4');await copyFile(opened.path,path);
   const clip={id,type:'mp4',cameraId:c.id,eventId:alert.id,time:alert.start,bytes:(await stat(path)).size,root:dir,path};
   ai.addMedia(clip);return clip;
  };
  bot.submit(without,await makeClip(without));
  reset();await bot.dequeue();assert.equal(requests.filter(([op])=>op==='sendVideo').length,1);
  failVideo=true;
  bot.submit(emergency,await makeClip(emergency));
  reset();await bot.dequeue();assert.equal(requests.at(-1)[0],'sendVideo');
  reset();await bot.dequeue();assert.equal(requests.filter(([op])=>op==='sendMessage').length,0);
  assert.equal(store.db.prepare("SELECT status FROM telegram_delivery WHERE event=? AND type='mp4'").get(emergency.id).status,'Dừng gửi (422)');
  const offline=ai.event(c.id,c.name,'offline',Date.now(),'High');
  bot.submit(offline);reset();await bot.dequeue();assert.equal(requests.at(-1)[0],'sendMessage');
  assert.match(requests.at(-1)[1].text,/mất tín hiệu/);
  const diagnostics=bot.diagnostics();
  assert.equal(diagnostics.cameras.length,1);
  assert.equal(diagnostics.cameras[0].sent,1);
  assert.equal(diagnostics.cameras[0].verified,2);
  failVideo=false;geminiPending=true;
  const local=ai.event(c.id,c.name,'motion',Date.now(),'Medium',{verification:{...verification,method:'motion',label:'motion',frames:3}});
  const finalClip=await makeClip(local);
  bot.conflict=true; // Telegram 409 only stopped inbound polling.
  bot.submit(local,finalClip);bot.submit(local,finalClip);
  reset();await bot.dequeue();
  assert.equal(requests.at(-1)[0],'sendVideo');
  assert.match(requests.at(-1)[1].get('caption'),/AI cục bộ/);
  assert.equal(store.db.prepare("SELECT status FROM telegram_delivery WHERE event=? AND type='mp4'").get(local.id).status,'Đã gửi');
  bot.supplement(local,'Gemini trả kết quả sau khi gửi.');reset();await bot.dequeue();
  assert.equal(requests.filter(([op])=>op==='sendVideo').length,3);
  assert.equal(requests.filter(([op])=>op==='sendMessage').length,1);
 }finally{await bot.stop();store.db.close();}
});
