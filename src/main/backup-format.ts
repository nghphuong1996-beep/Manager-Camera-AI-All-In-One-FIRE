
import {createCipheriv,createDecipheriv,randomBytes,scrypt} from 'node:crypto';
import {open,link,unlink,FileHandle} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';

const magic=Buffer.from('FIREBKP\0');
const tagSize=16, maxHeader=2048;
export const payloadLimit=60*1024**3;
export const metadataLimit=64*1024*1024;
const params={N:131072,r:8,p:1,maxmem:176*1024*1024};
type Header={version:1;app:string;schema:number;created:string;encryption:'AES-256-GCM';kdf:'scrypt-131072-8-1';salt:string;nonce:string};
const invalid='Sai mật khẩu sao lưu hoặc tệp đã bị hỏng/chỉnh sửa.';
const aborted=()=>Error('Đã hủy thao tác sao lưu.');
export function guard(signal?:AbortSignal){if(signal?.aborted)throw aborted();}
function keyFor(pass:string,salt:Buffer) {
 if(typeof pass!=='string'||pass.length<10||pass.length>1024)throw Error('Mật khẩu sao lưu cần từ 10 đến 1024 ký tự.');
 return new Promise<Buffer>((ok,fail)=>scrypt(pass,salt,32,params,(error,key)=>error?fail(error):ok(key)));
}
async function writeAll(fd:FileHandle,data:Buffer){
 for(let offset=0;offset<data.length;){
  const {bytesWritten}=await fd.write(data,offset,data.length-offset,null);
  if(!bytesWritten)throw Error('Không ghi đủ dữ liệu sao lưu.');
  offset+=bytesWritten;
 }
}
async function readAt(fd:FileHandle,length:number,offset:number){
 const data=Buffer.alloc(length);
 for(let read=0;read<length;){
  const next=await fd.read(data,read,length-read,offset+read);
  if(!next.bytesRead)throw Error('Tệp sao lưu không đầy đủ.');
  read+=next.bytesRead;
 }
 return data;
}
function headerBlock(header:Header){
 const json=Buffer.from(JSON.stringify(header),'utf8'),prefix=Buffer.alloc(12);
 magic.copy(prefix);prefix.writeUInt32BE(json.length,8);
 return Buffer.concat([prefix,json]);
}
export async function encryptBackup(target:string,pass:string,app:string,schema:number,content:AsyncIterable<Buffer>,signal?:AbortSignal){
 const nonce=randomBytes(12),salt=randomBytes(16);
 const header:Header={version:1,app,schema,created:new Date().toISOString(),encryption:'AES-256-GCM',kdf:'scrypt-131072-8-1',
  salt:salt.toString('hex'),nonce:nonce.toString('hex')};
 const auth=headerBlock(header),partial=join(dirname(target),'.'+basename(target)+'.'+randomBytes(8).toString('hex')+'.part');
 let fd:FileHandle|undefined,key:Buffer|undefined;
 try {
  key=await keyFor(pass,salt);guard(signal);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(auth);key.fill(0);
  fd=await open(partial,'wx',0o600);
  await writeAll(fd,auth);
  let written=0;
  for await(const piece of content){guard(signal);written+=piece.length;if(written>payloadLimit)throw Error('Bản sao vượt giới hạn 60 GiB. Chia dữ liệu ra trước khi sao lưu.');await writeAll(fd,cipher.update(piece));}
  await writeAll(fd,cipher.final());await writeAll(fd,cipher.getAuthTag());await fd.sync();await fd.close();fd=undefined;
  await readBackup(partial,pass,()=>{},signal);
  guard(signal);
  // Exclusive publication preserves any existing file selected by the user.
  try {await link(partial,target);}
  catch(e){
   if((e as NodeJS.ErrnoException).code==='EEXIST')throw Error('Tên tệp sao lưu đã tồn tại.');
   // FAT/exFAT and some SMB shares do not implement hard links. Reserve a unique name,
   // copy only authenticated encrypted bytes, and remove it on failure.
   const source=await open(partial,'r');
   let output:FileHandle|undefined,created=false;
   try{
    output=await open(target,'wx',0o600);created=true;
    for await(const chunk of source.createReadStream({autoClose:false})){guard(signal);await writeAll(output,chunk as Buffer);}
    await output.sync();
   }catch(error){await output?.close().catch(()=>{});output=undefined;if(created)await unlink(target).catch(()=>{});throw error;}
   finally{await output?.close().catch(()=>{});await source.close().catch(()=>{});}
  }
  return header;
 }finally{key?.fill(0);await fd?.close().catch(()=>{});await unlink(partial).catch(()=>{});}
}
export async function readBackup(path:string,pass:string,receive:(chunk:Buffer)=>Promise<void>|void,signal?:AbortSignal){
 const fd=await open(path,'r');let key:Buffer|undefined;
 try{
  const stat=await fd.stat();
  if(!stat.isFile()||stat.size<32||stat.size>payloadLimit+maxHeader+32)throw Error('Tệp .firebackup không hợp lệ hoặc thiếu dữ liệu.');
  const prefix=await readAt(fd,12,0),length=prefix.readUInt32BE(8);
  if(!prefix.subarray(0,8).equals(magic)||length<4||length>maxHeader||stat.size<=12+length+tagSize)throw Error('Tệp không đúng định dạng FIRE.');
  const json=await readAt(fd,length,12);
  let header:Header;
  try{header=JSON.parse(json.toString('utf8'));}
  catch{throw Error('Metadata tệp FIRE không hợp lệ.');}
  if(header?.version!==1||header.encryption!=='AES-256-GCM'||header.kdf!=='scrypt-131072-8-1'||!/^[a-f0-9]{32}$/.test(header.salt)||!/^[a-f0-9]{24}$/.test(header.nonce))
   throw Error('Định dạng mã hóa FIRE chưa được hỗ trợ.');
  key=await keyFor(pass,Buffer.from(header.salt,'hex'));guard(signal);
  const cipher=createDecipheriv('aes-256-gcm',key,Buffer.from(header.nonce,'hex'));
  cipher.setAAD(Buffer.concat([prefix,json]));cipher.setAuthTag(await readAt(fd,tagSize,stat.size-tagSize));key.fill(0);
  for await(const chunk of fd.createReadStream({start:12+length,end:stat.size-tagSize-1,autoClose:false,highWaterMark:1024*1024})){
   guard(signal);const plain=cipher.update(chunk as Buffer);
   try{if(plain.length)await receive(plain);}finally{plain.fill(0);}
  }
  try {const tail=cipher.final();if(tail.length){await receive(tail);tail.fill(0);}}
  catch {throw Error(invalid);}
  guard(signal);return header;
 }finally{key?.fill(0);await fd.close().catch(()=>{});}
}
export class PrefixReader {
 private prefix=Buffer.alloc(4);
 private offset=0;
 private metadata?:Buffer;
 constructor(private body:(part:Buffer)=>Promise<void>|void=()=>{}){}
 async feed(part:Buffer){
  if(this.offset<4){
   const n=part.copy(this.prefix,this.offset,0,Math.min(4-this.offset,part.length));
   this.offset+=n;part=part.subarray(n);
   if(this.offset<4)return;
   const len=this.prefix.readUInt32BE();
   if(!len||len>metadataLimit)throw Error(invalid);
   this.metadata=Buffer.alloc(len);
  }
  if(this.metadata&&this.offset-4<this.metadata.length){
   const size=Math.min(this.metadata.length-this.offset+4,part.length);
   part.copy(this.metadata,this.offset-4,0,size);this.offset+=size;part=part.subarray(size);
  }
  if(part.length)await this.body(part);
 }
 read<T>():T {
  if(!this.metadata||this.offset!==this.metadata.length+4)throw Error('Tệp sao lưu thiếu metadata.');
  try{return JSON.parse(this.metadata.toString('utf8')) as T;}
  catch{throw Error(invalid);}
 }
 ready(){return !!this.metadata&&this.offset===this.metadata.length+4;}
 clear(){this.metadata?.fill(0);}
}
export function packMetadata(value:unknown){
 const raw=Buffer.from(JSON.stringify(value),'utf8');
 if(raw.length>metadataLimit){raw.fill(0);throw Error('Cấu hình sao lưu vượt 64 MiB. Hãy chọn ít lịch sử hơn.');}
 const size=Buffer.alloc(4);size.writeUInt32BE(raw.length);
 try{return Buffer.concat([size,raw]);}finally{raw.fill(0);}
}
