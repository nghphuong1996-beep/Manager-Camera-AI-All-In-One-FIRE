const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {SmartMotion,fallStep}=require('../dist/main/smart-motion120');
const {editLocations,locationFor,locations,smartProfile,setSmartProfile}=require('../dist/main/catalog120');

const w=80,h=45;
const frame=fn=>Buffer.from(Array.from({length:w*h*3},(_,i)=>fn(Math.floor(i/3)%w,Math.floor(i/3/w))));
const options={sensitivity:65,inside:()=>true};
const optionsZone={...options,inside:x=>x<.4};
const baseline=(x,y)=>70+((x*17+y*11+x*y*7)%103);

test('motion rejects isolated noise and exposure, accepts connected activity inside a region',()=>{
 const detector=new SmartMotion();
 detector.update(frame(()=>80),w,h,options);
 assert.equal(detector.update(frame((x,y)=>(x+y)%17===0?145:80),w,h,options).change,0);
 assert.equal(detector.update(frame(()=>120),w,h,options).global,true);
 const local=detector.update(frame((x,y)=>x>12&&x<28&&y>10&&y<26?210:80),w,h,optionsZone);
 assert.ok(local.change>5);assert.equal(local.global,false);
 const other=new SmartMotion();
 other.update(frame(()=>80),w,h,optionsZone);
 assert.equal(other.update(frame((x,y)=>x>50&&y<30?210:80),w,h,optionsZone).change,0);
});

test('motion recognizes a scene-wide translation without counting it as local activity',()=>{
 const detector=new SmartMotion();
 detector.update(frame(baseline),w,h,options);
 const translated=detector.update(frame((x,y)=>baseline(Math.max(0,x-2),y)),w,h,options);
 assert.equal(translated.shift,true);assert.equal(translated.change,0);
});

test('fall state requires a recent rapid transition and sustained pose and rejects recovery or initially prone footage',()=>{
 const step=(old,t,y,tilt,wide=true)=>fallStep(old,t,y,tilt,wide,1800,2400);
 const standing=step(undefined,1000,.30,12,false).state;
 const lying=step(standing,2200,.45,75).state;
 assert.equal(step(lying,4650,.45,76).suspicious,true);
 assert.equal(step(standing,4900,.45,76).suspicious,false);
 assert.equal(step(lying,4650,.38,25,false).suspicious,false);
 const rest=step(undefined,2200,.45,75).state;
 assert.equal(step(rest,4650,.45,75).suspicious,false);
});

function database(){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT NOT NULL,secret BLOB NOT NULL DEFAULT X'')");
 return db;
}
test('location and AI presets are scoped, persistent and can be reset',()=>{
 const db=database(),other=database();
 const {sites:[site]}=editLocations(db,'new','Cửa hàng','',()=>true);
 editLocations(db,'assign','lens-2',site.id,id=>id==='lens-2');
 assert.equal(locationFor(db,'lens-2').name,'Cửa hàng');
 assert.equal(locationFor(db,'lens-1'),undefined);
 assert.deepEqual(locations(other),{sites:[],assigned:{}});
 setSmartProfile(db,['lens-2'],'efficient');
 assert.equal(smartProfile(db,'lens-2'),'efficient');
 assert.equal(smartProfile(db,'lens-1'),'balanced');
 setSmartProfile(db,['lens-2'],'balanced');
 editLocations(db,'remove','',site.id,()=>true);
 assert.deepEqual(locations(db),{sites:[],assigned:{}});
 db.close();other.close();
});
