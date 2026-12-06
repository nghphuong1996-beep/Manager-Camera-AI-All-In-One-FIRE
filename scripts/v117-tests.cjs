const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtemp}=require('node:fs/promises');
const {resolve,join}=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {migrate112}=require('../dist/main/settings112');
const {HybridAi,normalizedGeminiKey,geminiFailure}=require('../dist/main/gemini115');
const {ResolutionManager,megapixels}=require('../dist/main/resolution117');
const {PortableBackup}=require('../dist/main/portable-backup');
const vault=require('./fixture-vault.cjs');

async function fixture(){
 const root=await mkdtemp(join(resolve('..'),'v117-')),s=new Store(root,vault);
 await s.upgrade(false);new SecurityStore(s.db);s.upgrade111();migrate112(s.db);
 let channel=0;
 const add=(name,brand='ezviz')=>s.save({id:'',name,ip:'192.168.1.88',brand,source:'camera',username:'admin',password:'fixture',model:'fixture',protocol:'rtsp',
  rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',channel:++channel,mainPath:'/main'+channel,subPath:'/sub'+channel,mode:'off',start:'00:00',end:'00:00'});
 return {root,s,add};
}
const aqFixture='AQ.synthetic-only.'+'z'.repeat(230)+'.keep-this';
const offlineVideo=async()=>Buffer.alloc(0);
const sleepUntil=async(check)=>{
 for(let i=0;i<120;i++){if(check())return;await delay(15);}
 throw Error('Queue still active');
};

test('Key boundary accepts complete dotted AQ, restricted AIza, and new formats, while rejecting paste mistakes',()=>{
 assert.equal(normalizedGeminiKey(' '+aqFixture+' '),aqFixture);
 assert.equal(normalizedGeminiKey('AIza.synthetic-test'),'AIza.synthetic-test');
 assert.equal(normalizedGeminiKey('example-version~.abc'),'example-version~.abc');
 for(const value of ['', '   ', 'AQ...', 'YOUR_API_KEY',' https://aistudio.google.com/api-keys ','curl example','AB\r\nsplit'])assert.throws(()=>normalizedGeminiKey(value));
});

test('Official Gemini SDK uses only the API key header and a text-only generateContent probe after ListModels',async()=>{
 const {s}=await fixture(),started=[];
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{
  const uri=new URL(input instanceof Request?input.url:String(input));
  const headers=new Headers(init.headers);
  assert.equal(uri.origin,'https://generativelanguage.googleapis.com');assert.equal(headers.get('x-goog-api-key'),aqFixture);
  assert.equal(headers.has('authorization'),false);assert.ok(!uri.search.includes(aqFixture));
  started.push(uri.pathname);
  if(uri.pathname.endsWith('/models'))return Response.json({models:[{name:'models/gemini-2.5-flash-lite',supportedGenerationMethods:['generateContent']}]});
  assert.match(uri.pathname,/:generateContent$/);
  assert.ok(!String(init.body).includes('inlineData')&&!String(init.body).includes(aqFixture));
  assert.match(String(init.body),/Reply with the single word OK/);
  return Response.json({candidates:[{content:{role:'model',parts:[{text:'OK'}]},finishReason:'STOP'}]});
 };
 const hybrid=new HybridAi(s.db,vault,{camera:()=>false,video:offlineVideo,notify:()=>{}});
 try{
  const verified=await hybrid.verify(' '+aqFixture+' ');
  assert.match(verified.state,/API Key hợp lệ/);
  assert.deepEqual(started,['/v1beta/models','/v1beta/models/gemini-2.5-flash-lite:generateContent']);
  assert.equal(hybrid.diagnostic().status,200);assert.equal(hybrid.diagnostic().authentication,'x-goog-api-key');
  assert.ok(!JSON.stringify(hybrid.diagnostic()).includes(aqFixture));
  hybrid.configure({enabled:false},aqFixture);hybrid.configure({},'');
  const stored=s.db.prepare('SELECT secret FROM gemini_secret').get().secret;
  assert.equal(vault.decryptString(stored),aqFixture);
 }finally{globalThis.fetch=originalFetch;await hybrid.stop();s.db.close();}
});

test('Google rejection is translated by status or reason and safe diagnostics exclude raw server errors',async()=>{
 const {s}=await fixture();
 let status=403,reason='API_KEY_SERVICE_BLOCKED';
 const hybrid=new HybridAi(s.db,vault,{camera:()=>true,video:offlineVideo,notify:()=>{}},()=>({
  models:async()=>['gemini-2.5-flash-lite'],
  generate:async()=>({text:'',tokens:0}),
  check:async()=>{throw Object.assign(Error(reason+' credentials sample '+aqFixture),{status});},
 }));
 try{
  for(const [http,code,mapped] of [[400,'API_KEY_INVALID','API_KEY_INVALID'],[400,'ACCESS_TOKEN_TYPE_UNSUPPORTED','ACCESS_TOKEN_TYPE_UNSUPPORTED'],
    [403,'API_KEY_SERVICE_BLOCKED','PROJECT_SERVICE'],[403,'PERMISSION_DENIED','PERMISSION_DENIED'],[404,'model not found','MODEL_NOT_FOUND'],
    [429,'RESOURCE_EXHAUSTED','RESOURCE_EXHAUSTED'],[503,'UNAVAILABLE','SERVER_ERROR']]){
   status=http;reason=code;
   await assert.rejects(hybrid.verify(aqFixture));
   assert.equal(hybrid.diagnostic().code,mapped);assert.ok(!JSON.stringify(hybrid.state()).includes(aqFixture));
  }
  assert.equal(geminiFailure({cause:{code:'ENOTFOUND'}}).code,'DNS');
  assert.equal(geminiFailure({cause:{code:'ERR_TLS_CERT_ALTNAME_INVALID'}}).code,'TLS');
  assert.equal(geminiFailure({name:'TimeoutError'}).code,'TIMEOUT');
 }finally{await hybrid.stop();s.db.close();}
});

test('Bounded discovery keeps same-IP logical channels separate and stores explicit frame and FFprobe evidence',async()=>{
 const {s,add}=await fixture(),cams=Array.from({length:4},(_,i)=>add('Mắt '+i));
 let concurrent=0,max=0,probes=0;
 const mock={authBlocked:()=>false,surveyProfiles:async(camera)=>{
  max=Math.max(max,++concurrent);await delay(60);concurrent--;probes++;
  const w=camera.channel===1?2304:camera.channel===2?2688:1920,h=camera.channel===1?1296:camera.channel===2?1664:1080;
  return {profiles:[{id:'hd',role:'main',width:w,height:h,fps:20,codec:'h265',bitrate:1_200_000,source:'sensor-'+camera.channel,variant:1},
   {id:'sd',role:'sub',width:640,height:352,source:'sensor-'+camera.channel},{id:'third',role:'third',width:1280,height:720,source:'sensor-'+camera.channel}],
   options:[{width:w,height:h},{width:1920,height:1080}],error:''};
 }};
 const manager=new ResolutionManager(s,mock);
 try{
  manager.start();
  await sleepUntil(()=>manager.state().done===4);
  assert.equal(probes,4);assert.equal(max,2);
  assert.equal(manager.state(cams[0].id).cameras[cams[0].id].profiles[0].mp,megapixels(2304,1296));
  assert.match(manager.state(cams[1].id).cameras[cams[1].id].profiles[0].label,/4.47 MP/);
  assert.equal(manager.state(cams[0].id).cameras[cams[0].id].profiles[0].source,'sensor-1');
  assert.equal(manager.state(cams[1].id).cameras[cams[1].id].profiles[0].source,'sensor-2');
  assert.equal(manager.variant(cams[0].id,'hd',0),1);
  assert.deepEqual(manager.apply(cams.map(c=>c.id),'pixels:2688x1664').changed,[cams[1].id]);
  manager.observe(cams[1].id,'sd',640,352,0);
  assert.equal(manager.state(cams[1].id).cameras[cams[1].id].selected,'hd');
  assert.equal(manager.state(cams[1].id).cameras[cams[1].id].playing.id,'sd');
  const restart=new ResolutionManager(s,mock);
  assert.equal(restart.state(cams[1].id).cameras[cams[1].id].selected,'hd');
  assert.equal(restart.state(cams[1].id).cameras[cams[1].id].playing,null);
  assert.equal(restart.state(cams[1].id).cameras[cams[1].id].profiles.length,3);
  await restart.close();
 }finally{await manager.close();s.db.close();}
});

test('Portable backup retains verified profile and fullscreen name preference without active renderer state',async()=>{
 const from=await fixture(),to=await fixture(),c=from.add('Kênh chính','imou');
 const transport={authBlocked:()=>false,surveyProfiles:async()=>({profiles:[],options:[],error:''})};
 const res=new ResolutionManager(from.s,transport);
 const exportTool=new PortableBackup(from.s.db,from.root,vault),importTool=new PortableBackup(to.s.db,to.root,vault);
 try{
  res.observe(c.id,'hd',2304,1296,0);
  res.apply([c.id],'hd');
  from.s.db.prepare('INSERT INTO fire_settings(key,data) VALUES(?,?)').run('overlayNames117',JSON.stringify({normal:true,fullscreen:true,size:18,opacity:60}));
  const file=join(from.root,'profiles.firebackup'),restored=join(to.root,'profiles.sqlite'),password='fixture-strong-pass-117';
  await exportTool.export(file,password,'custom',['cameras','views','app']);
  const plan=await importTool.prepare(file,password,'merge',['cameras','views','app'],'');
  await importTool.stage(plan,restored);
  const db=new DatabaseSync(restored);
  try{
   assert.match(db.prepare('SELECT data FROM resolution_profiles WHERE camera_id=?').get(c.id).data,/2304/);
   assert.match(db.prepare('SELECT data FROM logical_channels WHERE id=?').get(c.id).data,/"quality":"hd"/);
   assert.equal(JSON.parse(db.prepare("SELECT data FROM fire_settings WHERE key='overlayNames117'").get().data).size,18);
  }finally{db.close();}
 }finally{await res.close();await exportTool.shutdown(true);await importTool.shutdown(true);from.s.db.close();to.s.db.close();}
});
