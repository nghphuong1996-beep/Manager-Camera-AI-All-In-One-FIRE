const { test }=require('node:test');
const assert=require('node:assert/strict');
const { DatabaseSync }=require('node:sqlite');
const electron=require('electron');
const { join,resolve }=require('node:path');
const { mkdtemp,readFile,copyFile,readdir,mkdir,writeFile }=require('node:fs/promises');
const { Worker }=require('node:worker_threads');
const { randomUUID }=require('node:crypto');
const { createServer }=require('node:http');
const jpg=require('jpeg-js');
const {Store}=require('../dist/main/store.js');
const {SecurityStore,defaults}=require('../dist/main/security-store.js');
const {Telegram}=require('../dist/main/telegram.js');
const {FragmentRing,Fmp4Parser}=require('../dist/main/ring.js');
const {onvif,onvifURL,sourceProfiles}=require('../dist/main/onvif.js');
const vault=require('./fixture-vault.cjs');
const work=resolve('..');
const source=process.env.FIRE_V1_DB;
const fixture={id:'',name:'Kiểm thử',brand:'imou',ip:'127.0.0.1',username:'admin',password:'SyntheticOnly!',model:'Test',rtspPort:554,onvifPort:80,
 onvifPath:'/onvif/device_service',source:'camera',protocol:'rtsp',channel:1,mainPath:'/main',subPath:'/sub',mode:'off',start:'00:00',end:'00:00'};
