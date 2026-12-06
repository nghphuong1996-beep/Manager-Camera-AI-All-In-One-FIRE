import { spawn,ChildProcess } from 'node:child_process';
import { createWriteStream,WriteStream } from 'node:fs';
import { unlink } from 'node:fs/promises';
export type Fragment={time:number;data:Buffer};
export class FragmentRing {
 private bytes=0;
 private list:Fragment[]=[];
 constructor(private maxBytes=20*1024*1024,private keepMs=32000) {}
 push(fragment:Fragment) {
  this.list.push(fragment);this.bytes+=fragment.data.length;
  while(this.bytes>this.maxBytes || this.list[0]?.time<fragment.time-this.keepMs) this.bytes-=this.list.shift()!.data.length;
 }
 since(time:number) {
  const first=this.list.findIndex(f=>f.time>=time);
  return first<0?this.list.slice(-1):this.list.slice(Math.max(0,first-1));
 }
 setBudget(max:number){if(max===this.maxBytes)return;this.maxBytes=max;while(this.bytes>max)this.bytes-=this.list.shift()!.data.length;}
 size(){return this.bytes;}
 clear(){this.bytes=0;this.list=[];}
}
export class Fmp4Parser {
 private buffer=Buffer.alloc(0);
 private header:Buffer[]=[];
 private moof?:Buffer;
 constructor(private init:(bytes:Buffer)=>void,private frame:(bytes:Buffer)=>void) {}
 feed(chunk:Buffer) {
  this.buffer=Buffer.concat([this.buffer,chunk]);
  while(this.buffer.length>=8) {
   const size=this.buffer.readUInt32BE(0),type=this.buffer.toString('ascii',4,8);
   if(size<8 || size>24*1024*1024) throw Error('Kích thước hộp MP4 không hợp lệ');
   if(this.buffer.length<size) return;
   const box=Buffer.from(this.buffer.subarray(0,size));
   this.buffer=this.buffer.subarray(size);
   if(type==='ftyp'||type==='moov') {this.header.push(box);if(type==='moov')this.init(Buffer.concat(this.header));}
   if(type==='moof')this.moof=box;
   if(type==='mdat'&&this.moof) {this.frame(Buffer.concat([this.moof,box]));this.moof=undefined;}
  }
 }
}
type Writer={stream:WriteStream;file:string;end:number;complete:(path:string,started:number)=>Promise<void>;first:number;last:number;born:number;error:boolean;failed:()=>void;fixed:boolean;total:number};
export class VideoBuffer {
 private child?:ChildProcess;
 private header?:Buffer;
 private writer?:Writer;
 private ring=new FragmentRing();
 private running=false;
 private finishing=new Set<Promise<void>>();
 private lastStart=0;
 get active(){return this.running;}
 get available(){return !!this.header&&this.ring.size()>0;}
 get writing(){return !!this.writer;}
 extend(post:number){
  if(!this.writer)return false;
  if(this.writer.fixed)return true;
  this.writer.end=Math.min(Date.now()+post*1000,this.writer.born+180000);return true;
 }
 setBudget(bytes:number){this.ring.setBudget(Math.min(24*1024**2,bytes));}
 bytes(){return this.ring.size();}
 arm(ffmpeg:string,url:string) {
  if (this.running||Date.now()-this.lastStart<10000)return;
  this.running=true;this.lastStart=Date.now();
  const child=this.child=spawn(ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-rtsp_transport','tcp','-timeout','7000000','-i',url,
   '-map','0:v:0','-map','0:a:0?','-c:v','copy','-c:a','aac','-movflags','+empty_moov+frag_keyframe+default_base_moof','-f','mp4','pipe:1'],
   {windowsHide:true,stdio:['ignore','pipe','ignore']});
  const parser=new Fmp4Parser(header=>{this.header=header;},data=>{
   const time=Date.now();
   this.ring.push({time,data});
   const writer=this.writer;
   if(writer&&!writer.error) {
    if((writer.total+=data.length)>192_000_000||writer.fixed&&writer.total>34_000_000||writer.stream.writableLength>24*1024*1024){writer.error=true;this.finish();return;}
    writer.first||=time;writer.stream.write(data);writer.last=time;
    if(time>=writer.end)this.finish();
   }
  });
  child.stdout?.on('data',chunk=>{try {parser.feed(chunk);}catch{child.kill();}});
  child.on('error',()=>{});
  child.once('close',()=>{this.finish();this.header=undefined;this.ring.clear();this.running=false;});
 }
 trigger(file:string,pre:number,post:number,complete:(path:string,started:number)=>Promise<void>,anchor=Date.now(),failed=()=>{},fixed=false) {
  const now=Date.now();
  if(this.extend(post))return true;
  if(!this.header||!this.available)return false;
  const stream=createWriteStream(file,{flags:'wx'});
  const writer:Writer=this.writer={stream,file,end:now+post*1000,complete,first:0,last:now,born:now,error:false,failed,fixed,total:this.header.length};
  stream.on('error',()=>{writer.error=true;if(this.writer===writer)this.finish();});
  stream.write(this.header);
  for(const part of this.ring.since(Math.min(now,anchor)-pre*1000)){writer.first||=part.time;stream.write(part.data);writer.total+=part.data.length;}
  return true;
 }
 tick(now:number) {if(this.writer && now>this.writer.end+10000)this.finish();}
 private finish() {
  const writer=this.writer;this.writer=undefined;
  if(!writer)return;
  const work=new Promise<void>(resolve=>{
   writer.stream.once('close',()=>{
    const action=writer.error?unlink(writer.file).finally(writer.failed):writer.complete(writer.file,writer.first);
    void action.catch(()=>{}).finally(resolve);
   });
  });
  this.finishing.add(work);void work.finally(()=>this.finishing.delete(work));
  writer.stream.end();
 }
 async stop(){this.finish();this.child?.kill();this.ring.clear();await Promise.allSettled([...this.finishing]);}
}

