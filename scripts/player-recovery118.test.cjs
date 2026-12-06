const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const ts=require('typescript');

const source=ts.transpileModule(readFileSync('src/ui/player.ts','utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;

function harness(){
 let time=0,serial=0,cursor=0;
 const timers=new Map(),states=[],requests=[],statuses=[],activeSockets=[];
 const tick=async elapsed=>{
  const end=time+elapsed;
  for(;;){
   const next=[...timers.values()].filter(item=>item.due<=end).sort((a,b)=>a.due-b.due)[0];
   if(!next)break;
   time=next.due;
   if(next.period)next.due+=next.period;else timers.delete(next.id);
   next.fn();
   await flush();
  }
  time=end;
 };
 const flush=async()=>{await Promise.resolve();await Promise.resolve();};
 const schedule=(fn,ms,period=0)=>{const id=++serial;timers.set(id,{fn,period,due:time+ms,id});return id;};
 const react={
  useState(start){
   const index=cursor++;
   if(!states[index])states[index]={value:start};
   return [states[index].value,value=>{states[index].value=typeof value==='function'?value(states[index].value):value;}];
  },
  useRef(start){const index=cursor++;return states[index]??(states[index]={current:start});},
  useEffect(run,deps){
   const index=cursor++,prior=states[index];
   if(!prior||!deps.every((value,i)=>Object.is(value,prior.deps[i]))){
    prior?.close?.();states[index]={deps,close:run()};
   }
  },
 };
 class Socket{
  constructor(){activeSockets.push(this);}
  close(){this.closed=true;}
 }
 function video(){
  let frame;
  return {current:{
   requestVideoFrameCallback(callback){frame=callback;return ++serial;},
   cancelVideoFrameCallback(){frame=undefined;},
   addEventListener(){},removeEventListener(){},removeAttribute(){},load(){},
   nextFrame(){const callback=frame;frame=undefined;callback?.();}
  }};
 }
 const first=video(),second=video(),visible={current:true};
 const document={hidden:false},module={exports:{}};
 let auth=false,failAll=false;
 runInNewContext(source,{
  exports:module.exports,
  require(name){
   if(name==='react')return react;
   if(name==='./types')return {call:async(method,id,quality)=>{
    assert.equal(method,'stream');requests.push({id,quality,time});
    if(auth)throw Error('Sai mật khẩu');
    if(failAll)throw Error('Mất kết nối');
    return 'ws://127.0.0.1/test';
   }};
   throw Error(name);
  },
  document, WebSocket:Socket, Date:{now:()=>time},performance:{now:()=>time},
  requestAnimationFrame:func=>func(),window:{setTimeout:schedule,setInterval:(fn,ms)=>schedule(fn,ms,ms)},
  clearTimeout:id=>timers.delete(id),clearInterval:id=>timers.delete(id),
 });
 const status=value=>statuses.push(value),transport=()=>{};
 const render=(quality='sd')=>{
  cursor=0;
  return module.exports.usePlayer(first,second,'camera-2',quality,'unchanged',true,'ultra',visible,status,transport);
 };
 return {render,first,second,visible,document,requests,statuses,activeSockets,flush,tick,
  rejectAuth:()=>{auth=true;},failAll:()=>{failAll=true;}};
}

test('promoted HD WebRTC session retries the same camera on frame stall and recovers',async()=>{
 const s=harness();
 s.render();await s.flush();
 s.first.current.nextFrame();
 s.render('hd');await s.flush();
 s.second.current.nextFrame();
 assert.equal(s.render('hd').quality,'hd');
 await s.tick(9000);
 assert.equal(s.statuses.at(-1),'offline');
 assert.equal(s.render('hd').recovering,true);
 await s.tick(1500);
 assert.equal(s.requests.at(-1).quality,'hd');
 s.second.current.nextFrame();
 assert.equal(s.statuses.at(-1),'online');
 assert.equal(s.render('hd').recovering,false);
});

test('frames in a dark scene and hidden views do not cause a refresh',async()=>{
 const s=harness();
 s.render();await s.flush();s.first.current.nextFrame();
 for(let i=0;i<5;i++){await s.tick(6000);s.first.current.nextFrame();}
 s.visible.current=false;
 await s.tick(30000);
 assert.equal(s.requests.length,1);
 assert.equal(s.statuses.at(-1),'online');
});

test('manual refresh is scoped, cancels backoff and coalesces repeat clicks',async()=>{
 const s=harness();
 s.render();await s.flush();s.first.current.nextFrame();
 s.activeSockets[0].onclose();
 assert.equal(s.statuses.at(-1),'offline');
 s.render().refresh();s.render().refresh();await s.flush();
 assert.equal(s.requests.length,2);
 assert.ok(s.requests.every(request=>request.id==='camera-2'));
 s.first.current.nextFrame();
 await s.tick(1800);
 assert.equal(s.requests.length,2);
 assert.equal(s.statuses.at(-1),'online');
});

test('authentication errors stay stopped and repeated network failures allow a manual retry',async()=>{
 const auth=harness();
 auth.rejectAuth();
 auth.render();await auth.flush();
 assert.equal(auth.statuses.at(-1),'auth');
 auth.render().refresh();auth.render('hd');await auth.tick(300000);
 assert.equal(auth.requests.length,1);
 const offline=harness();
 offline.failAll();
 offline.render();await offline.flush();
 await offline.tick(120000);
 const attempts=offline.requests.length;
 assert.equal(offline.render().retryExhausted,true);
 await offline.tick(120000);
 assert.ok(offline.requests.length>attempts);
 const slow=offline.requests.length;
 await offline.tick(1000);
 assert.equal(offline.requests.length,slow);
 offline.render().refresh();await offline.flush();
 assert.ok(offline.requests.length>slow);
});
