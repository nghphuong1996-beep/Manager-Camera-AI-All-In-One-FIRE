const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {encode,decode}=require('jpeg-js');
require('./fixture-vault.cjs');
const {SecurityStore}=require('../dist/main/security-store');
const {Security}=require('../dist/main/security');
const {refinePersonArea,matchesPersonArea}=require('../dist/main/clip-verification');
const {CrossingPersonVerification}=require('../dist/main/verification123');

test('focused replay keeps edge subjects inside the crop and retains original spatial limits',()=>{
 const person={label:'person',score:.85,x:.01,y:.81,w:.07,h:.16};
 const area=refinePersonArea(person);
 assert.ok(area.x>=0&&area.y>=0&&area.x+area.w<=1&&area.y+area.h<=1);
 assert.ok(area.x<=person.x&&area.y<=person.y&&area.y+area.h>=person.y+person.h);
 assert.equal(refinePersonArea({...person,h:0}),undefined);
 assert.equal(matchesPersonArea(person,person),true);
 assert.equal(matchesPersonArea({...person,x:.45},person),false);
});

test('a rapid crossing requires a coherent trajectory and two credible pose samples',()=>{
 const run=(xs,poses)=>{
  const judge=new CrossingPersonVerification();
  return xs.map((x,i)=>{
   const box={x,y:.2,w:.11,h:.31,label:'person',score:.8};
   return judge.update(1000+i*250,[box],poses[i]?{box,quality:.94,skeleton:poses[i],tilt:16}:undefined,b=>b.x>=.48&&b.x<=.68);
  });
 };
 assert.equal(run([.3,.43,.55,.68],[0,1,2,0]).at(-1).method,'pose');
 assert.ok(run([.3,.43,.55,.68],[0,0,2,0]).every(x=>!x));
 assert.ok(run([.3,.43,.55,.34],[0,1,2,0]).every(x=>!x));
 assert.ok(run([.5,.5,.51,.5],[0,1,2,0]).every(x=>!x));
});

test('recent preview is scoped to each camera ID, masks private pixels and invalidates after policy edits',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE logical_channels(id TEXT PRIMARY KEY); CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT NOT NULL,secret BLOB NOT NULL DEFAULT X'');");
 const prefs=new SecurityStore(db);
 const ids=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002'];
 const cameras=ids.map((id,index)=>({id,deviceId:'fixture-device',channel:index+1,sourceId:'eye-'+index,revision:0}));
 for(const id of ids)db.prepare('INSERT INTO logical_channels VALUES(?)').run(id);
 const store={camera:id=>cameras.find(c=>c.id===id)};
 const security=new Security(prefs,store,{},'unused','unused',()=>{});
 const source=(red,green)=>'data:image/jpeg;base64,'+encode({width:48,height:24,data:Buffer.from(new Uint8Array(48*24*4).map((_,i)=>[red,green,30,255][i%4]))},80).data.toString('base64');
 const storeImage=(c,jpeg)=>security.acceptDecodedThumbnail(c.id,jpeg,JSON.stringify([c.deviceId,c.revision,c.channel,c.sourceId,c.lensCrop]));
 const first={name:'Private',type:'privacy',start:'00:00',end:'00:00',rect:{x:0,y:0,w:.4,h:1}};
 try{
  prefs.saveAi(ids[0],{...prefs.ai(ids[0]),zones:[first]});
  storeImage(cameras[0],source(240,60));
  storeImage(cameras[1],source(25,210));
  const previews=await security.cameraThumbnails([...ids,'not-an-id']);
  assert.equal(previews.length,2);
  const [one,two]=previews.map(item=>decode(Buffer.from(item.data.slice(23),'base64')));
  const offset=(6*one.width+14)*4;
  assert.ok(one.data[offset]<12&&two.data[offset+1]>180);
  assert.ok(one.data[(6*one.width+220)*4]>200);
  assert.ok(previews.every(row=>Date.now()-row.at<2000));
  prefs.saveAi(ids[0],{...prefs.ai(ids[0]),zones:[{...first,rect:{...first.rect,w:.8}}]});
  assert.deepEqual((await security.cameraThumbnails(ids)).map(row=>row.id),[ids[1]]);
  cameras[1].revision++;
  assert.deepEqual(await security.cameraThumbnails(ids),[]);
 }finally{await security.stop();db.close();}
});
