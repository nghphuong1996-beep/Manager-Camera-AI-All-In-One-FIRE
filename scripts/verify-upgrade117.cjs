const assert=require('node:assert/strict');
const {copyFile,mkdir,mkdtemp,readFile,unlink,writeFile}=require('node:fs/promises');
const {resolve,join,basename}=require('node:path');
const {spawn}=require('node:child_process');
const {DatabaseSync}=require('node:sqlite');
const {setTimeout:delay}=require('node:timers/promises');
const WS=require('ws');

async function until(check,label,max=10000){
 const start=Date.now();
 do{try{const value=await check();if(value)return value;}catch{}await delay(180);}
 while(Date.now()-start<max);
 throw Error('Timeout '+label);
}
async function attach(url){
 const ws=new WS(url);await new Promise((ok,fail)=>{ws.once('open',ok);ws.once('error',fail);});
 let request=0;
 function command(method,params={},ms=15000){
  return new Promise((done,fail)=>{
   const id=++request;
   const listener=raw=>{
    const j=JSON.parse(String(raw));if(j.id!==id)return;
    clearTimeout(timer);ws.off('message',listener);
    if(j.error||j.result?.exceptionDetails)fail(Error((j.error?.message||j.result.exceptionDetails.exception?.description||'CDP error').slice(0,110)));
    else done(j.result);
   };
   const timer=setTimeout(()=>{ws.off('message',listener);fail(Error('Timeout '+method));},ms);
   ws.on('message',listener);ws.send(JSON.stringify({id,method,params}));
  });
 }
 return {ws,command,eval:async(expression,timeout)=>(await command('Runtime.evaluate',{awaitPromise:true,returnByValue:true,expression},timeout)).result.value};
}
async function launch(exe,dir){
 await unlink(join(dir,'DevToolsActivePort')).catch(()=>{});
 const child=spawn(resolve(exe),['--remote-debugging-port=0','--user-data-dir='+dir,'--disable-gpu','--no-sandbox'],{stdio:'ignore',windowsHide:true});
 let dashboard;
 try{
  const num=await until(async()=> (await readFile(join(dir,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0],'CDP port',15000);
  const page=async path=>await until(async()=>{
   const num=(await readFile(join(dir,'DevToolsActivePort'),'utf8')).trim().split(/\s+/)[0];
   const all=await (await fetch('http://127.0.0.1:'+num+'/json/list')).json();
   return all.find(item=>item.url==='app://fire/'+path)?.webSocketDebuggerUrl;
  },path,15000);
  dashboard=await attach(await page(''));
  await until(()=>dashboard.eval('!!window.fire&&!!document.querySelector("nav button")'),'navigation');
  return {dashboard,page,child};
 }catch(error){dashboard?.ws.close();child.kill();throw error;}
}
async function stop(app){
 if(!app)return;
 await app.dashboard.command('Browser.close',{},3000).catch(()=>{});
 await Promise.race([new Promise(ok=>app.child.once('exit',ok)),delay(3500)]);
 app.dashboard.ws.close();if(app.child.exitCode===null)app.child.kill();
}
async function verify(){
 const baseline=process.env.FIRE_V116_DB, fixtures=process.env.FIRE_REAL114;
 const hotfix2=process.env.FIRE_HOTFIX2==='1';
 const hotfix4=process.env.FIRE_HOTFIX4==='1';
 const hotfix5=process.env.FIRE_HOTFIX5==='1';
 const hotfix6=process.env.FIRE_HOTFIX6==='1';
 const hotfix=hotfix2||process.env.FIRE_HOTFIX122==='1';
 const desktop=process.env.FIRE_DESKTOP_TEST==='1',next=['1.2.2','1.2.3'].includes(process.env.FIRE_EXPECTED_VERSION),vpn=next||process.env.FIRE_EXPECTED_VERSION==='1.2.1';
 if(!baseline||!fixtures)throw Error('Set verified snapshot and fixture list.');
 const original=await readFile(baseline),items=JSON.parse(await readFile(fixtures,'utf8'));
 const dir=await mkdtemp(join(resolve('..'),hotfix2?'hotfix2-122-':hotfix?'hotfix-122-':next?'upgrade-122-':vpn?'upgrade-121-':desktop?'upgrade-118-':'upgrade-117-'));
 const sandbox=join(dir,'profile'),root=join(dir,'Lưu Trữ Camera'),assets=join(root,'IMOU-FIRE-Events');
 await mkdir(sandbox);await mkdir(assets,{recursive:true});
 const file=join(sandbox,'camera-manager.sqlite');await copyFile(baseline,file);
 const db=new DatabaseSync(file);
 db.prepare("UPDATE preferences SET data=json_set(data,'$.root',?,'$.recordingEnabled',json('false'))").run(root);
 db.exec("UPDATE telegram_settings SET data=json_set(data,'$.enabled',json('false')); UPDATE gemini_settings SET data=json_set(data,'$.enabled',json('false')); DELETE FROM notification_queue;");
 db.prepare("INSERT OR REPLACE INTO fire_settings(key,data) VALUES('lastTab',?)").run('"live"');
 if(hotfix2){
  db.prepare("UPDATE telegram_settings SET data=json_set(data,'$.chat',?) WHERE id=1").run('917264301');
  db.prepare('INSERT OR IGNORE INTO authorized_chats VALUES(?,?)').run('917264301','Chat kiểm thử');
 }

 for(const row of db.prepare('SELECT id,type FROM event_media').all())db.prepare('UPDATE event_media SET root=?,path=? WHERE id=?').run(assets,join(assets,row.id+'.'+row.type),row.id);
 for(const item of items)await copyFile(item.path,join(assets,basename(item.path)));
 const jpeg=db.prepare("SELECT id FROM event_media WHERE type='jpg' ORDER BY time DESC LIMIT 2").all();
 for(const row of jpeg)await copyFile(join(resolve('..',process.env.FIRE_UPGRADE_MEDIA||'backup-v1.1.6','media'),row.id+'.jpg'),join(assets,row.id+'.jpg'));
 const authentic=db.prepare("SELECT id,cameraId FROM (SELECT id,cameraId,ROW_NUMBER() OVER(PARTITION BY cameraId ORDER BY time DESC) AS rank FROM event_media WHERE type='jpg' AND cameraId IN (SELECT id FROM logical_channels)) WHERE rank=1").all();
 for(const row of authentic)await copyFile(join(resolve('..',process.env.FIRE_UPGRADE_MEDIA||'backup-v1.1.6','media'),row.id+'.jpg'),join(assets,row.id+'.jpg'));
 const queries=['SELECT * FROM physical_devices ORDER BY id',"SELECT id,device_id,position,json_remove(data,'$.recordEnabled') AS data FROM logical_channels ORDER BY id",'SELECT * FROM nvr_devices ORDER BY id','SELECT * FROM favorite_scenes ORDER BY id',
  'SELECT * FROM ai_settings ORDER BY camera_id','SELECT * FROM recordings ORDER BY id','SELECT * FROM view_layouts ORDER BY scope',
  'SELECT * FROM telegram_settings ORDER BY id','SELECT * FROM gemini_settings ORDER BY id','SELECT * FROM gemini_secret ORDER BY id','SELECT * FROM gemini_camera ORDER BY camera_id','SELECT * FROM authorized_chats ORDER BY id','SELECT * FROM events ORDER BY id','SELECT * FROM event_media ORDER BY id'];
 const playbackFixture=db.prepare("SELECT cameraId,time FROM event_media WHERE id=?").get(items[0].id);
 const expected=queries.map(sql=>db.prepare(sql).all());
 let enabledMotion=0;
 if(hotfix4){
  const bot=db.prepare('SELECT data,length(secret) AS bytes FROM telegram_settings WHERE id=1').get();
  const settings=JSON.parse(bot?.data||'{}');
  assert.ok(bot.bytes>0&&settings.media&&db.prepare('SELECT 1 FROM authorized_chats WHERE id=?').get(settings.chat));
  const linked=new Set(db.prepare('SELECT secondary FROM channel_links').all().map(x=>x.secondary));
  for(const row of expected[4]){
   const ai=JSON.parse(row.data);
   if(ai.level==='off'||ai.telegram===false||!(ai.sendVideo??ai.media)||!ai.notify?.length||ai.notify.includes('motion')||linked.has(row.camera_id))continue;
   ai.notify.push('motion');row.data=JSON.stringify(ai);enabledMotion++;
  }
  assert.ok(enabledMotion>0);
 }
 db.close();
 let old,current;
 try{
  old=await launch(process.argv[3],sandbox);assert.equal((await old.dashboard.eval('window.fire.call("state")')).value.cameras.length,11);
  await stop(old);old=undefined;
  current=await launch(process.argv[2],sandbox);const page=current.dashboard;
  const state=(await page.eval('window.fire.call("state")')).value;
  assert.equal(state.version,process.env.FIRE_EXPECTED_VERSION||(desktop?'1.1.8':'1.1.7'));assert.equal(state.cameras.length,11);assert.ok(state.cameras.every(c=>c.recordEnabled===false));
  const compare=new DatabaseSync(file,{readOnly:true});
  try{assert.equal(compare.prepare('PRAGMA quick_check').get().quick_check,'ok');assert.deepEqual(queries.map(sql=>compare.prepare(sql).all()),expected);}
  finally{compare.close();}
  assert.deepEqual(await readFile(baseline),original);
  console.log('PASS packaged upgrade preserves 11 camera IDs, exact DPAPI BLOBs, Telegram, AI, layout and media index in a verified copy');
  if(hotfix4)console.log('PASS packaged upgrade enables motion only for '+enabledMotion+' already eligible cameras');

  const ipc=(method,...args)=>page.eval('window.fire.call('+JSON.stringify(method)+','+args.map(arg=>JSON.stringify(arg)).join(',')+')'.replace(',)',')'));
  const call=(method,...args)=>page.eval('window.fire.call(...'+JSON.stringify([method,...args])+')');
  assert.equal((await call('gridSize','lan',0)).ok,true);
  await page.command('Page.reload');await until(()=>page.eval('!!document.querySelector(".camera-grid")'),'live dashboard after reload');
  await page.eval('document.querySelector(".camera-grid .tile").click()');
  assert.equal(await page.eval(desktop?'!!document.querySelector(".global-ptz-dock[hidden]")':'!!document.querySelector(".global-ptz-dock > [hidden]")'),true);
  await page.eval(hotfix?'document.querySelector(".camera-command-bar [title=\\"Công cụ camera\\"]").click()':
   'Array.from(document.querySelectorAll(".live-toolbar button")).find(b=>b.textContent.includes("PTZ")).click()');
  const dock=await until(()=>page.eval('(()=>{const a=document.querySelector(".global-ptz-dock"),g=document.querySelector(".camera-grid");return a?.querySelector(".camera-control")&&g&&{right:g.getBoundingClientRect().right,left:a.getBoundingClientRect().left,controllers:document.querySelectorAll(".camera-control").length}})()'),'global PTZ dock');
  if(desktop)assert.ok(dock.left<dock.right);else assert.ok(dock.left>=dock.right);assert.equal(dock.controllers,1);
  assert.equal((await call('gridSize','lan',13)).ok,true);
  assert.equal((await call('wallPrefs115','lan','auto','contain')).ok,true);
  assert.deepEqual((await call('wallPrefs115','nvr')).value,{mode:'auto',fit:'contain'});
  await page.command('Page.reload');await until(()=>page.eval('document.querySelector(".smart-grid")?.dataset.count==="13"'),'mixed layout restored');
  const openFull=()=>page.eval('document.querySelector("[title=\\"Toàn màn hình lưới\\"]").click()');
  const gridMetrics=()=>page.eval('(()=>{const grid=document.querySelector(".smart-grid"),g=grid.getBoundingClientRect();const cells=[...grid.children].map(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el),v=el.querySelector("video");return {x:r.x,y:r.y,r:r.right,b:r.bottom,w:r.width,h:r.height,border:s.borderTopWidth,radius:s.borderRadius,padding:s.padding,fit:v?.style.objectFit||"",large:el.dataset.large==="true"};});return {x:g.x,y:g.y,w:g.width,h:g.height,gap:getComputedStyle(grid).gap,cells,dpr:devicePixelRatio,full:!!document.querySelector(".screen-grid"),count:grid.querySelectorAll(".tile").length,selected:grid.querySelectorAll(".tile.selected").length};})()');
  const noSeams=scene=>{
   assert.equal(scene.cells.length,13);assert.equal(scene.count,11);assert.equal(scene.cells.filter(c=>c.large).length,4);
   assert.equal(scene.gap,'0px');assert.ok(scene.cells.every(c=>c.border==='0px'&&c.radius==='0px'&&c.padding==='0px'));
   assert.ok(scene.cells.every(c=>c.x>=scene.x-.04&&c.y>=scene.y-.04&&c.r<=scene.x+scene.w+.04&&c.b<=scene.y+scene.h+.04));
   assert.ok(Math.abs(scene.cells.reduce((a,c)=>a+c.w*c.h,0)-scene.w*scene.h)<scene.w*.08);
   for(let i=0;i<scene.cells.length;i++){
    const a=scene.cells[i];
    for(const b of scene.cells.slice(i+1))assert.ok(Math.min(a.r,b.r)-Math.max(a.x,b.x)<.04||Math.min(a.b,b.b)-Math.max(a.y,b.y)<.04);
   }
  };
  const setViewport=async(width,height,dpi)=>{
   await page.command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpi,mobile:false});
   await delay(330);
  };
  const lastPaint=async()=>{
   await until(()=>page.eval('[...document.querySelectorAll(".smart-grid .tile video[data-active=true]")].filter(v=>v.videoWidth>0).length>=11'),'eleven archived camera frames rendered');
   await delay(200);
  };
  const shot=async(name)=>{
   const screenshot=await page.command('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
   await writeFile(join(dir,name),Buffer.from(screenshot.data,'base64'));
  };
  const navigate=label=>page.eval('[...document.querySelectorAll("nav button")].find(b=>b.textContent.includes('+JSON.stringify(label)+')).click()');
  if(desktop){
   const click=selector=>page.eval('document.querySelector('+JSON.stringify(selector)+').click()');
   await click('.theme-toggle');
   await until(()=>page.eval('document.querySelector(".fire-desktop").dataset.theme==="dark"'),'dark theme');
   await delay(250);
   await page.command('Page.reload');
   await until(()=>page.eval('document.querySelector(".fire-desktop")?.dataset.theme==="dark"&&!!document.querySelector(".smart-grid")'),'dark theme reload');
   await click('.theme-toggle');
   await click('.side-heading button');
   await until(()=>page.eval('!!document.querySelector(".rail-collapsed")&&!document.querySelector(".side-list")'),'collapse camera list');
   await click('.side-heading button');
   assert.equal(await page.eval('document.querySelectorAll(".side-camera").length'),11);
   const query='document.querySelector(".camera-search input")';
   const filter=term=>page.eval('(()=>{const el='+query+';Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(term)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()');
   await filter('192.168.1.22');
   await until(()=>page.eval('document.querySelectorAll(".side-camera").length===2'),'filter two same-IP channels');
   await filter('');
   await click('.layout-trigger');
   await until(()=>page.eval('document.querySelectorAll(".layout-preview-list button").length===13&&[...document.querySelectorAll(".layout-mini")].every(el=>el.getBoundingClientRect().width>=35)'),'visible layout previews');
   await click('[aria-label="Bố cục 6 ô"]');
   await until(()=>page.eval('document.querySelector(".smart-grid").dataset.count==="6"&&!document.querySelector(".layout-palette")'),'switch to six slots');
   await click('.layout-trigger');
   await click('[aria-label="Bố cục 13 ô"]');
   await until(()=>page.eval('document.querySelector(".smart-grid").dataset.count==="13"'),'return to thirteen slots');
   await navigate('Quản lý camera');
   await until(()=>page.eval('document.querySelectorAll(".device-card").length===11'),'device gallery of eleven');
   if(hotfix5){
    await until(()=>page.eval('document.querySelectorAll(".device-card .device-thumbnail img[src^=data]").length===11'),'authorized local thumbnail per LAN channel');
    assert.ok(await page.eval('[...document.querySelectorAll(".device-card .device-thumbnail time")].every(t=>!!t.dateTime)'));
   }
   await shot('118-thiet-bi.png');
   await click('.device-card-actions button');
   await until(()=>page.eval('!!document.querySelector(".modal-bg input")'),'device details');
   await shot('118-chi-tiet.png');
   await page.eval('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
   await until(()=>page.eval('!document.querySelector(".modal-bg")'),'close device details');
   await navigate('Cài đặt');
   await until(()=>page.eval('!!document.querySelector(".settings-index")'),'settings index');
   await shot('118-cai-dat.png');
   if(vpn){
    await navigate('VPN');
    await until(()=>page.eval('!!document.querySelector(".vpn-page")'),'VPN diagnostic page');
    assert.equal((await call('vpnStatus121')).ok,true);
    if(next){
     assert.equal((await call('imouStatus122')).value.status,'disconnected');
     assert.equal((await call('vpnStatus122')).ok,true);
     assert.equal((await call('vpnTest122','203.0.113.30',554)).ok,false);
     assert.equal(await page.eval("!!document.getElementById('imou-mcp-title')"),true);
     assert.equal(await page.eval("document.querySelectorAll('.remote-guide li').length>=35"),true);
     const feedback=await call('aiFeedback120',state.cameras[0].id);
     assert.equal(feedback.ok,true);
     assert.ok(feedback.value.every(row=>['day','night'].includes(row.period)));
     await page.command('Emulation.setDeviceMetricsOverride',{width:1404,height:881,deviceScaleFactor:1,mobile:false});
     await until(()=>page.eval('innerWidth===1404'),'MCP navigation viewport');
     assert.equal(await page.eval("document.querySelector('.app-header nav').scrollWidth <= document.querySelector('.app-header nav').clientWidth+1"),true);
     await page.command('Emulation.clearDeviceMetricsOverride');
    }
    assert.equal((await call('vpnTest121','203.0.113.30',554)).ok,false);
    assert.equal((await call('cloud120')).ok,false);
    assert.equal(await page.eval('[...document.querySelectorAll("nav button")].some(b=>b.textContent.includes("Cloud Camera"))'),false);
    const created=await call('location120','new','Nơi kiểm thử bản '+Date.now(),'');
    assert.equal(created.ok,true);
    const siteId=created.value.sites.at(-1).id;
    assert.equal((await call('location120','assign',state.cameras[0].id,siteId)).value.assigned[state.cameras[0].id],siteId);
    await shot(next?'122-mcp-vpn.png':'121-vpn.png');
    assert.equal((await call('location120','remove','',siteId)).ok,true);
    await navigate('Xem trực tiếp');
    const lenses=state.cameras.filter(c=>c.ip==='192.168.1.22');
    assert.equal(lenses.length,2);
    const buttons=lens=>'.live-view:not([hidden]) .side-camera-row[data-camera="'+lens.id+'"] .side-camera-actions button';
    const picked=lens=>'.playback-camera-list button[data-camera="'+lens.id+'"][aria-pressed="true"]';
    await until(()=>page.eval('document.querySelectorAll('+JSON.stringify(buttons(lenses[0]))+').length===3'),'persistent row actions');
    await page.eval('document.querySelectorAll('+JSON.stringify(buttons(lenses[0]))+')[0].click()');
    await until(()=>page.eval('!!document.querySelector('+JSON.stringify(picked(lenses[0]))+')&&!!document.querySelector(".playback-switch button:nth-child(2)[aria-pressed=true]")'),'first lens event shortcut');
    await navigate('Xem trực tiếp');
    await page.eval('document.querySelectorAll('+JSON.stringify(buttons(lenses[1]))+')[1].click()');
    await until(()=>page.eval('!!document.querySelector('+JSON.stringify(picked(lenses[1]))+')&&!!document.querySelector(".playback-switch button:first-child[aria-pressed=true]")&&!document.querySelector(".archive-timeline")'),'second lens video shortcut');
    assert.equal(await page.eval('document.querySelectorAll(".playback-camera-list [data-camera]").length'),11);
    await click('.playback-switch button:nth-child(2)');
    await until(()=>page.eval('!!document.querySelector('+JSON.stringify(picked(lenses[1]))+')&&!!document.querySelector(".playback-switch button:nth-child(2)[aria-pressed=true]")'),'camera stays selected between playback modes');
    await navigate('Xem trực tiếp');
    await page.eval('document.querySelectorAll('+JSON.stringify(buttons(lenses[1]))+')[2].click()');
    await until(()=>page.eval('document.querySelector("form[aria-label=\\"Sửa camera\\"] input")?.value==='+JSON.stringify(lenses[1].name)),'camera settings shortcut');
    await page.eval('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
    await until(()=>page.eval('!document.querySelector(".modal-bg")'),'camera settings closes');
    console.log('PASS VPN tab and three per-channel shortcuts, including two lenses at the same IP');
   }
   await navigate('Xem trực tiếp');
   await until(()=>page.eval('document.querySelector(".fire-desktop").dataset.view==="live"'),'return to live');
   console.log('PASS FIRE light and dark themes, persisted theme, rail, IP search, layouts, device cards and settings');
  }
  const setVideo=JSON.stringify(Object.fromEntries(authentic.map(row=>[row.cameraId,row.id])));
  await setViewport(1919,983,1);
  const loaded=await page.eval('(async()=>{const sources='+setVideo+';window.fireEvidenceFrames=[]; await Promise.all([...document.querySelectorAll(".smart-grid .tile")].map(async el=>{const id=sources[el.dataset.camera];if(!id)return;const img=new Image();img.src="app://fire/events/media/"+id;await img.decode();const c=document.createElement("canvas");c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext("2d");ctx.drawImage(img,0,0);const v=el.querySelector("video[data-active=true]");const frames=c.captureStream(2);v.srcObject=frames;void v.play().catch(()=>{});window.fireEvidenceFrames.push({c,v,frames});}));return window.fireEvidenceFrames.length;})()',15000);
  assert.equal(loaded,11);await lastPaint();
  const first=await gridMetrics();noSeams(first);
  if(desktop){
   await shot(next?'122-thanh-camera.png':vpn?'121-thanh-camera.png':'118-xem-truc-tiep.png');
   await page.eval('document.querySelector(".layout-trigger").click()');
   await until(()=>page.eval('!!document.querySelector(".layout-palette")'),'layout picker visible');
   await shot('118-chon-bo-cuc.png');
   await page.eval('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
   await until(()=>page.eval('!document.querySelector(".layout-palette")'),'close layout picker with Escape');
  }
  const focusCamera=state.cameras.find(c=>c.name.includes('Cổng R'))||state.cameras[0];
  assert.equal((await call('resolutionFrame117',focusCamera.id,'hd',2304,1296,0)).ok,true);
  assert.equal((await call('resolutionFrame117',focusCamera.id,'sd',640,352,0)).ok,true);
  assert.deepEqual((await call('resolutionBulk117',[focusCamera.id],'hd')).value.changed,[focusCamera.id]);
  const focusSelector='.smart-grid .tile[data-camera="'+focusCamera.id+'"]';
  const selectFocus=()=>page.eval('document.querySelector('+JSON.stringify(focusSelector)+').click()');
  const menuFocus=()=>page.eval('document.querySelector('+JSON.stringify(focusSelector+' .tile-quick button[title="Độ phân giải"]')+').click()');
  const assertChoices=selector=>until(()=>page.eval('(()=>{const x=document.querySelector('+JSON.stringify(selector)+');return x&&x.value==="hd"&&'+
   (hotfix5?'[...x.options].some(o=>o.textContent==="3M"&&o.title.includes("2304 × 1296"))&&[...x.options].some(o=>o.textContent==="SD")':
    '[...x.options].some(o=>o.textContent.includes("2304 × 1296")&&o.textContent.includes("2.99 MP"))&&[...x.options].some(o=>o.textContent.includes("640 × 352"))')+';})()'),'shared quality menu');
  await selectFocus();await assertChoices('.live-toolbar select[aria-label="Độ phân giải camera đã chọn"]');
  if(!hotfix)await menuFocus();
  await shot(hotfix?'hotfix122-bottom-bar.png':'117-menu-chat-luong.png');
  if(!hotfix)await menuFocus();

  await page.eval('document.querySelector(".smart-grid .tile").click()');
  assert.equal((await gridMetrics()).selected,1);
  if(!hotfix)await until(()=>page.eval('document.querySelector(".smart-grid .tile.selected .tile-quick").dataset.open==="true"'),'selected overlay');
  else assert.equal(await page.eval('!document.querySelector(".tile-quick")&&document.querySelectorAll(".camera-command-bar [title=\\"Chụp ảnh\\"]").length===1'),true);
  if(!hotfix2)assert.equal(await page.eval('(()=>{const s=getComputedStyle(document.querySelector(".smart-grid .tile.selected"),"::after");return s.boxShadow.includes("inset")&&s.pointerEvents==="none";})()'),true);
  else{
   await page.eval('document.querySelector(".smart-grid .tile.selected").dispatchEvent(new PointerEvent("pointerover",{bubbles:true,relatedTarget:null}))');
   assert.equal(await page.eval('document.querySelector(".smart-grid .tile.selected").dataset.highlight'),"true");
   await until(()=>page.eval('document.querySelector(".smart-grid .tile.selected")?.dataset.highlight==="false"'),'hover outline disappears after three seconds',4200);
   console.log('PASS orange hover outline disappears after three seconds without losing camera selection');
   const ezviz=state.cameras.find(c=>c.name.includes('Sân Huế'));
   const fixedLens=state.cameras.find(c=>c.name.includes('Sân Thảo')&&c.name.includes('Mắt 1'));
   const pickTile=id=>page.eval('document.querySelector('+JSON.stringify('.smart-grid .tile[data-camera="'+id+'"]')+').click()');
   await pickTile(ezviz.id);
   await until(()=>page.eval('!!document.querySelector(".camera-command-bar .ptz-direction")'),'EZVIZ PTZ check button');
   if(hotfix5){
    const toggle=()=>page.eval('document.querySelector(".camera-command-bar .ptz-direction").click()');
    await toggle();
    const box=()=>page.eval('(()=>{const dock=document.querySelector(".ptz-floating:not([hidden])"),g=dock?.querySelector(".ptz-grip"),b=g?.getBoundingClientRect();return b&&{x:b.x+b.width/2,y:b.y+b.height/2,left:dock.getBoundingClientRect().left};})()');
    const before=await until(box,'open floating PTZ');
    await page.command('Input.dispatchMouseEvent',{type:'mousePressed',x:before.x,y:before.y,button:'left',buttons:1,clickCount:1});
    await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:before.x-100,y:before.y-35,button:'left',buttons:1});
    await page.command('Input.dispatchMouseEvent',{type:'mouseReleased',x:before.x-100,y:before.y-35,button:'left',buttons:0,clickCount:1});
    const moved=await until(async()=>{const after=await box();return after&&after.left<before.left-50&&after;},'drag floating PTZ');
    await new Promise(resolve=>setTimeout(resolve,9000));
    assert.ok(Math.abs((await box()).left-moved.left)<2);
    await toggle();
    await until(()=>page.eval('!document.querySelector(".ptz-floating:not([hidden])")'),'same PTZ button closes');
    console.log('PASS floating PTZ drag, idle hold and click toggles; no motor was activated');
   }
   await pickTile(fixedLens.id);
   await until(()=>page.eval('!document.querySelector(".camera-command-bar .ptz-direction")'),'fixed lens has no PTZ button');
   console.log('PASS EZVIZ PTZ diagnostic button is reachable and there is no PTZ button on the fixed lens');

  }
  const sizeBefore=(await gridMetrics()).cells[1];
  await page.eval('document.querySelectorAll(".smart-grid .tile")[1].click()');
  assert.equal((await gridMetrics()).selected,1);assert.deepEqual((await gridMetrics()).cells[1],sizeBefore);
  if(!hotfix){
   await page.eval('document.querySelector(".smart-grid .tile.selected .tile-quick button[title=\\"Độ phân giải\\"]").click()');
   assert.equal(await page.eval('!!document.querySelector(".smart-grid .tile.selected [aria-label=\\"Các độ phân giải đã xác minh\\"]")'),true);
   await page.eval('document.querySelector(".smart-grid .tile.selected .tile-quick button[title=\\"Độ phân giải\\"]").click()');
   await page.eval('document.querySelector(".monitor").scrollIntoView({block:"start"})');
   await delay(160);await shot('seamless-window-archived.png');
   await until(()=>page.eval('document.querySelector(".smart-grid .tile.selected .tile-quick").dataset.open==="false"'),'control hides while selection stays',5500);
   assert.equal((await gridMetrics()).selected,1);
   await page.eval('document.querySelectorAll(".smart-grid .tile")[2].dispatchEvent(new PointerEvent("pointermove",{bubbles:true}))');
   await until(()=>page.eval('document.querySelectorAll(".smart-grid .tile")[2].querySelector(".tile-quick").dataset.open==="true"'),'hover overlay on right tile');
  }else{
   await page.eval('document.querySelectorAll(".smart-grid .tile")[2].dispatchEvent(new PointerEvent("pointermove",{bubbles:true}))');
   assert.equal(await page.eval('!document.querySelector(".tile-quick")'),true);
   await selectFocus();await shot('hotfix122-selected-toolbar.png');
  }
  await page.eval('void (window.fireTestTiles=[...document.querySelectorAll(".smart-grid .tile video")]);');
  for(const fit of ['cover','stretch','contain']){
   await page.eval('(()=>{const x=document.querySelector("select[aria-label=\\"Cách hiển thị video\\"]");x.value="'+fit+'";x.dispatchEvent(new Event("change",{bubbles:true}));})()');
   await until(async()=>{const m=await gridMetrics();return m.cells.filter(c=>!!c.fit).every(c=>c.fit===(fit==='stretch'?'fill':fit));},'video fit '+fit);
  }
  const controlDpi=async(width,height,dpi)=>{
   await setViewport(width,height,dpi);const scene=await gridMetrics();assert.equal(scene.dpr,dpi);noSeams(scene);return scene;
  };
  await controlDpi(1601,905,1.25);await controlDpi(1267,849,1.5);
  await openFull();
  await until(()=>page.eval('!!document.querySelector(".screen-grid")'),'full screen grid');
  for(const [width,height,dpi] of [[1601,905,1],[1597,899,1.25],[1201,901,1.5]]){
   const m=await controlDpi(width,height,dpi);assert.ok(m.full&&Math.abs(m.x)<.05&&Math.abs(m.y)<.05&&Math.abs(m.w-width)<.04&&Math.abs(m.h-height)<.04);
  }
  await setViewport(1601,905,1);
  await lastPaint();
  await until(()=>page.eval('document.querySelectorAll(".screen-grid .fullscreen-camera-name").length===11'),'eleven fullscreen names');
  await selectFocus();await assertChoices('.screen-controls select[aria-label="Độ phân giải camera đã chọn"]');
  await until(()=>page.eval('!document.querySelector(".screen-grid").classList.contains("show-controls")&&document.querySelectorAll(".screen-grid .fullscreen-camera-name").length===11'),'name overlays remain after controls hide',6000);
  await shot('117-fullscreen-luoi.png');
  assert.ok(await page.eval('window.fireTestTiles.every(v=>v.isConnected)'));
  await page.eval('document.querySelector(".screen-grid .empty-slot").click()');
  assert.equal(await page.eval('!!document.querySelector(".modal-bg")'),false);
  await selectFocus();
  if(!hotfix)await until(()=>page.eval('document.querySelector(".screen-grid .tile.selected .tile-quick").dataset.open==="true"'),'fullscreen quick overlay');
  else{
   assert.equal(await page.eval('!!document.querySelector(".screen-grid .camera-command-bar:not([hidden]) [title=\\"Chụp ảnh\\"]")&&!document.querySelector(".screen-grid [title=\\"PTZ\\"]")&&!document.querySelector(".tile-quick")'),true);
   await shot('hotfix122-fullscreen-toolbar.png');
   await page.eval('document.querySelector(".screen-grid").dispatchEvent(new PointerEvent("pointerout",{bubbles:true,relatedTarget:null}))');
   await until(()=>page.eval('!!document.querySelector(".screen-grid .camera-command-bar[hidden]")'),'hide toolbar when pointer leaves fullscreen');
   await selectFocus();
  }
  await page.eval('document.querySelector(".screen-grid .tile.selected").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await until(()=>page.eval('!!document.querySelector(".screen-single .single-tile")'),'double click camera');
  await selectFocus();await assertChoices('.screen-controls select[aria-label="Độ phân giải camera đã chọn"]');
  await until(()=>page.eval('document.querySelectorAll(".screen-single .fullscreen-camera-name").length===1&&!!document.querySelector(".single-tile .fullscreen-camera-name")'),'only the active fullscreen name');
  assert.equal(await page.eval('document.querySelector(".single-tile .fullscreen-camera-name").textContent'),focusCamera.name);
  assert.ok(await page.eval('window.fireTestTiles.every(v=>v.isConnected)'));
  await shot('117-fullscreen-rieng.png');
  await page.eval('document.querySelector(".screen-single .single-tile").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
  await until(()=>page.eval('!!document.querySelector(".screen-grid")'),'return fullscreen grid');
  await selectFocus();
  await page.eval('document.querySelector(".screen-controls button[title=\\"Thoát toàn màn hình\\"]").click()');
  await until(()=>page.eval('!document.querySelector(".screen")'),'exit fullscreen with X');
  assert.equal(await page.eval('!!document.querySelector(".modal-bg")'),false);
  await openFull();await until(()=>page.eval('!!document.querySelector(".screen-grid")'),'enter fullscreen again');
  await selectFocus();
  await page.eval('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');await until(()=>page.eval('!document.querySelector(".screen")'),'exit fullscreen with ESC');
  assert.equal(await page.eval('!!document.querySelector(".modal-bg")'),false);
  await assertChoices('.live-toolbar select[aria-label="Độ phân giải camera đã chọn"]');
  assert.equal((await call('state')).value.cameras.find(c=>c.id===focusCamera.id).quality,'hd');
  await shot('117-thoat-fullscreen.png');
  await page.eval('document.querySelector("[data-dialog-trigger=\\"add-camera\\"]").click()');
  await until(()=>page.eval('!!document.querySelector("form[aria-label=\\"Thêm camera\\"]")'),'explicit Add Camera');
  await page.eval('window.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}))');
  await until(()=>page.eval('!document.querySelector(".modal-bg")'),'escape closes an explicit dialog');
  console.log('PASS identical HD/SD menu in three views, HD preserved, eleven names remain, X/Escape do not open dialogs, explicit Add still opens');
  if((await call('state')).value.walls.lan.locked)await call('wall','lock',null,null,null,'lan');
  const initial=(await call('state')).value.walls.lan.slots;
  await page.eval('(()=>{const grip=document.querySelector(".smart-grid .tile .grip");window.dragEvidence=new DataTransfer();grip.dispatchEvent(new DragEvent("dragstart",{dataTransfer:window.dragEvidence,bubbles:true}));})()');
  await page.eval('(()=>{const empty=document.querySelector(".smart-grid .empty-slot");empty.dispatchEvent(new DragEvent("dragover",{dataTransfer:window.dragEvidence,bubbles:true,cancelable:true}));empty.dispatchEvent(new DragEvent("drop",{dataTransfer:window.dragEvidence,bubbles:true,cancelable:true}));})()');
  await until(async()=>JSON.stringify((await call('state')).value.walls.lan.slots)!==JSON.stringify(initial),'persist camera placement by drag and drop');
  assert.ok(await page.eval('window.fireTestTiles.every(v=>v.isConnected)'));
  await page.command('Emulation.clearDeviceMetricsOverride');
  console.log('PASS actual Windows renderer and screenshots using eleven archived JPEGs; no CSS seams at emulated 100%, 125% and 150% DPI, fit modes, selection, controls, fullscreen');
  if(desktop){
   await selectFocus();
   await until(()=>page.eval('!document.querySelector(".live-toolbar button[title=\\"Làm mới camera\\"]").disabled'),'refresh action available');
   assert.ok(await page.eval('(async()=>{const refresh=document.querySelector(".live-toolbar button[title=\\"Làm mới camera\\"]");const unrelated=[...document.querySelectorAll(".smart-grid .tile:not(.selected) video[data-active=true]")].find(v=>v.srcObject);if(!unrelated)return false;const before=unrelated.srcObject;refresh.click();await new Promise(done=>setTimeout(done,250));return unrelated.isConnected&&unrelated.srcObject===before;})()'));
   console.log('PASS manual live refresh leaves an adjacent player mounted with the same source');
  }
  const ids=state.cameras.slice(0,2).map(c=>c.id);
  assert.equal((await call('recordBulk115',ids,'event',true,true)).ok,true);
  assert.equal((await call('state')).value.cameras.filter(c=>c.recordEnabled===true).length,2);
  assert.equal((await call('recordBulk115',ids,'event',false,false)).ok,true);
  assert.ok((await call('state')).value.cameras.every(c=>c.recordEnabled===false));
  await page.eval('Array.from(document.querySelectorAll("nav button")).find(x=>x.textContent.includes("Ghi hình")).click()');
  assert.ok(await until(()=>page.eval('document.body.innerText.includes("Bật ghi cho mục đã chọn")&&!document.body.innerText.includes("Bật toàn hệ thống")'),'bulk recording UI'));
  await page.eval('Array.from(document.querySelectorAll("nav button")).find(x=>x.textContent.includes("AI An ninh")).click()');
  assert.ok(await until(()=>page.eval('!!document.querySelector(".ai-compact115 .ai-live-view video")&&document.body.innerText.includes("Media tạm")'),'compact AI preview'));
  if(hotfix4){
   await until(()=>page.eval('[...document.querySelectorAll("label")].some(el=>el.textContent.includes("Báo chuyển động đã xác minh")&&!!el.querySelector("input")&&!el.closest("details"))'),'visible motion alert control');
  }
  await page.eval('Array.from(document.querySelectorAll("nav button")).find(x=>x.textContent.includes("Telegram & Gemini AI")).click()');
  if(hotfix6){
   await until(()=>page.eval('!!document.querySelector(".telegram-save-row button.primary")&&!!document.querySelector("input[aria-label=\\"Bot Token\\"]")'),'visible Telegram manual save controls');
   const controls=await page.eval('(()=>{const s=document.querySelector(".telegram-save-row button.primary"),r=s.getBoundingClientRect(),i=document.querySelector("input[aria-label=\\"Bot Token\\"]");return {text:s.textContent.trim(),visible:r.width>0&&r.height>0,placeholder:i.placeholder,tokenLength:i.value.length,actions:[...document.querySelectorAll(".telegram-save-row button")].map(b=>b.textContent.trim())}})()');
   assert.equal(controls.text,'Lưu cấu hình Telegram');assert.ok(controls.visible);assert.equal(controls.tokenLength,0);assert.match(controls.placeholder,/để trống để giữ Token/i);
   assert.ok(controls.actions.includes('Dùng lại Token đã lưu'));
   const telegram=(await call('telegramState')).value;assert.equal(telegram.hasToken,true);assert.ok(telegram.authorized.some(chat=>chat.id===telegram.chat));
   await page.eval('document.querySelector(".telegram-save-row button:not(.primary)").click()');
   assert.equal(await page.eval('document.querySelector("input[aria-label=\\"Bot Token\\"]").value.length'),0);
   assert.equal((await call('telegramState')).value.hasToken,true);
   console.log('PASS packaged Telegram save/reuse controls, hidden-secret semantics and restored authorized primary Chat ID');
  }
  assert.ok(await until(()=>page.eval('(()=>{const key=document.querySelector("input[aria-label=\\"Gemini API Key\\"]");return key&&key.getBoundingClientRect().width>=300&&!key.closest("details")&&document.body.innerText.includes("Lấy Gemini API Key");})()'),'visible global Gemini API key'));
  await page.eval('Array.from(document.querySelectorAll(".gemini115 button")).find(b=>b.textContent.includes("Hướng dẫn sử dụng Gemini AI")).click()');
  const info=await until(()=>page.eval('(()=>{const d=document.querySelector("dialog.gemini-guide[open]");return d&&[d.querySelectorAll("li").length,d.querySelectorAll(".gemini-guide-body .actions button").length];})()'),'in-app Vietnamese guide');
  assert.deepEqual(info,[14,5]);
  await page.eval('document.querySelector("dialog.gemini-guide").close()');
  assert.equal((await call('geminiHelp116','arbitrary')).ok,false);
  assert.equal((await call('geminiState115')).value.settings.enabled,false);
  await page.eval('window.confirm=()=>true; Array.from(document.querySelectorAll(".gemini-scope label")).find(b=>b.textContent.includes("Áp dụng cho toàn bộ camera")).querySelector("input").click()');
  await page.eval('Array.from(document.querySelectorAll(".gemini115 button")).find(b=>b.textContent.includes("Lưu và áp dụng toàn bộ camera")).click()');
  assert.ok(await until(()=>page.eval('document.body.innerText.includes("11/11 camera đã cấp quyền")'),'apply all 11 once'));
  assert.equal((await call('geminiState115')).value.allowed.length,11);
  assert.equal((await call('geminiAllow115',[ids[0]],false,false)).value.allowed.length,10);
  await call('geminiDelete115');
  const gemini=(await call('geminiState115',ids[0])).value;
  assert.equal(gemini.hasKey,false);assert.equal(gemini.settings.enabled,false);
  const testKey='AQ.fixture-Dpapi.0123456789000000001';
  const saved=await call('geminiSave115',{enabled:false},testKey);
  assert.ok(!JSON.stringify(saved).includes(testKey));
  const testVault=new DatabaseSync(file,{readOnly:true});
  try{
   const encrypted=testVault.prepare('SELECT secret FROM gemini_secret').get()?.secret;
   if(saved.ok){
    assert.ok(encrypted?.byteLength>testKey.length);
    assert.ok(!Buffer.from(encrypted).includes(Buffer.from(testKey)));
   }else{
    assert.equal(process.env.FIRE_DPAPI_SANDBOX_UNAVAILABLE,'1','New key must encrypt when the account can use DPAPI');
    assert.equal(encrypted,undefined);
    console.log('BLOCKED DPAPI encryption in restricted Windows account; application saved no key and no plaintext');
   }
  }finally{testVault.close();}
  if(saved.ok){
   await page.command('Page.reload');await until(()=>page.eval('!!document.querySelector("nav button")'),'restart renderer');
   assert.equal((await call('geminiState115')).value.hasKey,true);
   assert.equal((await call('geminiDelete115')).value.hasKey,false);
   console.log('PASS actual Windows DPAPI key encryption and persistence through renderer reload');
  }
  const invalid=await call('geminiVerify115','AQ.fixture-invalid.00000000000000000001'); assert.equal(invalid.ok,false); assert.match(invalid.error,/API Key Gemini không hợp lệ|chưa xác thực|chưa có quyền|từ chối yêu cầu/);
  assert.ok(!JSON.stringify((await call('geminiState115')).value.diagnostic).includes('fixture-invalid'));
  await until(()=>page.eval('document.querySelector(".gemini115 .error-text")?.textContent.includes("API Key")||document.querySelector(".gemini115 .error-text")?.textContent.includes("Gemini")'),'sanitized real API response');
  await shot('117-gemini-kiem-tra-khoa.png');
  console.log('PASS visible Gemini key input, 14-step guide, confirmed 11/11, per-camera revoke, and packaged SDK rejects invalid key');
  if(hotfix2){
   await until(()=>page.eval('Array.from(document.querySelectorAll("#telegram-bot select")).some(s=>s.value==="917264301")'),'saved Telegram recipient selected');
   assert.equal(await page.eval('!Array.from(document.querySelectorAll("#telegram-bot h2")).some(h=>h.textContent==="Chẩn đoán gửi Telegram")'),true);
   assert.equal(await page.eval('document.querySelector("#telegram-bot details.settings-disclosure").open'),false);
   console.log('PASS Telegram restores the saved authorized Chat ID after launch and diagnostics stay collapsed');
  }

  console.log('PASS packaged 13 tiles, four large, eleven cameras, two spares, 16:9 and 4:3 viewport/feeds, preserved players, bulk recording and compact AI');
  await page.eval('Array.from(document.querySelectorAll("nav button")).find(x=>x.textContent.includes("Xem lại")).click()');
  if(vpn){
   await page.eval('document.querySelector(".playback-camera-list button:first-child").click()');
   await page.eval('document.querySelector(".playback-switch button:first-child").click()');
  }
  if(desktop){
   const fixtureDate=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(playbackFixture.time);
   await until(()=>page.eval('!!document.querySelector(".calendar-date input")'),'archive date field');
   await page.eval('(()=>{const el=document.querySelector(".calendar-date input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,'+JSON.stringify(fixtureDate)+');el.dispatchEvent(new Event("input",{bubbles:true}));})()');
  }
  assert.ok(await until(()=>page.eval('!!document.querySelector(".media-gallery")'),'video gallery',18000));
  if(desktop){
   await until(()=>page.eval('document.querySelectorAll(".calendar-week button").length===7&&!!document.querySelector(".archive-hour-heading time")'),'week strip and grouped clips');
   const prev=await page.eval('document.querySelector(".calendar-date input").value');
   await page.eval('document.querySelector("[aria-label=\\"Tuần trước\\"]").click()');
   await until(()=>page.eval('document.querySelector(".calendar-date input").value') .then(value=>value!==prev),'previous week filter');
   await page.eval('document.querySelector("[aria-label=\\"Tuần sau\\"]").click()');
   await until(()=>page.eval('document.querySelector(".calendar-date input").value').then(value=>value===prev),'return to selected week');
   const tz='Asia/Ho_Chi_Minh';
   const date=new Intl.DateTimeFormat('sv-SE',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(playbackFixture.time);
   const time=new Intl.DateTimeFormat('sv-SE',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(playbackFixture.time);
   const input=(selector,value,type)=>page.eval('(()=>{const el=document.querySelector('+JSON.stringify(selector)+');Object.getOwnPropertyDescriptor('+type+'.prototype,"value").set.call(el,'+JSON.stringify(value)+');el.dispatchEvent(new Event("'+(type==='HTMLSelectElement'?'change':'input')+'",{bubbles:true}));})()');
   await input('.calendar-date input',date,'HTMLInputElement');
   await input('.archive-filters input[type="time"]',time,'HTMLInputElement');
   await input('.archive-filters label:nth-of-type(2) input',time,'HTMLInputElement');
   if(vpn){
    const selector='.playback-camera-list button[data-camera="'+playbackFixture.cameraId+'"]';
    await page.eval('document.querySelector('+JSON.stringify(selector)+').click()');
   }else await input('.archive-filters label:nth-of-type(4) select',playbackFixture.cameraId,'HTMLSelectElement');
   const clock=new Intl.DateTimeFormat('vi-VN',{timeZone:tz,hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(playbackFixture.time);
   await until(()=>page.eval('(()=>{const card=[...document.querySelectorAll(".media-card")].find(el=>el.querySelector(".media-frame-time")?.textContent==='+JSON.stringify(clock)+');if(!card)return false;card.scrollIntoView({block:"nearest"});return card.querySelector("img")?.naturalWidth>0;})()'),'known archived thumbnail',30000);
   if(vpn){
    assert.ok(await page.eval('[...document.querySelectorAll(".media-card[data-camera]")].every(card=>card.dataset.camera==='+JSON.stringify(playbackFixture.cameraId)+')'));
    assert.equal(await page.eval('!!document.querySelector(".archive-timeline")'),false);
   }
   if(hotfix4)assert.ok(await page.eval('!!document.querySelector(".media-meta small[title^=Telegram]")'));
   await shot(next?'122-xem-lai.png':vpn?'121-xem-lai.png':'118-xem-lai.png');
   console.log('PASS playback calendar, week navigation, hourly groups and stored thumbnails');
  }
  for(const sample of [items[0],items[1],items.at(-1)]){
   const start=Date.now(),thumb=await call('archiveThumb',sample.id);
   assert.equal(thumb.ok,true);
   const basic=await call('archiveViewer',sample.id);
   assert.equal(basic.ok,true);
   const child=await attach(await current.page('viewer'));
   try{
    await until(()=>child.eval('!!window.fire'), 'viewer preload');
    assert.equal((await child.eval('window.fire.call("state")')).ok,false);
    await until(()=>child.eval('!!document.querySelector("video")'),'viewer video',125000);
    const frame=await child.eval('(async()=>{const v=document.querySelector("video");void v.play().catch(()=>{});return await new Promise(done=>{const timer=setTimeout(()=>done(null),105000);v.requestVideoFrameCallback(()=>{clearTimeout(timer);done({w:v.videoWidth,url:v.currentSrc});});});})()',112000);
    const first=Date.now()-start;
    assert.ok(frame?.w>0);if(sample.codec==='hevc')assert.ok(/archive-(cache|progress)/.test(frame.url));
    console.log('PASS real independent viewer first frame',sample.codec,'through',frame.url.includes('archive-progress')?'progressive':'ready file',first,'ms');
    if(sample.codec==='hevc')await until(()=>child.eval('(()=>{const v=document.querySelector("video");return v?.currentSrc.includes("archive-cache")&&Number.isFinite(v.duration)&&v.readyState>=2;})()'),'seekable cache',125000);
    const time=await child.eval('(async()=>{const v=document.querySelector("video");const target=Math.min(8,v.duration/2);v.currentTime=target;return await new Promise(done=>{const timer=setTimeout(()=>done(null),4500);v.addEventListener("seeked",()=>{clearTimeout(timer);done({t:v.currentTime,d:v.duration});},{once:true});});})()',8000);
    assert.ok(time?.t>0);
    console.log('PASS real independent viewer final seek',sample.codec,Math.round(time.d),'seconds, open through seek',Date.now()-start,'ms');
    await child.eval('window.fire.call("viewerClose")').catch(()=>{});
   }finally{child.ws.close();}
  }
  const pick=await call('archiveViewer',jpeg[0].id,jpeg.map(item=>item.id));
  assert.equal(pick.ok,true);
  const child=await attach(await current.page('viewer'));
  try{
   await until(()=>child.eval('document.querySelector(".photo-stage img")?.naturalWidth>0'),'actual image decode');
   const next=await child.eval('window.fire.call("viewerNavigate",1)');assert.equal(next.value.id,jpeg[1].id);
   console.log('PASS authentic indexed JPEG in independent photo viewer and next image');
   await child.eval('window.fire.call("viewerClose")').catch(()=>{});
  }finally{child.ws.close();}
  assert.equal((await page.eval('window.fire.call("state")')).value.cameras.length,11);
 }finally{await stop(current);await stop(old);}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});

