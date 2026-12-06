import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdir,open,readdir,realpath,rename,unlink,utimes} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Media,run} from './media';
import {probeVideo} from './recording113';

type Kind='jpg'|'mp4';
type Growing={partial:string;done:boolean;failed:boolean};
export type Cached={path:string;size:number};
export class ArchiveCache {
 private tasks=new Map<string,Promise<Cached>>();
 private openJobs=0;
 private growing=new Map<string,Growing>();
 private readonly abort=new AbortController();
 private thumbnails=0;
 private waiters:(()=>void)[]=[];
 private stopped=false;
 constructor(private root:string,private media:Media){}
 async key(path:string,kind:Kind){
  const info=await lstat(path);
  return createHash('sha256').update([kind,'v114',path,info.size,info.mtimeMs].join('\0')).digest('hex').slice(0,40)+'.'+kind;
 }
 async file(name:string):Promise<Cached|undefined>{
  if(!/^[a-f0-9]{40}\.(jpg|mp4)$/.test(name))return;
  const path=join(this.root,name);
  try{
   const file=await lstat(path);
   if(file.isFile()&&!file.isSymbolicLink()&&file.size>0&&(await realpath(path)).toLowerCase()===path.toLowerCase())return {path,size:file.size};
  }catch{}
 }
 async preview(path:string){
  const key=await this.key(path,'mp4');
  if(await this.file(key))return {key,pending:false};
  if(!this.tasks.has(key)){
   if(this.stopped||this.openJobs>=1)throw Error('Một video khác đang được chuẩn bị. Hãy thử lại khi hoàn tất.');
   const entry={partial:join(this.root,'.'+randomUUID()+'.mp4'),done:false,failed:false};
   this.growing.set(key,entry);this.openJobs++;
   const task=this.generate(key,path,'mp4',entry).then(result=>{
    entry.done=true;return result;
   },error=>{entry.done=true;entry.failed=true;throw error;})
    .finally(()=>{this.openJobs--;this.tasks.delete(key);setTimeout(()=>this.growing.delete(key),180000).unref();});
   this.tasks.set(key,task);void task.catch(()=>{});
  }
  if(!this.growing.has(key)){await this.tasks.get(key);return {key,pending:false};}
  return {key,pending:true};
 }
 async status(key:string){
  if(await this.file(key))return 'ready';
  const job=this.growing.get(key);
  return !job||job.failed?'failed':'pending';
 }
 stream(key:string,signal:AbortSignal){
  const state=this.growing.get(key);
  if(!state||state.failed||this.stopped)return undefined;
  const fsRoot=this.root, owner=this;
  return (async function*(){
   let handle;let at=0;
   try{
    while(!signal.aborted&&!owner.stopped&&!state.failed&&!handle){
     const path=state.done?join(fsRoot,key):state.partial;
     try{
      if((await realpath(path)).toLowerCase()===path.toLowerCase())handle=await open(path,'r');
     }catch{}
     if(!handle){if(state.done)break;await delay(90);}
    }
    if(!handle)return;
    while(!signal.aborted&&!owner.stopped&&!state.failed){
     const bytes=Buffer.allocUnsafe(64*1024),{bytesRead}=await handle.read(bytes,0,bytes.length,at);
     if(bytesRead){at+=bytesRead;yield bytes.subarray(0,bytesRead);continue;}
     if(state.done)break;
     await delay(80);
    }
   }finally{await handle?.close().catch(()=>{});}
  })();
 }
 async prepare(path:string,kind:Kind){
  if(this.stopped)throw Error('Cửa sổ đang đóng.');
  const key=await this.key(path,kind);
  const existing=await this.file(key);
  if(existing){const now=new Date();void utimes(existing.path,now,now).catch(()=>{});return key;}
  let task=this.tasks.get(key);
  if(!task){
   if(kind==='mp4'&&this.openJobs>=1)throw Error('Một video đang được chuyển sang định dạng tương thích. Hãy thử lại khi hoàn tất.');
   if(kind==='jpg'&&this.waiters.length>=24)throw Error('Thư viện đang tải ảnh. Hãy thử lại khi cuộn.');
   if(kind==='mp4')this.openJobs++;
   task=this.generate(key,path,kind).finally(()=>{if(kind==='mp4')this.openJobs--;this.tasks.delete(key);});
   this.tasks.set(key,task);
  }
  await task;return key;
 }
 private async generate(key:string,path:string,kind:Kind,growing?:Growing):Promise<Cached>{
  if(kind==='jpg'){
   if(this.thumbnails>=2)await new Promise<void>(done=>this.waiters.push(done));
   this.thumbnails++;
  }
  const temp=growing?.partial||join(this.root,'.'+randomUUID()+'.'+kind);
  const target=join(this.root,key);
  try{
   if(this.stopped)throw Error('Cửa sổ đang đóng.');
   await mkdir(this.root,{recursive:true});
   if((await realpath(this.root)).toLowerCase()!==this.root.toLowerCase())throw Error('Bộ đệm media đã bị chuyển hướng.');
   const args=kind==='jpg'?['-map','0:v:0','-frames:v','1','-vf','scale=320:-2','-c:v','mjpeg','-q:v','5','-threads','1']:
    ['-map','0:v:0','-map','0:a:0?','-vf','scale=w=min(iw\\,1920):h=-2','-c:v','libopenh264','-b:v','2M','-threads','2','-c:a','aac',...(growing?['-g','25','-frag_duration','700000']:[]),
     '-movflags',growing?'+empty_moov+frag_keyframe+default_base_moof':'+faststart'];
   const job=await run(this.media.ffmpeg,['-nostdin','-v','error','-i',path,...args,'-n',temp],kind==='jpg'?8000:120000,this.abort.signal);
   if(!job.ok)throw Error(kind==='jpg'?'Video chưa tạo được hình thu nhỏ.':'Chuyển mã quá thời gian hoặc video lỗi. Hãy kiểm tra tệp trong thư viện.');
   if(kind==='mp4')await probeVideo(this.media,temp);
   const info=await lstat(temp);
   if(!info.size)throw Error('Kết quả giải mã trống.');
   if(await this.key(path,kind)!==key)throw Error('Tệp đang được ghi hoặc thay đổi. Hãy làm mới thư viện.');
   await rename(temp,target);
   await this.prune(kind,key).catch(()=>{});
   return {path:target,size:info.size};
  }finally{
   await unlink(temp).catch(()=>{});
   if(kind==='jpg'){this.thumbnails--;this.waiters.shift()?.();}
  }
 }
 private async prune(kind:Kind,keep:string){
  const valid=(await readdir(this.root)).filter(name=>new RegExp('^[a-f0-9]{40}\\.'+kind+'$').test(name));
  const files=(await Promise.all(valid.map(async name=>({name,file:await this.file(name),time:(await lstat(join(this.root,name)).catch(()=>undefined))?.mtimeMs||0}))))
   .filter(item=>item.file).sort((a,b)=>b.time-a.time);
  let bytes=0;
  const limit=kind==='jpg'?32*1024**2:1200*1024**2;
  for(let i=0;i<files.length;i++){
   const item=files[i];bytes+=item.file!.size;
   if(item.name!==keep&&(bytes>limit||i>=(kind==='jpg'?480:12))&&!this.tasks.has(item.name))await unlink(item.file!.path).catch(()=>{});
  }
 }
 async close(){this.stopped=true;this.abort.abort();for(const go of this.waiters.splice(0))go();await Promise.allSettled([...this.tasks.values()]);}
}
