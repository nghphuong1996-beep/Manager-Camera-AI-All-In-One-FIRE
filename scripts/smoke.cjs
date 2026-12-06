const assert=require('node:assert/strict');
const { spawn }=require('node:child_process');
const { readFile,writeFile,mkdir,mkdtemp,readdir }=require('node:fs/promises');
const { resolve,join }=require('node:path');
const { createServer }=require('node:net');
const { setTimeout:delay }=require('node:timers/promises');
const WebSocket=require('ws');

const root=resolve(__dirname,'..');
const fixture=process.env.FIRE_MEDIAMTX;
const children=new Set();
const output=[];
function child(exe,args,env=process.env) {
  const proc=spawn(exe,args,{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  children.add(proc);
  proc.on('close',()=>children.delete(proc));
  proc.on('error',e=>output.push(e.message));
  for(const s of [proc.stdout,proc.stderr]) s.on('data',v=>{output.push(String(v));if(output.length>80)output.shift();});
  return proc;
}
function port(){
  return new Promise((ok,no)=>{const s=createServer();s.once('error',no);s.listen(0,'127.0.0.1',()=>{const num=s.address().port;s.close(()=>ok(num));});});
}
async function wait(check,label,timeout=25000){
  const end=Date.now()+timeout;
  let error;
  while(Date.now()<end){
    try{const result=await check();if(result)return result;}catch(e){error=e;}
    await delay(300);
  }
  throw Error('Timeout: '+label+(error?' '+error.message:''));
}
async function page(port,path=""){
  const list=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  const url=list.find(t=>t.url==='app://fire/'+path)?.webSocketDebuggerUrl;
  if(!url)return;
  const ws=new WebSocket(url);
  await new Promise((yes,no)=>{ws.on('open',yes);ws.on('error',no);});
  let count=0;
  const invoke=(method,params={})=>new Promise((yes,no)=>{
    const id=++count;
    const expired=setTimeout(()=>{ws.off('message',listener);no(Error('CDP command expired '+method));},30000);
    function listener(raw){
      const j=JSON.parse(String(raw));if(j.id!==id)return;
      clearTimeout(expired);ws.off('message',listener);
      if(j.error||j.result?.exceptionDetails)no(Error(JSON.stringify(j.error||j.result.exceptionDetails)));
      else yes(j.result);
    }
    ws.on('message',listener);
    ws.send(JSON.stringify({id,method,params}));
  });
  return {
    ws,invoke,
    eval:async expression=>(await invoke('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true})).result.value,
    close:()=>ws.close()
  };
}
async function smoke(){
  if(!fixture) throw Error('Set FIRE_MEDIAMTX to a MediaMTX Windows x64 executable.');
  const base=await mkdtemp(join(resolve(__dirname,'..','..'),'smoke-'));
  const data=join(base,'profile'), clips=join(base,'Lưu Trữ Camera thử');
  await mkdir(clips);await mkdir(data);
  const config=join(base,'mediamtx.yml'), rtsp=await port();
  await writeFile(config,[
    'logLevel: warn','rtmp: false','hls: false','webrtc: false','srt: false','moq: false','rtspAddress: 127.0.0.1:'+rtsp,'rtspTransports: [tcp]',
    'authMethod: internal','authInternalUsers:','- user: admin','  pass: FIRE-fixture-only','  ips: [127.0.0.1]','  permissions:','  - action: publish','  - action: read','paths:','  all_others:',''
  ].join('\n'));
  child(fixture,[config]);await delay(1000);
  function publish(path,size,filter,audio='pcm_alaw'){
    return child(join(root,'runtime','ffmpeg.exe'),['-hide_banner','-loglevel','error','-re','-f','lavfi','-i',(filter||'testsrc2=size='+size+':rate=10'),
      ...(audio?['-f','lavfi','-i','sine=frequency=480:sample_rate=48000']:[]),'-c:v','libopenh264','-g','10',
      ...(audio?['-c:a',audio,'-ar','8000','-ac','1']:[]),'-f','rtsp','-rtsp_transport','tcp',
      'rtsp://admin:FIRE-fixture-only@127.0.0.1:'+rtsp+'/'+path]);
  }
  // The compact selector groups profiles by resolution labels.
  const hdSize='1280x720', hdWidth=1280;
  const main=publish('main',hdSize);let sub=publish('sub','320x180');
  const exerciseAudio=process.env.FIRE_AUDIO_FALLBACK==='1';
  if(exerciseAudio)publish('silent','320x180',undefined,'');
  await delay(1700);
  const electron=require('electron');
  const speaker=process.env.FIRE_EXTENDED111==='1'?await require('./rtsp-talk-fixture.cjs').talkFixture():undefined;
  if(speaker) process.once('exit',()=>void speaker.close());
  async function launch(){
    const debug=await port();
    const proc=child(electron,['.', '--no-sandbox','--disable-gpu',...(speaker?['--use-fake-device-for-media-stream']:[]),'--user-data-dir='+data,'--remote-debugging-port='+debug],{...process.env,FIRE_LOCAL_FIXTURE:'1'});
    const cdp=await wait(()=>page(debug),'Electron app renderer');
    if (process.env.FIRE_SMOKE_TRACE==='1') {
    await cdp.invoke('Runtime.enable');
    await cdp.invoke('Network.enable');
    cdp.ws.on('message',raw=>{
      const j=JSON.parse(String(raw));
      if(j.method==='Runtime.exceptionThrown') console.log('page exception',j.params.exceptionDetails.exception?.description);
      if(j.method==='Network.webSocketFrameError') console.log('WS frame error',j.params.errorMessage);
      if(j.method==='Network.webSocketHandshakeResponseReceived') console.log('WS handshake',j.params.response.status);
      if(j.method==='Network.webSocketFrameReceived' && j.params.response.opcode===1) {
        try{console.log('WS type',JSON.parse(j.params.response.payloadData).type);}catch{}
      }
    });
    }
    await wait(()=>cdp.eval("document.body.innerText.includes('Xem trực tiếp') && !!window.fire"),'React application ready');
    return {proc,cdp};
  }
  let {proc,cdp}=await launch();
  const ipc=async(method,...args)=>{
    const result=await cdp.eval('window.fire.call('+[method,...args].map(x=>JSON.stringify(x)).join(',')+')');
    if(!result.ok)throw Error(method+': '+result.error);
    return result.value;
  };
  const device={id:'',name:'Camera mô phỏng',ip:'127.0.0.1',model:'Fixture',username:'admin',password:'FIRE-fixture-only',rtspPort:rtsp,onvifPort:65534,
    onvifPath:'/onvif/device_service',protocol:'rtsp',source:'camera',channel:1,mainPath:'/main',subPath:'/sub',mode:'off',start:'00:00',end:'00:00'};
  const test=await ipc('probe',device);
  assert.equal(test.hd.ok,true,JSON.stringify(test.hd));assert.equal(test.sd.ok,true,JSON.stringify(test.sd));
  console.log('PASS fixture RTSP HD and SD authentication and actual frame decode');
  const wrong=await ipc('probe',{...device,password:'WrongFixtureCode'});
  assert.equal(wrong.hd.ok,false);assert.equal(wrong.sd.ok,false);
  if(wrong.hd.code!=='auth')console.log('MediaMTX refused the credentials without a timely 401/403 observable by FFprobe; class '+wrong.hd.code);
  const rejectRtsp=createServer(socket=>{
   socket.on('error',()=>{});
   socket.on('data',bytes=>{
    const request=String(bytes),sequence=/^CSeq:\s*(\d+)/mi.exec(request)?.[1]||'1';
    socket.end('RTSP/1.0 401 Unauthorized\r\nCSeq: '+sequence+'\r\nContent-Length: 0\r\n\r\n');
   });
  });
  await new Promise((yes,no)=>{rejectRtsp.once('error',no);rejectRtsp.listen(0,'127.0.0.1',yes);});
  try{
   const rejected=await ipc('probe',{...device,rtspPort:rejectRtsp.address().port});
   assert.equal(rejected.hd.code,'auth');assert.equal(rejected.sd.code,'auth');
  }finally{await new Promise(yes=>rejectRtsp.close(yes));}
  const missing=await ipc('probe',{...device,source:'nvr',rtspPort:await port()});
  assert.equal(missing.hd.ok,false);assert.equal(missing.sd.ok,false);
  console.log('PASS explicit RTSP 401, refused fixture credentials and unopened IP:port endpoint');
  const camera=await ipc('save',device);
  const nvr=await ipc('save',{...device,name:'Camera thứ hai mô phỏng',source:'camera',channel:2,...(exerciseAudio?{subPath:'/silent'}:{})});
  const state=await ipc('state');
  assert.equal(state.cameras.length,2);assert.ok(!('password' in state.cameras[0]));
  await ipc('settings',{...state.settings,root:clips,tray:false});
  await cdp.invoke('Page.reload',{ignoreCache:true});
  await wait(()=>cdp.eval("document.querySelectorAll('.tile').length===2"),'camera dashboard reload');
  const tile=(name)=>'document.querySelector('+JSON.stringify('[data-testid="tile-'+name+'"]')+')';
  const cams=tile(camera.name), nvrs=tile(nvr.name);
  await cdp.eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Cài đặt')).click()");
  await cdp.eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Xem trực tiếp')).click()");
  await wait(()=>cdp.eval(cams+"?.querySelector('video[data-active=true]')?.videoWidth===320 && "+nvrs+"?.querySelector('video[data-active=true]')?.videoWidth===320"),'two tile SD actual frame',45000);
  console.log('PASS two concurrent live H.264 cameras');
  if(process.env.FIRE_DESKTOP_BENCH5==='1'){
   const cameras=[camera,nvr];
   for(let i=3;i<=11;i++){
    const path='bench5-'+i;publish(path,'320x180');
    cameras.push(await ipc('save',{...device,name:'Kênh thử '+i,channel:i,mainPath:'/'+path,subPath:'/'+path}));
   }
   for(const item of cameras)await ipc('saveAi',item.id,{...await ipc('ai',item.id),level:'person'});
   await ipc('gridSize','lan',11);
   await cdp.invoke('Page.reload',{ignoreCache:true});
   await wait(()=>cdp.eval("document.querySelectorAll('.tile .device-status.online').length===11"),'11 presented H.264 streams',65000);
   await wait(async()=>(await ipc('security')).telemetry.aiMs>0,'camera analysis worker',14000);
   await ipc('performanceState');await delay(6500);
   const view=await ipc('performanceState');
   const stored=await ipc('cameraThumbnails',cameras.map(item=>item.id));
   assert.equal(stored.length,11);
   console.log('PASS 11 synthetic camera streams with AI and current thumbnail records');
   console.log('Electron sampled CPU/RAM',JSON.stringify(view));
   console.log('Local worker status',JSON.stringify((await ipc('security')).telemetry));
   await cdp.invoke('Browser.close').catch(()=>{});cdp.close();return;
  }
  if(exerciseAudio){
   const command=title=>'document.querySelector('+JSON.stringify('.camera-command-bar [title="'+title+'"]:not(:disabled)')+')';
   await cdp.eval(nvrs+".click(); window.__silent="+nvrs+".querySelector('video[data-active=true]');window.__neighbor="+cams+".querySelector('video[data-active=true]');true");
   assert.equal(await cdp.eval('window.__silent.srcObject.getAudioTracks().length'),0);
   await wait(()=>cdp.eval('!!'+command('Bật âm thanh')),'volume button allows discovery on silent SD');
   await cdp.eval(command('Bật âm thanh')+'.click()');
   assert.equal(await cdp.eval(nvrs+".querySelector('video[data-active=true]')===window.__silent"),true);
   await wait(()=>cdp.eval("(()=>{const video="+nvrs+".querySelector('video[data-active=true]');return video.videoWidth==="+hdWidth+"&&!video.muted&&video.srcObject?.getAudioTracks().length>0})()"),'fallback to audible HD',28000);
   assert.equal(await cdp.eval(cams+".querySelector('video[data-active=true]')===window.__neighbor"),true);
   await wait(()=>cdp.eval('!!'+command('Tắt âm thanh')),'volume button updates after audio fallback');
   await cdp.eval(command('Tắt âm thanh')+'.click()');
   await wait(()=>cdp.eval(nvrs+".querySelector('video[data-active=true]').muted"),'mute after audio fallback');
   console.log('PASS silent SD retains its picture until audible HD is ready; adjacent camera stays mounted and mute works');
   await cdp.invoke('Browser.close').catch(()=>{});cdp.close();return;
  }
  await cdp.eval("window.__seam={checks:0,missing:0,start:performance.now()};window.__seam.timer=setInterval(()=>{const v="+cams+".querySelector('video[data-active=true]');window.__seam.checks++;if(!v||!v.videoWidth||v.readyState<2)window.__seam.missing++;},10)");
  await ipc('resolutionScan117',[camera.id]);
  await wait(async()=>(await ipc('resolutionState117')).cameras[camera.id]?.profiles.find(p=>p.id==='hd'),'verified HD profile');
  const quality=async (id,cameraId=camera.id)=>{
    const target=cameraId===camera.id?cams:nvrs;
    await cdp.eval(target+".click()");
    const selector='select[aria-label="Độ phân giải camera đã chọn"]';
    await wait(()=>cdp.eval("[...document.querySelector("+JSON.stringify(selector)+").options].some(x=>x.value==="+JSON.stringify(id)+")"),'rendered '+id+' profile');
    await cdp.eval("(()=>{const q=document.querySelector("+JSON.stringify(selector)+");q.value="+JSON.stringify(id)+";q.dispatchEvent(new Event('change',{bubbles:true}));})()");
  };
  await quality('hd');
  await wait(()=>cdp.eval(cams+"?.querySelector('video[data-active=true]')?.videoWidth==="+hdWidth),'HD toggle actual frame',30000);
  if(process.env.FIRE_SWITCH_REPEAT==='1'){
   await ipc('resolutionScan117',[nvr.id]);
   for(const [device,selector,mode,size] of [[nvr,nvrs,'hd',hdWidth],[camera,cams,'sd',320],[nvr,nvrs,'sd',320],[camera,cams,'hd',hdWidth]]){
    await quality(mode,device.id);
    await wait(()=>cdp.eval(selector+"?.querySelector('video[data-active=true]')?.videoWidth==="+size),'repeated '+device.name+' '+mode,42000);
   }
   console.log('PASS repeated opposite HD/SD transitions on two active camera channels');
   await cdp.invoke('Browser.close').catch(()=>{});cdp.close();return;
  }
  const seam=await cdp.eval("clearInterval(window.__seam.timer);({missing:window.__seam.missing,checks:window.__seam.checks,ms:Math.round(performance.now()-window.__seam.start)})");
  assert.ok(seam.checks>5);assert.equal(seam.missing,0);console.log('PASS seamless SD to HD sampled on active video',JSON.stringify(seam));
  const toggle=title=>'document.querySelector('+JSON.stringify('.camera-command-bar [title="'+title+'"]:not(:disabled)')+')';
  await wait(()=>cdp.eval('!!'+toggle('Bật âm thanh')),'actual received audio track',12000);
  await cdp.eval("window.__audioVideo="+cams+".querySelector('video[data-active=true]');window.__audioSource=window.__audioVideo.srcObject;"+toggle('Bật âm thanh')+".click()");
  await wait(()=>cdp.eval("!window.__audioVideo.muted"),'unmute existing track');
  await wait(()=>cdp.eval('!!'+toggle('Tắt âm thanh')),'rendered mute action');
  await cdp.eval(toggle('Tắt âm thanh')+".click()");
  await wait(()=>cdp.eval("window.__audioVideo.muted"),'mute existing track');
  assert.equal(await cdp.eval(cams+".querySelector('video[data-active=true]')===window.__audioVideo&&window.__audioVideo.srcObject===window.__audioSource&&window.__audioVideo.videoWidth==="+hdWidth),true);
  console.log('PASS mute/unmute on the same active DOM node and WebRTC MediaStream');
  console.log('PASS HD/SD from 320x180 to '+hdSize);
  if(process.env.FIRE_EXTENDED==='1'){
    const live="Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Xem trực tiếp')).click()";
    await cdp.eval("document.querySelector('button[aria-label=\"Chọn bố cục\"]').click()");
    await wait(()=>cdp.eval("!!document.querySelector('button[aria-label=\"Bố cục 6 ô\"]')"),'layout menu');
    await cdp.eval("document.querySelector('button[aria-label=\"Bố cục 6 ô\"]').click()");
    await cdp.eval("document.querySelector('button[title=\"Tùy chỉnh sắp xếp\"]').click()");
    await cdp.eval("document.querySelector('button[title=\"Sắp xếp camera\"][aria-pressed=\"false\"]')?.click();true");
    await wait(()=>cdp.eval("document.querySelectorAll('.camera-grid > *').length===6"),'6-camera layout');
    await cdp.eval("window.__stableVideo="+cams+".querySelector('video');true");
    await cdp.eval("(()=>{const cel="+cams+",dt=new DataTransfer();cel.querySelector('.grip').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));document.querySelector('[data-slot=\"6\"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));return true;})()");
    await wait(()=>cdp.eval(cams+"?.dataset.slot==='6'"),'drop into slot 6');
    assert.equal(await cdp.eval(cams+".querySelector('video')===window.__stableVideo"),true);
    await cdp.eval("document.querySelector('[title=\"Khóa bố cục\"]').click()");
    await wait(async()=> (await ipc('state')).wall.locked,'layout locked');
    await assert.rejects(()=>ipc('wall','move',5,0),/khóa/);
    await cdp.eval("document.querySelector('[title=\"Mở khóa bố cục\"]').click()");
    await wait(async()=>!(await ipc('state')).wall.locked,'layout unlocked');
    await cdp.eval("document.querySelector('[title=\"Hoàn tác sắp xếp\"]').click()");
    await wait(()=>cdp.eval(cams+"?.dataset.slot==='1'"),'Undo move');
    await cdp.eval("(()=>{const cel="+cams+",dt=new DataTransfer();cel.querySelector('.grip').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt}));document.querySelector('[data-slot=\"2\"]').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt}));return true;})()");
    await wait(()=>cdp.eval(cams+"?.dataset.slot==='2' && "+nvrs+"?.dataset.slot==='1'"),'swap');
    await cdp.eval("document.querySelector('[title=\"Toàn màn hình lưới\"]').click()");
    await wait(()=>cdp.eval("!!document.querySelector('.screen-grid')"),'fullscreen grid');
    await cdp.eval(cams+".dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));true");
    await wait(()=>cdp.eval("!!document.querySelector('.screen-single .single-tile')"),'single full');
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
    await wait(()=>cdp.eval("!!document.querySelector('.screen-grid')"),'escape to grid');
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
    await wait(()=>cdp.eval("!document.querySelector('.screen')"),'escape to normal');
    assert.equal(await cdp.eval(cams+".querySelector('video')===window.__stableVideo"),true);
    console.log('PASS simulated grid 6 slots, drag to empty, swap, lock, undo, fullscreen grid and single, Escape, retained video element');
    const fitNow=await cdp.eval(cams+".querySelector('video').style.objectFit");
    assert.equal(fitNow,'contain');
    await cdp.eval(live);
    for(const [width,height] of [[1366,768],[1920,1080],[2560,1440],[3840,2160],[1024,768]]){
      await cdp.invoke('Emulation.setDeviceMetricsOverride',{width,height,mobile:false,deviceScaleFactor:1});
      await wait(()=>cdp.eval('innerWidth==='+width),'test viewport sizing');
      const dimensions=await cdp.eval('(()=>{const grid=document.querySelector(".camera-grid"),tile='+cams+';const rect=tile.getBoundingClientRect();return [getComputedStyle(grid).gridTemplateColumns.split(" ").length,rect.width/rect.height];})()');
      assert.ok([2,3].includes(dimensions[0]));assert.ok(Math.abs(dimensions[1]-16/9)<.03);
    }
    await cdp.invoke('Emulation.clearDeviceMetricsOverride');await delay(500);
    const beforePane=await cdp.eval("document.querySelector('.camera-grid').getBoundingClientRect().width");
    await cdp.eval(cams+".click()");
    await wait(()=>cdp.eval("!!document.querySelector('.camera-control')"),'camera control drawer');
    assert.equal(await cdp.eval("document.querySelector('.camera-grid').getBoundingClientRect().width"),beforePane);
    await cdp.eval("document.querySelector('[title=\"Thu gọn điều khiển\"]').click()");
    await wait(()=>cdp.eval("!!document.querySelector('.control-knob')"),'collapsed controller');
    await cdp.eval("document.querySelector('.control-knob').click()");
    await wait(()=>cdp.eval("!!document.querySelector('.compact-actions')"),'expanded controller');
    await cdp.eval("document.querySelector('[title=\"Mở điều khiển nâng cao\"]').click()");
    await wait(()=>cdp.eval("!!document.querySelector('.control-body')"),'advanced controller');
    await cdp.eval("document.querySelector('[title=\"Đóng bảng điều khiển\"]').click()");
    await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
    for(const [fit,objectFit] of [['cover','cover'],['stretch','fill'],['contain','contain']]){
      await ipc('cameraDisplay',camera.id,{name:camera.name,aspect:'wide',fit,fitExplicit:true});
      await cdp.invoke('Page.reload',{ignoreCache:true});
      await wait(()=>cdp.eval(cams+"?.querySelector('video')?.style.objectFit==="+JSON.stringify(objectFit)),'display fit '+fit);
    }
    console.log('PASS five landscape viewport sizes, adaptive 6-tile geometry, three video fits and stable grid with the control drawer');
    await cdp.eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Cài đặt')).click()");
    await wait(()=>cdp.eval("!!document.querySelector('.backup-panel')"),'portable backup panel');
    await cdp.eval("(()=>{const input=document.querySelector('.settings-form input[type=number]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'14');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
    await wait(async()=>(await ipc('state')).settings.retentionDays===14,'debounced settings persistence');
    await wait(async()=>(await ipc('preferences112')).tab==='settings','saved last tab');
    await cdp.invoke('Page.reload',{ignoreCache:true});
    await wait(()=>cdp.eval("!!document.querySelector('.backup-panel')"),'settings tab restored on reload');
    await cdp.eval(live);
    await wait(async()=>(await ipc('preferences112')).tab==='live','last tab restored to live for other regressions');
    console.log('PASS backup panel and debounced settings write, last tab persists after reload');
    for(let count=1;count<=25;count++){
      await ipc('gridSize','lan',count);assert.equal((await ipc('state')).walls.lan.size,count);
    }
    await ipc('gridSize','lan',6);
    await cdp.invoke('Page.reload',{ignoreCache:true});
    await wait(()=>cdp.eval("document.querySelectorAll('.camera-grid>section,.camera-grid>button').length===6"),'return to six');
    console.log('PASS values 1–25 are accepted and 6 restored, compact controller collapses and expands');
    if(process.env.FIRE_SIX==='1'){
      const extras=[];
      try{
        const count=process.env.FIRE_ELEVEN==='1'?11:6;
        await ipc('gridSize','lan',count);
        for(let i=3;i<=count;i++){
          const path='extra-'+i;
          const feed=publish(path,'320x180');
          const config=await ipc('save',{...device,name:'Nguồn thử '+i,channel:i,mainPath:'/'+path,subPath:'/'+path});
          extras.push({config,feed});
        }
        await cdp.invoke('Page.reload',{ignoreCache:true});
        await cdp.invoke('Performance.enable');
        await wait(()=>cdp.eval("Array.from(document.querySelectorAll('.tile')).length==="+count+" && Array.from(document.querySelectorAll('.tile .device-status')).every(x=>x.textContent==='Online')"),'actual presented synthetic streams',60000);
        await delay(5000);
        const status=await cdp.eval("Array.from(document.querySelectorAll('.tile .transport')).map(x=>x.textContent)");
        console.log('PASS '+count+' concurrent simulated source tiles',JSON.stringify(status));
        const stats=await cdp.invoke('Performance.getMetrics');
        console.log('Multi-view renderer metrics',JSON.stringify(stats.metrics.filter(m=>['JSHeapUsedSize','JSHeapTotalSize','Documents','Nodes'].includes(m.name))));
        await ipc('performanceState');await delay(1200);
        console.log('Electron process metrics',JSON.stringify(await ipc('performanceState')));
        if(process.env.FIRE_BENCHMARK_ONLY==='1'){
          await cdp.invoke('Browser.close').catch(()=>{});
          return;
        }
      }finally{
        for(const {config,feed} of extras){await ipc('remove',config.id);feed.kill();}
        await ipc('gridSize','lan',6);
        await cdp.invoke('Page.reload',{ignoreCache:true});
        await wait(()=>cdp.eval("document.querySelectorAll('.tile').length===2"),'two baseline after multi-view');
      }
    }
  }
  console.log('PASS live status based on presented frames');
  const shot=await cdp.invoke('Page.captureScreenshot',{format:'png'});
  await writeFile(join(base,'live-smoke.png'),Buffer.from(shot.data,'base64'));
  if(process.env.FIRE_NVR_ONLY!=='1'){
  await quality('sd');
  try{await wait(()=>cdp.eval(cams+"?.querySelector('video[data-active=true]')?.videoWidth===320"),'SD again',45000);}
  catch(error){
   const snapshots=await cdp.eval("(()=>{const a="+cams+";return {videos:[...a.querySelectorAll('video')].map(v=>({active:v.dataset.active,width:v.videoWidth,status:v.readyState})),quick:a.querySelector('.quick-hd')?.textContent,toasts:[...document.querySelectorAll('.toast')].map(x=>x.textContent)}})()");
   const qualityState=(await ipc('resolutionState117')).cameras[camera.id];
   console.log('SD investigation',JSON.stringify({snapshots,selected:qualityState.selected,playing:qualityState.playing,profiles:qualityState.profiles.map(p=>({id:p.id,width:p.width,variant:p.variant}))}));
   throw error;
  }
  sub.kill();
  await wait(()=>cdp.eval(cams+"?.querySelector('video[data-active=true]')?.videoWidth==="+hdWidth+" || "+cams+"?.querySelector('.device-status')?.textContent==='Offline'"),'loss of SD',34000);
  main.kill();
  await wait(()=>cdp.eval(cams+"?.querySelector('.device-status')?.textContent==='Offline'"),'loss of all sources',39000);
  sub=publish('sub','320x180');publish('main',hdSize);
  await wait(()=>cdp.eval(cams+"?.querySelector('video[data-active=true]')?.videoWidth===320 && "+cams+"?.querySelector('.device-status')?.textContent==='Online'"),'reconnect',51000);
  console.log('PASS source loss, Offline state and automatic reconnect');
  }
  await ipc('record',camera.id,true);
  await wait(async()=>(await ipc('recordStatus')).find(v=>v.id===camera.id)?.state==='Đang ghi','recorder writing',35000);
  await delay(5000);
  await ipc('record',camera.id,false);
  const rows=await wait(async()=>{
    const rows=await ipc('recordings',0,Number.MAX_SAFE_INTEGER,camera.id);
    return rows.length?rows:undefined;
  },'closed MP4 indexed',35000);
  await cdp.eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Xem lại')).click()");
  await wait(()=>cdp.eval("!!document.querySelector('.media-card .media-preview')"),'clip browser');
  await cdp.eval("document.querySelector('.media-card .media-preview').click()");
  const debugPort=proc.spawnargs.find(x=>x.startsWith('--remote-debugging-port=')).split('=')[1];
  const viewer=await wait(()=>page(debugPort,'viewer'),'independent playback window');
  try{
   await wait(()=>viewer.eval("(()=>{const video=document.querySelector('video'); if(!video)return false;video.muted=true;void video.play().catch(()=>{});return video.videoWidth>0&&video.currentTime>.25;})()"),'MP4 playback actual frame',24000);
  }finally{viewer.close();}
  console.log('PASS manual recording, segment index and player playback ('+Math.round(rows[0].duration)+' seconds)');
  if(process.env.FIRE_EXTENDED==='1'){
    const hybrid=await ipc('save',{...device,name:'Hybrid Mô Phỏng',channel:3,mainPath:'/hybrid',subPath:'/hybrid',mode:'hybrid'});
    await ipc('securitySettings',{...(await ipc('security')).settings,interval:5,pre:3,post:5,freeGb:0});
    const old=await ipc('ai',hybrid.id);
    await ipc('saveAi',hybrid.id,{...old,level:'motion',minDuration:.5,minArea:.4,sensitivity:80,cooldown:5});
    const filter="color=c=navy:s=320x180:r=10,drawbox=x=75:y=35:w=145:h=110:color=beige:t=fill:enable='between(t,10,16)'";
    const stream=publish('hybrid','320x180',filter);
    try {
      await wait(async()=>(await ipc('eventMedia',0,Number.MAX_SAFE_INTEGER,hybrid.id)).some(x=>x.type==='jpg'&&!x.eventId),'idle JPEG');
      console.log('PASS hybrid idle periodic JPEG on real decoded simulated source');
      const video=await wait(async()=> (await ipc('eventMedia',0,Number.MAX_SAFE_INTEGER,hybrid.id)).find(x=>x.type==='mp4'&&x.eventId),'hybrid indexed clip',42000);
      assert.ok(video.bytes>1000);
      await cdp.eval("Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Xem lại')).click()");
      await cdp.eval("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Sự kiện và ảnh tĩnh'))?.click()");
      await wait(()=>cdp.eval("!!document.querySelector('.event-entry')"),'event timeline');
      await cdp.eval("Array.from(document.querySelectorAll('.event-entry button')).find(b=>b.textContent==='Video')?.click()");
      await wait(()=>cdp.eval("document.querySelector('.player video')?.currentTime>0.25"),'hybrid MP4 playback');
      console.log('PASS motion triggered hybrid MP4 and played event clip');
    }finally{stream.kill();await ipc('remove',hybrid.id);}
  }
  let nvrChannels=0;
  if(process.env.FIRE_EXTENDED111==='1'){
    const one=publish('nvr-1','320x180'),two=publish('nvr-2','640x360');
    try {
      await delay(1400);
      const requested={...device,name:'Đầu ghi thử',source:'nvr',brand:'custom',mainPath:'',subPath:''};
      const job=await ipc('nvrBegin',requested,{name:requested.name,numbers:[1,2,3],useOnvif:false,mainTemplate:'/nvr-{channel}'});
      const result=await wait(async()=>{const s=await ipc('nvrStatus',job);return s.done?s:undefined;},'NVR scan completion',45000);
      assert.deepEqual(result.rows.map(r=>r.hd.ok),[true,true,false]);
      assert.notEqual(result.rows[0].hd.width,result.rows[1].hd.width);
      const committed=await ipc('nvrCommit',job,[1,2,3],false);assert.equal(committed.added,2);
      nvrChannels=2;
      await ipc('gridSize','nvr',6);
      await ipc('lastTab','live');
      await cdp.invoke('Page.reload',{ignoreCache:true});
      await wait(()=>cdp.eval("!!document.querySelector('.live-scope')"),'live layout after adding NVR');
      await cdp.eval("Array.from(document.querySelectorAll('.live-scope button')).find(b=>b.textContent.includes('đầu ghi NVR')).click()");
      await wait(()=>cdp.eval("Array.from(document.querySelectorAll('.content > div:not([hidden]) .tile video[data-active=true]')).map(v=>v.videoWidth).sort((a,b)=>a-b).join(',')==='320,640'"),'simultaneous distinct NVR frames',35000);
      const views=await ipc('state');assert.equal(views.lastView,'nvr');assert.equal(views.walls.nvr.size,6);
      assert.ok(views.walls.nvr.slots.every(x=>!x||!views.walls.lan.slots.includes(x)));
      await cdp.eval("Array.from(document.querySelectorAll('.content > div:not([hidden]) [title]')).find(b=>b.title==='Toàn màn hình lưới').click()");
      await wait(()=>cdp.eval("!!document.querySelector('.screen-grid')"),'NVR fullscreen');
      await cdp.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
      await wait(()=>cdp.eval("!document.querySelector('.screen')"),'exit NVR fullscreen');
      const lanButton="Array.from(document.querySelectorAll('.live-scope button')).find(b=>b.textContent.includes('trực tiếp LAN')).click()";
      const nvrButton="Array.from(document.querySelectorAll('.live-scope button')).find(b=>b.textContent.includes('đầu ghi NVR')).click()";
      await cdp.eval(lanButton);
      await ipc('record',camera.id,true);
      await wait(async()=>(await ipc('recordStatus')).some(r=>r.id===camera.id&&r.state==='Đang ghi'),'recording before scope switch',30000);
      await cdp.eval(nvrButton);await delay(1600);await cdp.eval(lanButton);
      assert.ok((await ipc('recordStatus')).some(r=>r.id===camera.id&&r.state==='Đang ghi'));
      await ipc('record',camera.id,false);
      console.log('PASS simulated NVR distinct 320/640 video, unavailable channel rejected, independent LAN/NVR layout, fullscreen and continued recording on scope switch');
    } finally {one.kill();two.kill();}
    if(speaker){
      const target=await ipc('save',{...device,name:'Loa RTSP mô phỏng',brand:'custom',channel:5,rtspPort:speaker.port,mainPath:'/talk',subPath:''});
      try{
        await cdp.invoke('Page.reload',{ignoreCache:true});
        await wait(()=>cdp.eval("Array.from(document.querySelectorAll('.tile')).some(t=>t.textContent.includes('Loa RTSP mô phỏng'))"),'audio fixture grid');
        const cap=await ipc('controlInspect',target.id);
        assert.equal(cap.capabilities.twoWay,true,JSON.stringify(cap.capabilities));
        assert.ok(cap.capabilities.codecs.includes('PCMA'));
        await cdp.eval("Array.from(document.querySelectorAll('.tile')).find(t=>t.textContent.includes('Loa RTSP mô phỏng')).click()");
        await wait(()=>cdp.eval("!!document.querySelector('[title=\"Mở điều khiển nâng cao\"]')"),'compact panel for backchannel');
        await cdp.eval("document.querySelector('[title=\"Mở điều khiển nâng cao\"]').click()");
        await wait(()=>cdp.eval("Array.from(document.querySelectorAll('.camera-control button')).some(b=>b.textContent.includes('Giữ để nói'))"),'talk panel');
        assert.equal(speaker.received(),0);
        const locator="Array.from(document.querySelectorAll('.camera-control button')).find(b=>b.textContent.includes('Giữ để nói'))";
        const point=await cdp.eval("(()=>{const b="+locator+";b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
        await cdp.invoke('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y});
        await cdp.invoke('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
        await wait(()=>speaker.received()>10,'PCMA packets from synthetic microphone to RTSP receiver',13000);
        await cdp.invoke('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
        await wait(()=>cdp.eval("!document.querySelector('.camera-control meter')"),'microphone released');
        await delay(250);const stopped=speaker.received();await delay(450);
        assert.equal(speaker.received(),stopped);
        console.log('PASS simulated two-way backchannel PCMA RTP reached RTSP speaker fixture; release stopped microphone and packets');
      }finally{await ipc('remove',target.id);await speaker.close();}
    }
  }
  const database=join(data,'camera-manager.sqlite');
  for(const file of (await readdir(data)).filter(n=>n.startsWith('camera-manager.sqlite'))){
    assert.equal((await readFile(join(data,file))).includes(Buffer.from(device.password)),false);
  }
  const locked=await readFile(database);
  assert.ok(locked.length>0);
  await cdp.invoke('Browser.close').catch(()=>{});
  if (proc.exitCode === null) await Promise.race([new Promise(yes=>proc.once('close',yes)),delay(5000)]);
  if (proc.exitCode === null) proc.kill();
  cdp.close();
  ({proc,cdp}=await launch());
  const restored=await ipc('state');
  assert.equal(restored.cameras.length,2+nvrChannels);
  if(process.env.FIRE_EXTENDED==='1')assert.equal(restored.wall.slots[1],camera.id);
  const persisted=await ipc('probe',{...device,id:camera.id,password:''});
  assert.equal(persisted.hd.ok,true);assert.equal(persisted.sd.ok,true);
  assert.ok((await ipc('recordings',0,Number.MAX_SAFE_INTEGER,camera.id)).length>=1);
  console.log('PASS SQLite persistence and encrypted credential reuse on restart (vault: '+(process.env.FIRE_FIXTURE_VAULT==='1'?'fixture AES':'Windows DPAPI')+')');
  await cdp.invoke('Browser.close').catch(()=>{});
  cdp.close();
  console.log('Smoke result folder: '+base);
}
smoke().catch(e=>{console.error(e);console.error(output.join('').replaceAll('FIRE-fixture-only','[fixture password]'));process.exitCode=1;})
  .finally(()=>{for(const proc of children)proc.kill();});










