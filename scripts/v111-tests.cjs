
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {mkdtemp,copyFile,readFile,writeFile}=require('node:fs/promises');
const {resolve,join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {DataHome,dataHome,verifyDatabase,databaseName}=require('../dist/main/data-home');
const {Store}=require('../dist/main/store');
const {SecurityStore}=require('../dist/main/security-store');
const {Control}=require('../dist/main/control');
const {NvrScanner}=require('../dist/main/nvr');
const vault=require('./fixture-vault.cjs');
const delay=ms=>new Promise(yes=>setTimeout(yes,ms));
const scratch=()=>mkdtemp(join(resolve('..'),'v111-'));
const camera={id:'',name:'Camera fixture',source:'camera',brand:'ezviz',ip:'127.0.0.1',username:'admin',password:'SYNTHETIC-CREDENTIAL',
 onvifPort:80,onvifPath:'/onvif/device_service',rtspPort:554,model:'fixture',mainPath:'/ch1/main',subPath:'/ch1/sub',channel:1,
 protocol:'rtsp',mode:'off',start:'00:00',end:'00:00'};
async function open(dir,seed=false){
 const s=new Store(dir,vault);
 await s.upgrade(false);new SecurityStore(s.db);
 if(seed)s.upgrade111();
 return s;
}
test('Roaming import preserves genuine DPAPI bytes and only adds the approved second eye',{skip:!process.env.FIRE_V110_DB},async()=>{
 const dir=await scratch(),legacy=join(dir,'old.sqlite'),fresh=join(dir,'local');
 await copyFile(process.env.FIRE_V110_DB,legacy);
 const initial=await readFile(legacy),home=new DataHome(fresh,[legacy]);
 assert.equal((await home.prepare()).imported,true);
 const s=await open(fresh),before=s.cameras();
 const original=s.db.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all();
 assert.equal(original.length,2);
 assert.equal(s.upgrade111().addedSecond,true);
 assert.deepEqual(s.db.prepare('SELECT id,secret FROM physical_devices ORDER BY id').all(),original);
 const hue=before.find(c=>c.ip==='192.168.1.201'),yard=before.find(c=>c.ip==='192.168.1.22');
 assert.deepEqual(s.camera(hue.id),hue);
 const saved=s.camera(yard.id),eye2=s.cameras().find(c=>c.ip===yard.ip&&c.channel===2);
 assert.equal(saved.id,yard.id);assert.equal(saved.mainPath,yard.mainPath);
 assert.equal(eye2.mainPath,'/ch2/main');assert.equal(eye2.deviceId,yard.deviceId);assert.equal(eye2.lensCrop,undefined);
 assert.equal(s.cameras().some(c=>['192.168.1.29','192.168.1.6','192.168.1.129'].includes(c.ip)),false);
 assert.equal(verifyDatabase(s.db),4);
 s.remove(eye2.id);s.db.close();
 const again=await open(fresh,true);
 assert.equal(again.cameras().length,2);assert.equal((await home.listing()).length,1);
 assert.deepEqual(await readFile(legacy),initial);
 assert.equal((await home.prepare()).imported,false);again.db.close();
 assert.equal(dataHome('C:\\Users\\User\\AppData\\Roaming','C:\\Users\\User\\AppData\\Local'),process.platform==='win32'?'C:\\Users\\User\\AppData\\Local\\IMOU-Camera-Manager-FIRE':'C:\\Users\\User\\AppData\\Local/IMOU-Camera-Manager-FIRE');
});
test('scoped layout, viewer preferences, NVR credentials, tombstones, backup and restore survive restart',async()=>{
 const dir=await scratch(),db=await open(dir,true),home=new DataHome(dir);
 const lan=db.save(camera),nvr={...camera,source:'nvr',brand:'dahua'};
 const input=[{...nvr,name:'One',mainPath:'/one'},{...nvr,channel:2,name:'Two',mainPath:'/two'}];
 const added=db.installNvr(nvr,'Bench NVR',input,false);
 const channels=db.cameras().filter(x=>x.deviceId===added.id);
 assert.equal(channels.length,2);
 assert.ok(channels.every(c=>db.device(c.id).password===camera.password));
 db.setViewLayout('nvr',{slots:[channels[1].id,null,channels[0].id],size:6,locked:true,sort:'manual',filter:added.id});
 db.setViewLayout('lan',{slots:[null,lan.id],size:9,locked:false,sort:'manual',filter:''});
 db.setLastView('nvr');db.setQuality(lan.id,'hd');db.link(channels[0].id,lan.id);
 const snapshot=await home.snapshot(db.db);
 assert.ok((await home.listing()).some(item=>item.name===snapshot));
 db.remove(channels[1].id);
 assert.equal(db.installNvr({...nvr,deviceId:added.id,password:''},'Bench NVR',input,false).added,0);
 assert.equal(db.cameras().filter(c=>c.source==='nvr').length,1);
 const corrupt=join(dir,'bad.sqlite');await writeFile(corrupt,'invalid');
 await assert.rejects(()=>home.queueRestore(corrupt,true));
 assert.equal(db.cameras().length,2);
 await home.queueRestore(snapshot);
 assert.equal(db.cameras().length,2);
 db.db.close();
 assert.equal((await home.prepare()).restored,true);
 const restored=await open(dir,true);
 assert.equal(restored.cameras().length,3);
 assert.deepEqual(restored.viewLayout('nvr').slots,[channels[1].id,null,channels[0].id]);
 assert.deepEqual(restored.viewLayout('lan').slots,[null,lan.id]);
 assert.equal(restored.viewLayout('nvr').filter,added.id);
 assert.equal(restored.lastView(),'nvr');assert.equal(restored.camera(lan.id).quality,'hd');
 assert.equal(restored.device(channels[1].id).password,camera.password);
 assert.equal(restored.linked(channels[0].id),lan.id);
 assert.equal(restored.viewLayout('nvr').locked,true);
 restored.db.close();
});
test('corrupt legacy is never promoted over canonical profile',async()=>{
 const dir=await scratch(),bad=join(dir,'bad.sqlite'),home=new DataHome(join(dir,'new'),[bad]);
 await writeFile(bad,'SQLite corrupt fixture');
 await assert.rejects(()=>home.prepare());
 await assert.rejects(()=>readFile(home.location),/ENOENT/);
 assert.equal(await readFile(bad,'utf8'),'SQLite corrupt fixture');
});
function onvifFixture(){
 const state={calls:[],presets:[],place:{x:0,y:0,z:0},locked:false};
 const server=createServer((req,res)=>{
  let body='';req.on('data',c=>body+=c);
  req.on('end',()=>{
   const action=body.match(/<m:([A-Za-z]+)/)?.[1]||'', base='http://127.0.0.1:'+server.address().port;
   const tag=(key,val)=>'<'+key+'>'+val+'</'+key+'>';
   const token=key=>body.match(new RegExp('<m:'+key+'>([^<]*)</m:'+key+'>'))?.[1]||'';
   const reply=(data='',op=action)=>res.end('<Envelope><Body><'+op+'Response>'+data+'</'+op+'Response></Body></Envelope>');
   const s=(name,dim=2)=>'<'+name+'>'+tag('URI','urn:fixture:'+name)+'<XRange><Min>-1</Min><Max>1</Max></XRange>'+(dim===2?'<YRange><Min>-1</Min><Max>1</Max></YRange>':'')+'</'+name+'>';
   const ptzRanges=s('ContinuousPanTiltVelocitySpace')+s('ContinuousZoomVelocitySpace',1)+s('RelativePanTiltTranslationSpace')+s('AbsolutePanTiltPositionSpace')+s('AbsoluteZoomPositionSpace',1);
   state.calls.push({action,profile:token('ProfileToken'),body});
   if(action==='GetCapabilities')return reply('<Capabilities><Media><XAddr>'+base+'/media</XAddr></Media><PTZ><XAddr>'+base+'/ptz</XAddr></PTZ></Capabilities>');
   const profile=(suffix,id,ptzControl,w)=>'<Profiles token="'+id+'-'+suffix+'"><Name>Canal '+id+'</Name><VideoSourceConfiguration><SourceToken>'+id+
    '</SourceToken></VideoSourceConfiguration><VideoEncoderConfiguration><Resolution><Width>'+w+'</Width><Height>480</Height></Resolution></VideoEncoderConfiguration>'+
    (ptzControl?'<PTZConfiguration token="cfgB"><NodeToken>motor</NodeToken></PTZConfiguration>':'')+'</Profiles>';
   if(action==='GetProfiles')return reply(profile('HD','A',false,1920)+profile('SD','A',false,640)+profile('HD','B',true,1280)+profile('SD','B',true,480)+profile('HD','C',false,1280));
   if(action==='GetVideoSources')return reply('<VideoSources token="A"/><VideoSources token="B"/><VideoSources token="C"/>');
   if(action==='GetDeviceInformation')return reply('<Model>NVR fixture</Model><FirmwareVersion>test</FirmwareVersion>');
   if(action==='GetStreamUri'){
    const profile=token('ProfileToken'),path=profile==='C-HD'?'A-HD':profile;
    return reply('<MediaUri><Uri>rtsp://127.0.0.1:8554/'+path+'</Uri></MediaUri>');
   }
   if(action==='GetNodes')return reply('<PTZNode token="motor"><MaximumNumberOfPresets>5</MaximumNumberOfPresets><HomeSupported>true</HomeSupported></PTZNode>');
   if(action==='GetConfigurations')return reply('<PTZConfiguration token="cfgB"><NodeToken>motor</NodeToken></PTZConfiguration>');
   if(action==='GetConfigurationOptions')return reply('<PTZConfigurationOptions><Spaces>'+ptzRanges+'</Spaces><PTZTimeout><Min>PT0.2S</Min><Max>PT1S</Max></PTZTimeout></PTZConfigurationOptions>');
   if(action==='GetPresets')return reply(state.presets.map(x=>'<Preset token="'+x.id+'"><Name>'+x.name+'</Name></Preset>').join(''));
   if(action==='SetPreset'){
    const name=token('PresetName'),id=token('PresetToken')||'preset-'+(state.presets.length+1);
    state.presets=state.presets.filter(p=>p.id!==id);state.presets.push({name,id,place:{...state.place}});
    return reply(tag('PresetToken',id));
   }
   if(action==='GotoPreset'){const p=state.presets.find(x=>x.id===token('PresetToken'));if(p)state.place={...p.place};return reply();}
   if(action==='GetStatus')return reply('<PTZStatus><Position><PanTilt x="'+state.place.x+'" y="'+state.place.y+'"/><Zoom x="'+state.place.z+'"/></Position><MoveStatus><PanTilt>IDLE</PanTilt><Zoom>IDLE</Zoom></MoveStatus></PTZStatus>');
   if(action==='RemovePreset'){state.presets=state.presets.filter(p=>p.id!==token('PresetToken'));return reply();}
   if(action==='ContinuousMove'){
    const m=body.match(/PanTilt x="([^"]+)" y="([^"]+)"/);
    if(m){state.place.x=Number(m[1]);state.place.y=Number(m[2]);}
    const z=body.match(/Zoom x="([^"]+)"/);if(z)state.place.z=Number(z[1]);
    return reply();
   }
   if(['Stop','GotoHomePosition','AbsoluteMove','RelativeMove'].includes(action))return reply();
   res.writeHead(404);res.end();
  });
 });
 return {server,state};
}
test('NVR ONVIF discovery keeps source tokens separate, rejects duplicate URI and preserves names on sync',async()=>{
 const {server}=onvifFixture();
 await new Promise(yes=>server.listen(0,'127.0.0.1',yes));
 const store=await open(await scratch(),true);
 const inspected=[];
 const media={probeURL:async url=>{inspected.push(new URL(url).pathname);return {ok:true,code:'ok',reason:'',width:640,height:480};}};
 const tool=new NvrScanner(media,store),input={...camera,source:'nvr',brand:'onvif',protocol:'onvif',onvifPort:server.address().port,mainPath:'',subPath:''};
 try{
  const id=tool.begin(input,{name:'Test NVR',useOnvif:true,numbers:[]},true);
  for(let i=0;i<100&&!tool.status(id).done;i++)await delay(25);
  const scan=tool.status(id);
  assert.equal(scan.rows.length,3);assert.deepEqual(scan.rows.map(x=>x.hd.code),['ok','ok','duplicate']);
  assert.deepEqual(inspected,['/A-HD','/A-SD','/B-HD','/B-SD','/A-HD']);
  const result=tool.commit(id,[1,2,3],false);
  const cs=store.cameras();
  assert.equal(result.added,2);assert.deepEqual(cs.map(x=>x.sourceId),['A','B']);assert.equal(cs[0].deviceId,cs[1].deviceId);
  assert.equal(cs[1].nvrName,'Test NVR');
  store.save({...cs[0],name:'User name',password:''});
  const again=tool.begin({...input,deviceId:result.id},{name:'Test NVR',useOnvif:true,numbers:[]},false);
  for(let i=0;i<100&&!tool.status(again).done;i++)await delay(25);
  assert.equal(tool.commit(again,[1,2],false).added,0);assert.equal(store.camera(cs[0].id).name,'User name');
 }finally{store.db.close();await new Promise(yes=>server.close(yes));}
});
test('PTZ detects a fixed source and exact NVR channel capability, sends eight directions and stops on lease expiry',async()=>{
 const {server,state}=onvifFixture();
 await new Promise(yes=>server.listen(0,'127.0.0.1',yes));
 const store=await open(await scratch(),true),moved=[];
 const media={audioCapabilities:async()=>({input:true,output:false,codecs:[]}),stopTalk:()=>{},talkActive:()=>false};
 const ctl=new Control(store,media,(...input)=>moved.push(input));
 try{
  const fixed=store.save({...camera,sourceId:'A',protocol:'onvif',onvifPort:server.address().port});
  const onboard={...camera,source:'nvr',sourceId:'B',protocol:'onvif',onvifPort:server.address().port,channel:2};
  const n=store.installNvr(onboard,'Controlled NVR',[onboard],false);
  const live=store.cameras().find(x=>x.deviceId===n.id);
  assert.equal((await ctl.inspect(fixed.id)).capabilities.pan,false);
  const cap=(await ctl.inspect(live.id)).capabilities;
  assert.equal(cap.pan,true);assert.equal(cap.zoom,true);assert.equal(cap.absolute,true);assert.equal(cap.profile,'B-HD');
  assert.equal(cap.twoWay,false);
  for(const x of [-1,0,1])for(const y of [-1,0,1])if(x||y){await ctl.hold(live.id,x,y,0,.7);await ctl.end(live.id);}
  const commands=state.calls.filter(c=>c.action==='ContinuousMove');
  assert.equal(commands.length,8);
  assert.ok(commands.every(c=>c.profile==='B-HD'&&c.body.includes('<m:Timeout>PT0.950S')));
  await ctl.hold(live.id,0,0,1,.5);await delay(1050);
  assert.ok(state.calls.some(c=>c.action==='Stop'&&c.profile==='B-HD'));
  assert.ok(moved.every(m=>m[0]===live.id));assert.equal(state.place.z,.5);
  state.place={x:.4,y:.2,z:.5};const scenes=(await ctl.saveScene(live.id,'Gate')).scenes;
  let name=(await ctl.rename(live.id,scenes[0].id,'Yard')).scenes[0].name;assert.equal(name,'Yard');
  state.place={x:0,y:0,z:0};await ctl.go(live.id,scenes[0].id);
  assert.deepEqual(state.place,{x:.4,y:.2,z:.5},JSON.stringify({presets:state.presets,scene:scenes[0],calls:state.calls.slice(-7).map(c=>[c.action,c.profile,c.body.match(/<m:PresetToken>([^<]*)/)?.[1]])}));
  ctl.savePrefs(live.id,{home:scenes[0].id});
  state.place={x:-.3,y:0,z:0};await ctl.home(live.id);assert.equal(state.place.x,.4);
  state.presets.push({name:'External',id:'external',place:{x:0,y:0,z:0}});
  const sync=(await ctl.sync(live.id)).scenes;const external=sync.find(p=>p.token==='external');
  await ctl.remove(live.id,external.id,true);assert.ok(state.presets.some(p=>p.id==='external'));
  await ctl.remove(live.id,scenes[0].id,true);assert.ok(!state.presets.some(p=>p.id===scenes[0].token));
 }finally{await ctl.close();store.db.close();await new Promise(yes=>server.close(yes));}
});

