const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp,copyFile,mkdir,readFile,stat}=require('node:fs/promises');
const {resolve,join,basename}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../dist/main/store');
const {SecurityStore,defaults}=require('../dist/main/security-store');
const {migrate112}=require('../dist/main/settings112');
const {seedReviewedPtz}=require('../dist/main/ptz114');
const {Control}=require('../dist/main/control');
const {Telegram}=require('../dist/main/telegram');
const {PersonTracks,personDefaults}=require('../dist/main/person114');
const {Archive}=require('../dist/main/archive113');
const vault=require('./fixture-vault.cjs');
const {randomUUID}=require('node:crypto');
const profile=()=>mkdtemp(join(resolve('..'),'v114-'));
async function initialize(dir){
 const s=new Store(dir,vault);await s.upgrade(false);const ai=new SecurityStore(s.db);s.upgrade111();migrate112(s.db);return {s,ai};
}
const settings={...personDefaults,personSeconds:.5};
const subject={label:'person',score:.86,x:.35,y:.22,w:.17,h:.37};
test('Multiple distinct frames, overlap and threshold are required, including cut/flash and two separate people',()=>{
 const track=new PersonTracks(),t=1000;
 assert.equal(track.update(t,[subject],settings)[0].confirmed,false);
 assert.deepEqual(track.update(t,[subject],settings),[]);
 assert.equal(track.update(t+250,[{...subject,x:.36}],settings)[0].confirmed,false);
 const person=track.update(t+600,[{...subject,x:.37}],settings)[0];
 assert.equal(person.confirmed,true);
 assert.equal(track.update(t+900,[subject],settings)[0].id,person.id);
 assert.deepEqual(track.update(t+1100,[subject],settings,true),[]);
 assert.equal(track.update(t+1500,[subject],settings)[0].confirmed,false);
 assert.equal(track.update(t+1700,[{...subject,x:.7}],settings)[0].confirmed,false);
 assert.deepEqual(track.update(t+2100,[{...subject,label:'cat'}, {...subject,score:.4},{...subject,w:.002}],settings),[]);
 assert.equal(track.update(t+10000,[subject],settings)[0].confirmed,false);
});
test('Telegram links a private nick ID, protects main chat selection, and uses newline characters in captions',async()=>{
 const dir=await profile(),{s,ai}=await initialize(dir),messages=[];
 const id=randomUUID(),chat='81828486';ai.botToken=()=> '123456789:SYNTHETIC_BOT_TOKEN';
 s.db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,chat:''}),Buffer.from([1]));
 ai.saveAi(id,{...defaults,notify:['person']});
 const bot=new Telegram(ai,{cameras:()=>[],storage:()=>({total:0,free:0}),snapshot:async()=>undefined},async(url,init)=>{
  if(url.endsWith('/sendMessage'))messages.push(JSON.parse(init.body).text);
  return Response.json({ok:true,result:{message_id:3}});
 });
 try{
  await bot.handle({message:{chat:{id:chat,type:'private'},text:'/id'}});
  assert.equal(messages.length,0);
  const {code}=bot.pairing();
  await bot.handle({message:{chat:{id:chat,type:'group'},text:'/pair '+code}});
  assert.equal(bot.authorized(chat),false);
  await bot.handle({message:{chat:{id:chat,type:'private',first_name:'PERSONAL'},text:'/pair '+code}});
  assert.equal(bot.authorized(chat),true);assert.match(messages.at(-1),new RegExp(chat));
  await bot.handle({message:{chat:{id:chat,type:'private'},text:'/id'}});
  assert.equal(messages.at(-1),'ID Telegram cá nhân: '+chat);
  assert.throws(()=>bot.setPrimary('12345678'),/đã ghép nối/);
  assert.equal(bot.setPrimary(chat).chat,chat);
  const event=ai.event(id,'Camera thử','person',Date.UTC(2026,11,2,7,47,1),'Medium');
  event.start=Date.now();s.db.prepare('UPDATE events SET start=?,last=? WHERE id=?').run(event.start,event.start,event.id);
  bot.submit(event);await bot.dequeue();
  assert.match(messages.at(-1),/One\n\nPhát hiện người\n\nCamera: Camera thử\nThời gian: .+\nMức cảnh báo: Trung bình/);
  assert.ok(!messages.at(-1).includes('\\n'));
  assert.ok(!messages.at(-1).includes(event.id));
 }finally{await bot.stop();s.db.close();}
});
test('Camera-specific reviewed positions on a copy, fixed controller blocked while three operators remain pending', {skip:!process.env.FIRE_V113_DB},async()=>{
 const dir=await profile();await copyFile(process.env.FIRE_V113_DB,join(dir,'camera-manager.sqlite'));
 const before=new DatabaseSync(process.env.FIRE_V113_DB,{readOnly:true});
 const {s}=await initialize(dir);
 const unit=new Control(s,{audioCapabilities:async()=>({input:false,output:false,codecs:[]}),stopTalk:()=>{}},()=>{});
 try{
  seedReviewedPtz(s);seedReviewedPtz(s);
  const cameras=s.cameras(),pending=cameras.filter(c=>unit.prefs(c.id).physical==='pending').map(c=>c.name);
  assert.equal(cameras.length,11);assert.deepEqual(pending.sort(),['Camera Sau Hè','EZVIZ Sân Huế','EZVIZ Sân Thảo - Mắt 2'].sort());
  assert.equal(cameras.filter(c=>unit.prefs(c.id).physical==='fixed').length,8);
  const fixed=cameras.find(c=>c.name==='Camera Cửa Trước 1');
  assert.equal(unit.read(fixed.id).capabilities.pan,false);
  await assert.rejects(unit.hold(fixed.id,1,0,0,.4));
  assert.deepEqual(s.db.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all(),before.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all());
 }finally{await unit.close();s.db.close();before.close();}
});
test('Archive thumbnails/cache use exact indexed real videos, persist across reopen and reject arbitrary reads', {skip:!process.env.FIRE_REAL114},async()=>{
 const selection=JSON.parse(await readFile(process.env.FIRE_REAL114,'utf8')).slice(0,2);
 const dir=await profile(),{s,ai}=await initialize(dir),root=join(dir,'Lưu trữ ô cửa','IMOU-FIRE-Events');
 const cache=join(dir,'cache');
 await mkdir(root,{recursive:true});
 const media={ffmpeg:resolve('runtime/ffmpeg.exe'),ffprobe:resolve('runtime/ffprobe.exe')};
 const archive=new Archive(s,ai,media,cache);
 try{
  for(const sample of selection){
   const id=randomUUID(),path=join(root,id+'.mp4');await copyFile(sample.path,path);
   const event=ai.event('',sample.codec,'motion',Date.now(),'Medium');
   ai.addMedia({id,path,root,bytes:(await stat(path)).size,cameraId:'',type:'mp4',eventId:event.id,time:event.start});
   const thumb=await archive.thumb(id);assert.equal(thumb.codec,sample.codec);
   const jpg=await archive.file(basename(thumb.url));assert.ok(jpg&&jpg.size>100);
   assert.equal((await readFile(jpg.path)).subarray(0,2).toString('hex'),'ffd8');
   assert.equal(await archive.file('../camera-manager.sqlite'),undefined);
   assert.equal((await archive.item(id)).type,'mp4');
   const video=await archive.open(id);
   const reopen=new Archive(s,ai,media,cache);
   try{const warm=await reopen.open(id);assert.equal(warm.url,video.url);assert.equal((await reopen.thumb(id)).url,thumb.url);}
   finally{await reopen.close();}
  }
 }finally{await archive.close();s.db.close();}
});

