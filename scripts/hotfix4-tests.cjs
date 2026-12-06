const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
require('./fixture-vault.cjs');
const {SecurityStore}=require('../dist/main/security-store');
const {MotionVerification}=require('../dist/main/verification123');
const {SmartMotion}=require('../dist/main/smart-motion120');
const {Archive}=require('../dist/main/archive113');

test('only sustained foreground movement creates a generic motion verification',()=>{
 const detector=new SmartMotion(), confirm=new MotionVerification();
 const w=80,h=45, options={sensitivity:90,inside:()=>true};
 const image=(x,base=45)=>{
  const rgb=new Uint8Array(w*h*3).fill(base);
  if(x>=0)for(let y=12;y<31;y++)for(let i=x;i<x+13;i++)rgb.fill(210,(y*w+i)*3,(y*w+i)*3+3);
  return rgb;
 };
 detector.update(image(-1),w,h,options);
 assert.equal(detector.update(image(-1,110),w,h,options).activity,0);
 for(let i=0;i<7;i++)detector.update(image(-1,110),w,h,options);
 const proof=[];
 for(const [i,x] of [12,14,17,21,21].entries()){
  const frame=detector.update(image(x,110),w,h,options);
  proof.push(confirm.update(1000+900*i,frame.activity>.5,1200));
 }
 assert.equal(proof[0],undefined);
 assert.equal(proof[1],undefined);
 assert.equal(proof[2].label,'motion');
 assert.equal(proof[2].frames,3);
 assert.equal(proof[4],undefined);
 assert.equal(confirm.update(20000,true,1200),undefined);
});

test('the upgrade only enables motion on eligible channels once, including a saved chat',()=>{
 const db=new DatabaseSync(':memory:'),prefs=new SecurityStore(db);
 try{
  db.exec(`CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT NOT NULL,secret BLOB NOT NULL DEFAULT X'');
   CREATE TABLE logical_channels(id TEXT PRIMARY KEY); CREATE TABLE channel_links(secondary TEXT PRIMARY KEY);
   INSERT INTO logical_channels VALUES ('auto'),('disabled'),('noVideo'),('sub'),('empty'),('aiOff');
   INSERT INTO channel_links VALUES ('sub'); INSERT INTO authorized_chats VALUES ('908765','Fixture');`);
  db.prepare('INSERT INTO telegram_settings VALUES(1,?,?)').run(JSON.stringify({enabled:true,media:true,chat:'908765'}),Buffer.from([1]));
  for(const id of ['auto','disabled','noVideo','sub','empty','aiOff']){
   prefs.saveAi(id,{...prefs.ai(id),level:id==='aiOff'?'off':'full',notify:id==='empty'?[]:['person'],sendVideo:id!=='noVideo',telegram:id!=='disabled'});
  }
  assert.deepEqual(prefs.motionUpgradeCandidates(),['auto']);
  prefs.upgradeMotionNotifications(['auto']);
  assert.deepEqual(prefs.ai('auto').notify,['person','motion']);
  prefs.saveAi('auto',{...prefs.ai('auto'),notify:['person']});
  assert.deepEqual(prefs.motionUpgradeCandidates(),[]);
  prefs.upgradeMotionNotifications(['auto']);
  assert.deepEqual(prefs.ai('auto').notify,['person']);
  assert.equal(prefs.telegram().chat,'908765');
 }finally{db.close();}
});

test('playback shows Telegram delivery for the event selected from a shared video',()=>{
 const db=new DatabaseSync(':memory:'),prefs=new SecurityStore(db);
 try{
  db.exec('CREATE TABLE recordings(id TEXT,cameraId TEXT,name TEXT,start INTEGER,duration REAL,bytes INTEGER)');
  const camera={id:'fixture',name:'Camera tình huống'},now=Date.now();
  const motion=prefs.event(camera.id,camera.name,'motion',now,'Medium');
  const person=prefs.event(camera.id,camera.name,'person',now+2000,'Medium');
  const asset={id:'asset',cameraId:camera.id,eventId:motion.id,type:'mp4',path:'clip.mp4',root:'dir',bytes:100,time:now};
  prefs.addMedia(asset);prefs.linkClip(person.id,asset);
  const archive=new Archive({db,cameras:()=>[camera]},prefs,{},'unused');
  const status=()=>archive.list(now-1000,now+5000,'','','event').rows[0].telegram;
  db.prepare('INSERT INTO temp_media_notes VALUES(?,?,?,?,?,?)').run(motion.id,camera.id,'mp4','Clip đã lưu · loại sự kiện chưa bật gửi',now,100);
  assert.equal(status(),'loại sự kiện chưa bật gửi');
  db.prepare('INSERT INTO notification_queue VALUES(?,?,?,?,?,?,?,?,?)').run('job','908765',person.id,'mp4',asset.id,20,now,0,now);
  assert.equal(status(),'Đang chờ gửi');
  db.prepare('INSERT INTO telegram_delivery VALUES(?,?,?,?,?,?,?,?,?,?)').run('job',person.id,camera.id,'mp4',now,now,now,0,'Đã gửi',42);
  assert.equal(status(),'Đã gửi');
 }finally{db.close();}
});