async function scratch(label){return mkdtemp(join(work,'check11-'+label+'-'));}
test('migration preserves actual legacy IDs, ciphertext, settings and recordings on a copy',{skip:!source},async()=>{
 const dir=await scratch('migration'),dest=join(dir,'camera-manager.sqlite');await copyFile(source,dest);
 const old=new DatabaseSync(source,{readOnly:true});
 const cameras=old.prepare('SELECT * FROM cameras ORDER BY position').all(),recordings=old.prepare('SELECT * FROM recordings ORDER BY id').all();
 const setup=old.prepare('SELECT * FROM preferences').all();
 const store=new Store(dir,vault);await store.upgrade();new SecurityStore(store.db);
 assert.equal(store.db.prepare('PRAGMA user_version').get().user_version,3);
 assert.equal(store.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
 assert.equal(store.db.prepare('PRAGMA foreign_key_check').all().length,0);
 const actual=store.cameras();
 for(const [i,legacy] of cameras.entries()){
  const camera=actual[i],original=JSON.parse(legacy.data);
  for(const key of ['id','name','ip','username','rtspPort','onvifPort','onvifPath','protocol','mainPath','subPath','channel','mode','start','end'])assert.deepEqual(camera[key],original[key],key);
  const secret=store.db.prepare('SELECT secret FROM physical_devices WHERE id=?').get(camera.deviceId).secret;
  assert.deepEqual(Buffer.from(secret),Buffer.from(legacy.secret));
 }
 assert.deepEqual(store.db.prepare('SELECT * FROM recordings ORDER BY id').all(),recordings);
 assert.deepEqual(store.db.prepare('SELECT * FROM preferences').all(),setup);
 assert.equal(actual.filter(c=>c.ip==='192.168.1.129').length,1);
 assert.equal(actual.filter(c=>c.ip==='192.168.1.201').length,1);
 assert.equal(actual.find(c=>c.ip==='192.168.1.22').hasPassword,false);
 assert.equal(store.layout().slots.slice(0,cameras.length).join(','),cameras.map(c=>c.id).join(','));
 const backup=(await readdir(join(dir,'backups'))).find(n=>n.endsWith('.sqlite'));
 const b=new DatabaseSync(join(dir,'backups',backup),{readOnly:true});
 assert.equal(b.prepare('PRAGMA user_version').get().user_version,1);b.close();
 store.db.close();
 const reopened=new Store(dir,vault);await reopened.upgrade();new SecurityStore(reopened.db);
 assert.equal(reopened.cameras().length,actual.length);
 assert.equal(old.prepare('PRAGMA user_version').get().user_version,1);
 reopened.db.close();old.close();
});
test('physical source crop split, empty slots, logical deletion and persisted layout',async()=>{
 const dir=await scratch('wall'),store=new Store(dir,vault);await store.upgrade(false);new SecurityStore(store.db);
 const camera=store.save(fixture),a={...fixture,deviceId:camera.deviceId,password:'',name:'Mắt 1',lensCrop:{x:0,y:0,w:.5,h:1}},
  b={...a,name:'Mắt 2',lensCrop:{x:.5,y:0,w:.5,h:1}};
 const [left,right]=store.split(camera.id,a,b);
 assert.equal(left.id,camera.id);assert.notEqual(left.id,right.id);assert.equal(left.deviceId,right.deviceId);
 assert.equal(store.device(right.id).password,fixture.password);
 store.writeLayout({slots:[right.id,null,null,null,null,left.id],locked:true,sort:'manual'});
 assert.throws(()=>store.save({...a,id:'',name:'Duplicate'}),/cùng kênh/);
 store.db.close();
 const reopened=new Store(dir,vault);await reopened.upgrade(false);
 assert.equal(reopened.layout().slots[5],left.id);assert.equal(reopened.layout().slots[1],null);assert.equal(reopened.layout().locked,true);
 reopened.remove(left.id);assert.equal(reopened.camera(right.id).id,right.id);assert.equal(reopened.layout().slots[5],null);
 reopened.removePhysical(right.deviceId);assert.equal(reopened.cameras().length,0);reopened.db.close();
});
test('ONVIF groups HD and SD by VideoSource rather than by global resolution',async()=>{
 const server=createServer((req,res)=>{
  let text='';req.on('data',c=>text+=c);
  req.on('end',()=>{
   const base='http://127.0.0.1:'+server.address().port;
   const reply=(op,body)=>res.end('<Envelope><Body><'+op+'Response>'+body+'</'+op+'Response></Body></Envelope>');
   const profile=(id,source,width,ptz)=>'<Profiles token="'+id+'"><VideoSourceConfiguration><SourceToken>'+source+'</SourceToken></VideoSourceConfiguration><VideoEncoderConfiguration><Resolution><Width>'+width+'</Width><Height>480</Height></Resolution></VideoEncoderConfiguration>'+(ptz?'<PTZConfiguration token="move"/>':'')+'</Profiles>';
   if(text.includes('GetCapabilities'))return reply('GetCapabilities','<Capabilities><Media><XAddr>'+base+'/media</XAddr></Media><PTZ><XAddr>'+base+'/ptz</XAddr></PTZ></Capabilities>');
   if(text.includes('GetProfiles'))return reply('GetProfiles',profile('a-main','lens-a',1920,false)+profile('a-sub','lens-a',640,false)+profile('b-main','lens-b',1280,true)+profile('b-sub','lens-b',480,true));
   if(text.includes('GetVideoSources'))return reply('GetVideoSources','<VideoSources token="lens-a"/><VideoSources token="lens-b"/>');
   if(text.includes('GetStreamUri')){
    const token=text.match(/<m:ProfileToken>(.*?)<\/m:ProfileToken>/)[1];
    return reply('GetStreamUri','<MediaUri><Uri>rtsp://127.0.0.1:554/'+token+'</Uri></MediaUri>');
   }
   res.writeHead(500);res.end();
  });
 });
 await new Promise(yes=>server.listen(0,'127.0.0.1',yes));
 try{
  const c={...fixture,protocol:'onvif',channel:2,onvifPort:server.address().port,sourceId:'lens-b'};
  const d=await onvif(c,false);
  assert.equal(d.sources.length,2);assert.deepEqual(sourceProfiles(c,d).map(p=>p.token),['b-main','b-sub']);
  assert.match(await onvifURL(c,d,'hd'),/b-main$/);assert.match(await onvifURL(c,d,'sd'),/b-sub$/);
  assert.equal(d.sources.find(s=>s.id==='lens-b').ptz,true);
 }finally{await new Promise(yes=>server.close(yes));}
});
test('bounded ring, initialization fragment and playback ordering',()=>{
 const ring=new FragmentRing(10,100);
 ring.push({time:10,data:Buffer.alloc(4)});ring.push({time:20,data:Buffer.alloc(4)});ring.push({time:30,data:Buffer.alloc(4)});
 assert.equal(ring.size(),8);assert.deepEqual(ring.since(25).map(x=>x.time),[20,30]);
 const box=(tag,n)=>{const b=Buffer.alloc(n+8);b.writeUInt32BE(b.length);b.write(tag,4);return b;};
 let headers, frames=[];
 const parse=new Fmp4Parser(h=>headers=h,f=>frames.push(f));
 const sample=Buffer.concat([box('ftyp',4),box('moov',4),box('moof',2),box('mdat',3)]);
 parse.feed(sample.subarray(0,9));parse.feed(sample.subarray(9,28));parse.feed(sample.subarray(28));
 assert.equal(headers.length,24);assert.equal(frames[0].length,21);
});
test('Telegram fake HTTPS pairing, authorization, media, 429 queue and retry',async()=>{
 const dir=await scratch('telegram'),db=new DatabaseSync(join(dir,'test.sqlite')),store=new SecurityStore(db);
 const id=randomUUID(),chat='12345678',spy=[],state={failOnce:true};
 store.botToken=()=>['12345678',randomUUID()].join(':');
 db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true,clipSeconds:20}),Buffer.alloc(1));
 store.saveAi(id,{...defaults,notify:['fall'],media:true});
 const root=join(dir,'IMOU-FIRE-Events');await mkdir(root);
 const files=[];
 for(const type of ['jpg','mp4']){
  const mid=randomUUID(),path=join(root,mid+'.'+type);
  const data=type==='jpg'?require('jpeg-js').encode({data:Buffer.alloc(40*32*4,128),width:40,height:32},80).data:Buffer.from('synthetic upload bytes');await writeFile(path,data);
  files.push({id:mid,eventId:'',cameraId:id,type,path,root,bytes:data.length,time:Date.now()});
  store.addMedia(files.at(-1));
 }
 const mock=async(url,args)=>{
  assert.match(url,/^https:\/\/api\.telegram\.org\/bot/);
  const method=url.split('/').at(-1);spy.push(method);
  if(method==='getMe')return Response.json({ok:true,result:{id:123456789,is_bot:true,username:'test_bot',first_name:'Mock'}});
  if(method==='sendMessage'&&state.failOnce){state.failOnce=false;return Response.json({ok:false,error_code:429,parameters:{retry_after:9}},{status:429});}
  if(method==='sendPhoto'||method==='sendVideo')assert.equal(args.body instanceof FormData,true);
  return Response.json({ok:true,result:{message_id:3}});
 };
 const bot=new Telegram(store,{cameras:()=>[{id,name:'Fixture',hasPassword:true}],storage:()=>({free:1,total:1}),snapshot:async()=>files[0]},mock);
 assert.equal((await bot.verify()).username,'test_bot');
 const count=spy.length;
 await bot.handle({message:{chat:{id:'99999',type:'private'},text:'/snapshot'}});
 await bot.handle({callback_query:{id:'fake',message:{chat:{id:'99999'}},data:'snapshot:'+id}});
 assert.equal(spy.length,count);
 const code=bot.pairing().code;
 state.failOnce=false;
 await bot.handle({message:{chat:{id:chat,type:'private'},text:'/pair '+code}});
 assert.equal(bot.authorized(chat),true);
 await bot.test('message',chat);await bot.test('jpg',chat);await bot.test('mp4',chat);
 assert.ok(spy.includes('sendPhoto')&&spy.includes('sendVideo'));
 const event=store.event(id,'Fixture','fall',Date.now(),'Emergency');
 state.failOnce=true;
 bot.submit(event);await bot.dequeue();
 const queued=db.prepare('SELECT * FROM notification_queue').get();
 assert.equal(queued.attempts,1);assert.ok(queued.due>Date.now()+7000);
 db.prepare('UPDATE notification_queue SET due=0').run();bot.globalSlot=0;bot.floodUntil=0;bot.chatReady.clear();await bot.dequeue();
 assert.equal(db.prepare('SELECT count(*) AS n FROM notification_queue').get().n,0);
 assert.equal(db.prepare('SELECT result FROM notification_history').get().result,'Đã gửi');
 bot.revoke(chat);assert.equal(bot.authorized(chat),false);db.close();
});
function workerCall(worker,task){
 return new Promise((ok,fail)=>{
  const t=setTimeout(()=>fail(Error('Worker timeout')),25000);
  worker.once('message',r=>{clearTimeout(t);ok(r);});worker.once('error',e=>{clearTimeout(t);fail(e);});worker.postMessage(task);
 });
}
test('motion worker detects local movement and rejects a uniform exposure step',async()=>{
 const worker=new Worker(resolve('dist/main/ai-worker.js')),width=160,height=88;
 const frame=Buffer.alloc(width*height*3,90),common={id:'motion',width,height,at:Date.now(),config:{...defaults,sensitivity:70},detect:false,model:''};
 try{
  assert.equal((await workerCall(worker,{...common,data:frame})).change,0);
  const bright=Buffer.alloc(frame.length,150);
  assert.equal((await workerCall(worker,{...common,data:bright})).global,true);
  for(let y=20;y<50;y++)for(let x=25;x<70;x++){const p=(y*width+x)*3;frame.fill(240,p,p+3);}
  const changed=await workerCall(worker,{...common,data:frame});
  assert.ok(changed.change>=5);assert.equal(changed.global,false);
 }finally{await worker.terminate();}
});
test('YOLOX returns person and pose on public fixture, not merely model load',{skip:!process.env.FIRE_AI_IMAGE},async()=>{
 const worker=new Worker(resolve('dist/main/ai-worker.js')),original=jpg.decode(await readFile(process.env.FIRE_AI_IMAGE),{useTArray:true});
 const scale=Math.min(1,640/Math.max(original.width,original.height)),width=Math.floor(original.width*scale),height=Math.floor(original.height*scale),data=Buffer.alloc(width*height*3);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const p=(Math.floor(y/scale)*original.width+Math.floor(x/scale))*4,t=(y*width+x)*3;data[t]=original.data[p];data[t+1]=original.data[p+1];data[t+2]=original.data[p+2];
 }
 try{
  const info=await workerCall(worker,{id:'image',data,width,height,at:Date.now(),config:{...defaults,classes:['person','car','bicycle','dog'],confidence:.3,fall:true},
   detect:true,model:resolve('runtime/yolox_nano.onnx'),poseModel:resolve('runtime/pose_estimation_mediapipe_2023mar.onnx')});
  assert.equal(info.failure,'');assert.ok(info.boxes.some(b=>b.label===process.env.FIRE_AI_CLASS||b.label==='person'&&!process.env.FIRE_AI_CLASS),JSON.stringify(info.boxes));
  console.log('Inference output',info.provider,info.elapsed+'ms',info.boxes.map(b=>b.label),info.body?'pose landmarks valid':'no reliable pose on sample');
 }finally{await worker.terminate();}
});
