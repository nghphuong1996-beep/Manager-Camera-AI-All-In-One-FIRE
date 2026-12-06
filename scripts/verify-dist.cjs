const { spawn }=require('node:child_process');
const { mkdtemp, readFile, stat }=require('node:fs/promises');
const { resolve, join }=require('node:path');
const { setTimeout: delay }=require('node:timers/promises');
const assert=require('node:assert/strict');
const WS=require('ws');

async function main() {
  const exe=resolve(process.argv[2]);
  const scratch=await mkdtemp(join(resolve('..'),'dist-verify-'));
  const args=['--remote-debugging-port=0','--user-data-dir='+scratch];
  if (process.env.FIRE_SANDBOX_SMOKE==='1') args.push('--no-sandbox','--disable-gpu');
  const child=spawn(exe,args,{windowsHide:true,stdio:['ignore','ignore','pipe']});
  let ws, stdout='';
  child.stderr.on('data',x=>stdout=(stdout+x).slice(-3000));
  child.on('error',e=>stdout+=e.message);
  try {
    let url;
    for (let i=0;i<65&&!url;i++) {
      try {
        const file=await readFile(join(scratch,'DevToolsActivePort'),'utf8');
        const pages=await (await fetch('http://127.0.0.1:'+file.split(/\r?\n/)[0]+'/json/list')).json();
        url=pages.find(page=>page.url==='app://fire/')?.webSocketDebuggerUrl;
      } catch { /* Browser starts asynchronously. */ }
      if (!url) await delay(200);
    }
    if (!url) throw Error('Missing packaged application page');
    ws=new WS(url);
    await new Promise((ok,fail)=>{ws.once('open',ok);ws.once('error',fail);});
    const evalJS=(expression,id)=>new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('DevTools evaluation timed out')),3000);
      const handler=raw=>{
        const j=JSON.parse(String(raw));
        if(j.id!==id) return;
        ws.off('message',handler);
        clearTimeout(timer);ok(j.result?.result?.value);
      };
      ws.on('message',handler);
      ws.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
    });
    const tabs=['Xem trực tiếp','Xem lại','Quản lý camera','Ghi hình','AI An ninh','Telegram & Gemini AI','MCP & VPN Camera từ xa','Cài đặt'];
    let value;
    for(let i=0;i<30;i++){
      value=await evalJS('JSON.stringify(Array.from(document.querySelectorAll("nav button"),button=>button.textContent.trim()))',i+1);
      if (value===JSON.stringify(tabs)) break;
      await delay(180);
    }
    assert.equal(value,JSON.stringify(tabs));
    const state=await evalJS('window.fire.call("state")',100);
    assert.equal(state.ok,true);
    assert.equal(state.value.version,require('../package.json').version);
    const metadata=await evalJS('window.fire.call("dataInfo")',102);
    assert.equal(metadata.value.schema,5);
    await evalJS('Array.from(document.querySelectorAll("nav button")).at(-1).click()',103);
    for(let i=0;i<20;i++){
      if(await evalJS('!!document.querySelector(".backup-panel")',110+i))break;
      await delay(150);
    }
    assert.equal(await evalJS('!!document.querySelector(".backup-panel")',129),true);
    assert.equal(await evalJS('document.title',130),'Manager Camera AI All In One FIRE');
    assert.equal(await evalJS('!!document.querySelector(".author-panel img")',131),true);
    assert.ok(state.value.walls.lan&&state.value.walls.nvr);
    await stat(join(scratch,'camera-manager.sqlite'));
    await evalJS('Array.from(document.querySelectorAll("nav button")).find(b=>b.textContent.includes("Telegram & Gemini AI")).click()',132);
    for(let i=0;i<25;i++){
      if(await evalJS('!!document.querySelector(".telegram-guide")&&document.body.innerText.includes("/id")',140+i))break;
      await delay(180);
    }
    assert.equal(await evalJS('!!document.querySelector(".telegram-guide")&&document.body.innerText.includes("@BotFather")&&document.body.innerText.includes("/id")',170),true);
    console.log('PASS packaged launch, eight tabs, local SQLite and built-in Telegram BotFather/personal ID guide');
    ws.send(JSON.stringify({id:101,method:'Browser.close'}));
    await Promise.race([new Promise(yes=>child.once('close',yes)),delay(3500)]);
  } catch(e) {
    console.error(stdout);
    throw e;
  } finally {
    ws?.close();
    if (child.exitCode===null) child.kill();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
