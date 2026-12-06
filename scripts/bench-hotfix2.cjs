const {readFileSync,mkdirSync,writeFileSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {extractFile}=require('@electron/asar');
const {Worker}=require('node:worker_threads');
const {spawnSync}=require('node:child_process');
const {defaults}=require('../dist/main/security-store');
const {PersonTracks}=require('../dist/main/person114');
const {LocalVerificationHistory}=require('../dist/main/verification123');

const [fixture,baseline,hotfix,directory,reviewed]=process.argv.slice(2);
if(!fixture||!baseline||!hotfix||!directory)throw Error('Supply private video manifest, 1.2.1 ASAR and work directory.');
const root=resolve(directory);
const prior=join(root,'baseline-121'),previous=join(root,'baseline-hotfix');
for(const [path,asar] of [[prior,baseline],[previous,hotfix]]){
 mkdirSync(path,{recursive:true});
 for(const name of ['ai-worker.js','smart-motion120.js']){
  writeFileSync(join(path,name),extractFile(resolve(asar),join('dist','main',name)));
 }
}
const width=416,height=234,bytes=width*height*3;
const descriptors=JSON.parse(readFileSync(fixture,'utf8'));
const labels=[
 {person:[6,7,8,13],background:[0,1,2,3,4,9,10,11,12,14,18,19]},
 {person:[5],background:[0,1,2,3,6,7]},
 {person:[],background:[7,8,10,11,12,13,14,15,16,17,18,19]},
];
const set=descriptors.slice(0,3).map((descriptor,index)=>({...descriptor,...labels[index],from:0,seconds:index===1?2.688:20,fps:index===1?3:1}));
if(reviewed)set.push(...JSON.parse(readFileSync(reviewed,'utf8')));
const frames=set.map((descriptor,index)=>{
 const args=['-hide_banner','-loglevel','error','-ss',String(descriptor.from),'-t',String(descriptor.seconds),'-i',descriptor.path,'-vf','fps='+descriptor.fps+',scale='+width+':'+height,'-pix_fmt','rgb24','-threads','1','-f','rawvideo','pipe:1'];
 const r=spawnSync(resolve('runtime/ffmpeg.exe'),args,{maxBuffer:18_000_000,windowsHide:true});
 if(r.status!==0)throw Error('Clip '+index+' decoding failed');
 return Array.from({length:Math.floor(r.stdout.length/bytes)},(_,frame)=>r.stdout.subarray(frame*bytes,(frame+1)*bytes));
});
const options={...defaults,level:'person',classes:['person'],confidence:.45};
const task=(id,data,index,fps,model=resolve('runtime/yolox_nano.onnx'))=>({id,data,width,height,at:1700000000000+Math.round(index*1000/fps),detect:true,adaptive:true,config:options,
 model});
function analyze(worker,input){
 return new Promise((ok,fail)=>{
  const onMessage=result=>{cleanup();result.failure?fail(Error(result.failure)):ok(result);};
  const onError=error=>{cleanup();fail(error);};
  function cleanup(){clearTimeout(timer);worker.off('message',onMessage);worker.off('error',onError);}
  const timer=setTimeout(()=>onError(Error('Inference timeout')),20000);
  worker.once('message',onMessage);
  worker.once('error',onError);
  worker.postMessage(input);
 });
}
const count=()=>({tp:0,fp:0,tn:0,fn:0});
function update(row,present,detected){
 if(present===undefined)return;
 row[present?(detected?'tp':'fn'):(detected?'fp':'tn')]++;
}
const rate=(num,den)=>den?Math.round(num/den*10000)/100:null;
const metrics=({tp,fp,tn,fn})=>({tp,fp,tn,fn,precision:rate(tp,tp+fp),recall:rate(tp,tp+fn),f1:rate(2*tp,2*tp+fp+fn),fpr:rate(fp,fp+tn),fnr:rate(fn,tp+fn)});
async function main(){
 const runs=[['1.2.1',join(prior,'ai-worker.js')],['Hotfix',join(previous,'ai-worker.js')],['Hotfix 2',resolve('dist/main/ai-worker.js')]];
 const engines=runs.map(([version,file,modelFile])=>({version,modelFile,worker:new Worker(file,{env:{...process.env,NODE_PATH:resolve('node_modules')}}),
  model:count(),confirmed:count(),timings:[],provider:'',rows:[]}));
 const started=performance.now(),cpu=process.cpuUsage(),memory=[];
 try{
  for(const engine of engines)await analyze(engine.worker,task('warm',frames[0][0],0,1,engine.modelFile));
  for(const [clip,samples] of frames.entries()){
   for(const engine of engines){engine.tracks=new PersonTracks();engine.proofs=new LocalVerificationHistory(engine.version==='Hotfix 2');}
   for(const [index,frame] of samples.entries()){
    const label=set[clip],present=label.person.includes(index)?true:label.background.includes(index)?false:undefined;
    for(const engine of index%2?engines.slice().reverse():engines){
     const verify=engine.version!=='1.2.1';
     const result=await analyze(engine.worker,{...task('clip-'+clip,frame,index,set[clip].fps,engine.modelFile),verify,
      poseModel:verify?resolve('runtime/pose_estimation_mediapipe_2023mar.onnx'):undefined});
     const detected=result.boxes.some(box=>box.label==='person');
     const tracks=engine.tracks.update(result.at,result.boxes,options,result.shift);
     if(result.shift||result.failure)engine.proofs.clear();else engine.proofs.update(result.at,tracks,result.boxes,result.body);
     const tracked=tracks.some(track=>track.confirmed&&result.at-track.first>=Math.max(options.personSeconds,options.presence)*1000);
     const confirmed=engine.version==='Hotfix 2'?tracks.some(track=>track.confirmed&&engine.proofs.person(track.id,track.box,result.at)):
      tracked&&(!verify||tracks.some(track=>track.confirmed&&result.at-track.first>=Math.max(options.personSeconds,options.presence)*1000&&engine.proofs.person(track.id,track.box,result.at)));
     update(engine.model,present,detected);update(engine.confirmed,present,confirmed);
     engine.rows.push({clip,frame:index,label:present??null,detected,confirmed});
     engine.timings.push(result.elapsed);engine.provider=result.provider;
    }
    memory.push(process.memoryUsage.rss());
   }
  }
 }finally{await Promise.all(engines.map(engine=>engine.worker.terminate()));}
 const elapsed=performance.now()-started,cpuUsage=process.cpuUsage(cpu);
 const results=engines.map(({version,provider,model,confirmed,timings,rows})=>{
  timings.sort((a,b)=>a-b);const percentile=p=>timings[Math.min(timings.length-1,Math.floor(timings.length*p))];
  const clips=count(),delay=[];
  for(const [index,config] of set.entries()){
   const clip=rows.filter(row=>row.clip===index&&row.label!==null),first=clip.find(row=>row.label);
   const hit=clip.find(row=>row.label&&row.confirmed);
   update(clips,!!first,first?!!hit:clip.some(row=>row.confirmed));
   if(first&&hit)delay.push(Math.round((hit.frame-first.frame)*1000/config.fps));
  }
  return {version,provider,model:metrics(model),confirmed:metrics(confirmed),clipWindowProxy:metrics(clips),delayFromFirstLabeledPersonMs:delay,measuredFrames:timings.length,p50ms:percentile(.5),p95ms:percentile(.95),rows};
 });
 const measurement={results,clipWindowsSeconds:set.map(clip=>clip.seconds),peakHarnessAndWorkersMiB:Math.round(Math.max(...memory)/2**20),
  combinedCpuCorePercent:Math.round((cpuUsage.user+cpuUsage.system)/1000/elapsed*100),runnerMs:Math.round(elapsed)};
 writeFileSync(join(root,'results-hotfix2.json'),JSON.stringify(measurement,null,2));
 console.log(JSON.stringify({...measurement,results:results.map(({rows,...rest})=>rest)},null,2));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});

