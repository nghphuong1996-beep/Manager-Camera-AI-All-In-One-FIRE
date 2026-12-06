const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile,mkdtemp,stat,copyFile,mkdir}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {Security}=require('../dist/main/security');
const {Media}=require('../dist/main/media');
const {probeVideo}=require('../dist/main/recording113');
const {Telegram}=require('../dist/main/telegram');
const {migrate112}=require('../dist/main/settings112');
const {HybridAi,chooseModels,validateAnalysis}=require('../dist/main/gemini115');
const {PortableBackup}=require('../dist/main/portable-backup');

const secureVault=prefix=>({
 isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(prefix+':'+text),
 decryptString:data=>{const value=String(Buffer.from(data));if(!value.startsWith(prefix+':'))throw Error('wrong vault');return value.slice(prefix.length+1);}
});
const key='fixtureKey_for_mock_only_123456789';
const camera=(s,label,channel=1)=>s.save({id:'',name:label,ip:'192.168.1.90',brand:'imou',source:'camera',username:'admin',password:'fixture',model:'',protocol:'rtsp',rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',channel,mainPath:'/main',subPath:'/sub',mode:'off',start:'00:00',end:'00:00'});
async function fixture(prefix){
 const root=await mkdtemp(join(resolve('..'),'hybrid115-'));
 const vault=secureVault(prefix),store=new Store(root,vault);await store.upgrade(false);
 const ai=new SecurityStore(store.db);store.upgrade111();migrate112(store.db);
 return {root,store,ai,vault};
}
const valid=e=>({eventId:e.id,eventType:e.kind,personPresent:true,personCountEstimate:1,vehiclePresent:false,
 animalPresent:false,motionPresent:true,observableAction:'Đứng cạnh cổng',suspectedFall:null,personLyingStill:false,
 possibleFalseAlarm:false,evidenceDescription:'Có dáng người trong ảnh',uncertainty:'low',suggestedAlertLevel:'medium',vietnameseSummary:'Có người đứng cạnh cổng.'});
const names=['gemini-2.5-flash-lite','gemini-3.1-flash-lite-preview','gemini-3.5-pro','gemini-3.0-flash'];
const allow=(hybrid,ids)=>hybrid.allow(ids,true,true);
const evidence=(bytes,mime='image/jpeg')=>({mime,at:Date.now(),bytes});
const wait=async test=>{
 for(let i=0;i<200;i++){const value=await test();if(value)return value;await delay(55);}
 throw Error('Waiting for Hybrid result timed out');
};
test('Gemini only chooses stable Flash families and validates structured output with exact event binding',()=>{
 const event={id:randomUUID(),kind:'person'};
 assert.deepEqual(chooseModels(names,false),['gemini-2.5-flash-lite']);
 assert.deepEqual(chooseModels(names,true),['gemini-2.5-flash-lite','gemini-3.0-flash']);
 assert.equal(validateAnalysis(JSON.stringify(valid(event)),event).personCountEstimate,1);
 assert.throws(()=>validateAnalysis(JSON.stringify({...valid(event),eventId:randomUUID()}),event));
 assert.throws(()=>validateAnalysis(JSON.stringify({...valid(event),personPresent:'yes'}),event));
});
test('Consent gates, quota counts retries and persists, secure key replacement and deletion',async()=>{
 const {root,store,ai,vault}=await fixture('A');
 const c=camera(store,'IMOU'),d=camera(store,'EZVIZ',2);
 let calls=0;
 const mock=()=>({models:async()=>names,generate:async (_model,_media,event)=>{
  if(++calls===1)throw {status:429,message:'{"retryDelay":"1s"}'};
  return {text:JSON.stringify(valid(event)),tokens:105};
 }});
 const sources={camera:id=>!!store.camera(id),video:async()=>Buffer.alloc(0),notify:()=>{}};
 const hybrid=new HybridAi(store.db,vault,sources,mock);
 try{
  assert.equal(hybrid.state().hasKey,false);assert.throws(()=>hybrid.configure({enabled:true}));
  hybrid.configure({enabled:true,daily:2,perCamera:2,mode:'image'},key);
  assert.throws(()=>hybrid.allow([c.id],true,false));allow(hybrid,[c.id]);
  assert.equal(hybrid.permits(d.id),false);
  assert.equal(hybrid.state().hasKey,true);assert.ok(!JSON.stringify(hybrid.state()).includes(key));
  assert.ok(Buffer.from(store.db.prepare('SELECT secret FROM gemini_secret').get().secret).toString().startsWith('A:'));
  const first=ai.event(c.id,c.name,'person',Date.now(),'Medium');
  const result=await hybrid.inspect(first,[evidence(Buffer.alloc(200))]);
  assert.equal(result.calls,2);assert.equal(result.status,'Gemini đã xác minh');assert.equal(hybrid.state().requests,2);
  const next=new HybridAi(store.db,vault,sources,mock);
  const later=ai.event(c.id,c.name,'motion',Date.now(),'Medium');
  assert.match((await next.inspect(later,[evidence(Buffer.alloc(200))])).error,/giới hạn/);
  assert.equal(calls,2);assert.equal(next.state().requests,2);
  next.deleteKey();assert.equal(next.state().hasKey,false);assert.equal(next.permits(c.id),false);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM gemini_secret').get().n,0);
  await next.stop();
 }finally{await hybrid.stop();store.db.close();}
});
test('Hybrid image failure preserves the local warning and Gemini verification uses three or more timestamped frames without blocking Telegram emergency',async()=>{
 const {store,ai,vault}=await fixture('B'),a=camera(store,'Sân'),b=camera(store,'Nhà',2);
 const sent=[],seen=[];
 ai.botToken=()=> '1:SIMULATED_TELEGRAM_TOKEN';
 store.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,chat:'987654'}),Buffer.from([1]));
 store.db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run('987654','Fixture');
 for(const c of [a,b])ai.saveAi(c.id,{...ai.ai(c.id),notify:['fall','person'],telegram:true});
 const bot=new Telegram(ai,{cameras:()=>[a,b],snapshot:async()=>undefined,storage:()=>({total:0,free:0})},async (url,init)=>{
  if(url.endsWith('/sendMessage'))sent.push(JSON.parse(init.body));
  return Response.json({ok:true,result:{message_id:81}});
 });
 const hybrid=new HybridAi(store.db,vault,{camera:id=>!!store.camera(id),video:async()=>Buffer.alloc(0),notify:(event,summary)=>bot.supplement(event,summary)},
  ()=>({models:async()=>names,generate:async(model,frames,event)=>{
   seen.push({camera:event.cameraId,n:frames.length});await delay(350);
   if(event.cameraId===b.id)throw {status:403};
   return {text:JSON.stringify(valid(event)),tokens:200};
  }}));
 try{
  hybrid.configure({enabled:true,mode:'image',cooldown:0},key);allow(hybrid,[a.id,b.id]);hybrid.start();
  for(const c of [a,b]){
   const now=Date.now(),event=ai.event(c.id,c.name,c.id===a.id?'fall':'person',now,c.id===a.id?'Emergency':'Medium');
   const jpeg=Buffer.alloc(200);jpeg[0]=255;jpeg[1]=216;
   for(const offset of [-1300,-650,0,700])hybrid.capture(c.id,now+offset,()=>jpeg,true);
   bot.submit(event);hybrid.submit(event,now);
  }
  await bot.dequeue();assert.equal(sent.length,1);assert.match(sent[0].text,/Nghi vấn té ngã/);assert.equal(seen.length,0);
  await wait(()=>hybrid.state(a.id).recent[0]?.status==='Gemini đã xác minh'&&hybrid.state(b.id).recent[0]?.status==='Giữ AI cục bộ');
  assert.ok(seen.every(item=>item.n>=3));
  await delay(1300);bot.globalSlot=0;bot.chatReady.clear();await bot.dequeue();
  bot.globalSlot=0;bot.chatReady.clear();await bot.dequeue();
  const supplement=sent.find(item=>item.text?.includes('Phân tích Gemini'));
  assert.ok(supplement);assert.equal(supplement.reply_parameters.message_id,81);assert.match(supplement.text,/Có người đứng cạnh cổng/);
  assert.ok(sent.some(item=>item.text.includes('Phát hiện người')));
 }finally{await hybrid.stop();await bot.stop();store.db.close();}
});
test('A real recorded camera clip is reduced to silent MP4 and sent only to a mock Gemini transport', {skip:!process.env.FIRE_REAL114},async()=>{
 const {root,store,ai,vault}=await fixture('C'),c=camera(store,'Sân');
 const sample=JSON.parse(await readFile(process.env.FIRE_REAL114,'utf8'))[0];
 const input=join(root,'IMOU-FIRE-Events');await mkdir(input);
 const id=randomUUID(),path=join(input,id+'.mp4');await copyFile(sample.path,path);
 const event=ai.event(c.id,c.name,'fall',Date.now(),'Emergency');
 const asset={id,eventId:event.id,cameraId:c.id,type:'mp4',path,root:input,time:event.start,bytes:(await stat(path)).size};
 new Telegram(ai,{cameras:()=>[c],snapshot:async()=>undefined,storage:()=>({total:0,free:0})});
 const media=new Media(resolve('runtime')),security=new Security(ai,store,media,resolve('runtime'),root,()=>{});
 const hybrid=new HybridAi(store.db,vault,{camera:()=>true,video:(asset,signal)=>security.geminiMedia(asset,signal),notify:()=>{}},
  ()=>({models:async()=>names,generate:async(_model,items,e)=>{assert.equal(items[0].mime,'video/mp4');assert.ok(items[0].bytes.length>1000);return {text:JSON.stringify(valid(e)),tokens:512};}}));
 try{
  security.hybrid=hybrid;hybrid.configure({enabled:true,mode:'video'},key);allow(hybrid,[c.id]);
  const silent=await security.geminiMedia(asset,AbortSignal.timeout(20000));
  const checked=join(root,'validation.mp4');await require('node:fs/promises').writeFile(checked,silent);
  const desc=await probeVideo(media,checked,true);assert.equal(desc.audio,'');assert.ok(desc.duration<=10.2);assert.equal(desc.codec,'h264');
  const result=await hybrid.inspect(event,[evidence(silent,'video/mp4')]);
  assert.equal(result.status,'Gemini đã xác minh');assert.equal(result.tokens,512);
  assert.equal((await stat(path)).size,asset.bytes);assert.equal(security.temps.entries().length,0);
 }finally{await hybrid.stop();await security.stop();media.stop();store.db.close();}
});
test('FIRE backup excludes key by default and rewraps expressly selected key across vaults',async()=>{
 const from=await fixture('FROM'),to=await fixture('TO'),p='fixture-pass-123',c=camera(from.store,'Gate');
 const source=new HybridAi(from.store.db,from.vault,{camera:()=>true,video:async()=>Buffer.alloc(0),notify:()=>{}});
 const backup=new PortableBackup(from.store.db,from.root,from.vault);
 const restore=new PortableBackup(to.store.db,to.root,to.vault);
 try{
  source.configure({enabled:true,mode:'image'},key);allow(source,[c.id]);
  const basic=join(from.root,'settings.firebackup'),full=join(from.root,'opt-in.firebackup');
  await backup.export(basic,p,'config',[]);
  assert.ok(!(await restore.inspect(basic,p)).groups.includes('geminiKey'));
  await backup.export(full,p,'custom',['cameras','gemini','geminiKey']);
  assert.ok(!(await readFile(full)).includes(Buffer.from(key)));
  const plan=await restore.prepare(full,p,'merge',['cameras','gemini','geminiKey'],'');
  const destination=join(to.root,'restored.sqlite');await restore.stage(plan,destination);
  const db=new (require('node:sqlite').DatabaseSync)(destination);
  try{
   assert.equal(to.vault.decryptString(db.prepare('SELECT secret FROM gemini_secret').get().secret),key);
   assert.equal(JSON.parse(db.prepare('SELECT data FROM gemini_settings').get().data).enabled,false);
   assert.equal(db.prepare('SELECT camera_id FROM gemini_camera').get().camera_id,c.id);
   assert.throws(()=>from.vault.decryptString(db.prepare('SELECT secret FROM gemini_secret').get().secret));
  }finally{db.close();}
 }finally{await source.stop();await backup.shutdown(true);await restore.shutdown(true);from.store.db.close();to.store.db.close();}
});
