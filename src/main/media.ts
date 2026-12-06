import { spawn, ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { createSocket } from 'node:dgram';
import { connect } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket, { WebSocketServer } from 'ws';
import { CameraInput, candidatePaths, effectiveBrand, Quality, streamURL } from './model';
import { encoderSizes, onvif, onvifIdentity, onvifProfileURL, onvifURL, resetOnvif, sourceProfiles } from './onvif';

async function port(udp = false): Promise<number> {
  return new Promise((resolve,reject) => {
    if (udp) {
      const socket = createSocket('udp4');
      socket.once('error',reject);
      socket.bind(0,'127.0.0.1', () => {
        const number = socket.address().port;
        socket.close(() => resolve(number));
      });
    } else {
      const server = createServer();
      server.once('error',reject);
      server.listen(0,'127.0.0.1', () => {
        const address = server.address();
        const number = typeof address === 'object' && address ? address.port : 0;
        server.close(() => resolve(number));
      });
    }
  });
}

export function run(bin: string,args: string[], timeout = 12000, signal?:AbortSignal) {
  return new Promise<{ok:boolean; out:string; err:string}>((resolve) => {
    const child = spawn(bin,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let out = '', err = '';
    const kill=()=>child.kill();
    const finish=()=>{clearTimeout(timer);signal?.removeEventListener('abort',kill);};
    const timer = setTimeout(kill,timeout);
    signal?.addEventListener('abort',kill,{once:true});
    if(signal?.aborted)kill();
    child.stdout.on('data', v => {out=(out+v).slice(-16000);});
    child.stderr.on('data', v => {err=(err+v).slice(-16000);});
    child.on('error', () => {finish(); resolve({ok:false,out:'',err:''});});
    child.on('close', code => {finish(); resolve({ok:code===0&&!signal?.aborted,out,err});});
  });
}
export const authError='Sai mật khẩu hoặc Verification Code. Mở Chỉnh sửa để thử lại.';
const authPattern=/\b(401|403)\b|unauthori[sz]ed|forbidden|wrong user|invalid credentials|authentication failed|xác thực/i;
function authKey(camera:CameraInput) {
  return camera.deviceId || [camera.ip,camera.rtspPort,camera.username].join(':');
}
export function checkTcp(ip:string,port:number) {
  return new Promise<'open'|'closed'|'timeout'>(resolve=>{
    const socket=connect(port,ip);
    const end=(value:'open'|'closed'|'timeout')=>{socket.destroy();resolve(value);};
    socket.setTimeout(2200);
    socket.once('connect',()=>end('open'));
    socket.once('timeout',()=>end('timeout'));
    socket.once('error',error=>end((error as NodeJS.ErrnoException).code==='ECONNREFUSED'?'closed':'timeout'));
  });
}
function usesOnvif(camera:CameraInput,quality:Quality) {
  const custom=quality==='hd'?camera.mainPath:quality==='sd'?camera.subPath:'';
  const brand=effectiveBrand(camera);
  return !custom && (camera.protocol==='onvif'||brand==='onvif'||brand==='hikvision'||(brand==='auto'&&camera.brand==='auto'));
}
export async function resolvedURL(camera:CameraInput,quality:Quality,variant:number) {
  if(quality==='sd'&&camera.sdUnavailable)throw Error('Kênh chỉ có luồng HD đã xác minh.');
  if ((usesOnvif(camera,quality)||quality==='third') && variant===0) {
    try {return await onvifURL(camera,await onvif(camera,true),quality);}
    catch (error) {
      if (camera.protocol==='onvif'||camera.sourceId||camera.brand==='onvif'||authPattern.test((error as Error).message)) throw error;
    }
  }
  const choices=candidatePaths(camera,quality);
  const path=choices[variant];
  if (!path) throw Error('Chỉ có một luồng hoặc chưa cấu hình đường dẫn RTSP.');
  return streamURL(camera,quality,path);
}
export type Detail={ok:boolean;reason:string;code:string;video?:string;audio?:string;width?:number;height?:number;fps?:number;bitrate?:number};
export type ProbeProfile={id:Quality;role:'main'|'sub'|'third'|'alternate';width:number;height:number;source:string;fps?:number;bitrate?:number;codec?:string;variant?:number};
const bad=(code:string,reason:string):Detail=>({ok:false,code,reason});
export class Media {
  readonly ffmpeg: string;
  readonly ffprobe: string;
  private relay?: ChildProcess;
  private started?: Promise<void>;
  private server?: Server;
  private ws?: WebSocketServer;
  private http = 0;
  private rtsp = 0;
  private auth = '';
  private gateway = '';
  private stopping = false;
  private entries = new Map<string,Promise<string>>();
  private names = new Set<string>();
  private bindings = new Map<string,Set<string>>();
  private authNames = new Map<string,string>();
  private talkLease?:{route:string;name:string;until:number;timer:ReturnType<typeof setInterval>;socket?:WebSocket;done:()=>void;codecs:string[]};
  private talkVersion=0;
  private blocked = new Set<string>();
  get blockedCount() {return this.blocked.size;}
  authBlocked(camera:CameraInput) {return this.blocked.has(authKey(camera));}
  allowAuth(camera:CameraInput) {this.blocked.delete(authKey(camera));}
  constructor(private dir: string) {
    this.ffmpeg = join(dir,'ffmpeg.exe');
    this.ffprobe = join(dir,'ffprobe.exe');
  }
  async test(camera:CameraInput, affectPlayback=false) {
    const [rtspPort,onvifPort]=await Promise.all([checkTcp(camera.ip,camera.rtspPort),checkTcp(camera.ip,camera.onvifPort)]);
    let hd:Detail,sd:Detail,device:Awaited<ReturnType<typeof onvif>>|undefined;
    let onvifState='Chưa kiểm tra', identity:{model:string;firmware:string}|undefined;
    let onvifDenied=false;
    if (!camera.password) {
      hd=sd=bad('waiting','Chờ nhập mật khẩu hoặc Verification Code.');
      return {hd,sd,rtspPort,onvifPort,onvifState,ptz:false,motion:false,sources:[],channel:camera.channel,sourceId:camera.sourceId||''};
    }
    if(affectPlayback)this.allowAuth(camera);
    if (onvifPort==='open') {
      try {
        device=await onvif(camera,false);
        onvifState='Đọc được cấu hình ONVIF';
        try {const {model,firmware}=await onvifIdentity(camera);identity={model,firmware};} catch { /* Firmware identification is optional. */ }
      } catch(error) {
        onvifDenied=authPattern.test((error as Error).message);
        onvifState=onvifDenied?'ONVIF từ chối xác thực':'Không xác minh được ONVIF Media Profile S';
      }
    } else onvifState='Cổng ONVIF không phản hồi';
    const verify=async(quality:Quality):Promise<Detail>=>{
      if (rtspPort!=='open') {
        if (rtspPort==='closed') return bad('closed','Cổng RTSP từ chối kết nối. Kiểm tra dịch vụ LAN hoặc RTSP.');
        return bad('unreachable','Camera mất kết nối hoặc cổng không phản hồi.');
      }
      const candidates:string[]=[];
      const viaOnvif=usesOnvif(camera,quality);
      if (viaOnvif && device) {
        try {candidates.push(await onvifURL(camera,device,quality,false));}
        catch {if (camera.protocol==='onvif'||camera.sourceId) return bad('single','Không có profile '+quality.toUpperCase()+' cho nguồn ONVIF này.');}
      }
      if (viaOnvif && camera.protocol==='onvif' && !device) return onvifDenied ? bad('auth',authError) : bad('onvif','Không xác minh được ONVIF.');
      if (camera.protocol!=='onvif'||!viaOnvif) {
        for (const path of candidatePaths(camera,quality)) candidates.push(streamURL(camera,quality,path));
      }
      let result=bad('single','Chỉ có một luồng hoặc chưa cấu hình luồng này.');
      for(const url of new Set(candidates)) {
        result=await this.probeURL(url);
        if (result.ok||result.code==='auth'||result.code==='codec') return result;
      }
      return result;
    };
    hd=await verify('hd');
    sd=hd.code==='auth'?bad('auth',authError):await verify('sd');
    if (affectPlayback&&(hd.code==='auth'||sd.code==='auth')) {
      const prior=authKey(camera);
      this.blocked.add(prior);
    }
    return {hd,sd,rtspPort,onvifPort,onvifState,identity,ptz:!!device?.ptz&&sourceProfiles(camera,device).some(profile=>profile.ptz)&&!camera.lensCrop,
      motion:!!device?.events,sources:device?.sources||[],channel:camera.channel,sourceId:camera.sourceId||''};
  }
  async preview(camera:CameraInput):Promise<string> {
    if(!camera.password)throw Error('Chờ nhập Verification Code.');
    const url=await resolvedURL(camera,'hd',0);
    return this.previewRoute(url);
  }
  previewRoute(url:string):Promise<string> {
    return new Promise((resolve,reject)=>{
      const child=spawn(this.ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-rtsp_transport','tcp','-timeout','4500000','-i',url,
        '-an','-frames:v','1','-vf','scale=480:-2','-f','image2pipe','-c:v','mjpeg','pipe:1'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
      const chunks:Buffer[]=[];let size=0;
      const timer=setTimeout(()=>child.kill(),6500);
      child.stdout.on('data',chunk=>{
        size+=chunk.length;if(size>750000)child.kill();else chunks.push(chunk);
      });
      child.once('error',()=>reject(Error('Không lấy được ảnh của nguồn này.')));
      child.once('close',code=>{
        clearTimeout(timer);
        if(code===0&&size>0&&size<=750000)resolve('data:image/jpeg;base64,'+Buffer.concat(chunks).toString('base64'));
        else reject(Error('Không lấy được ảnh của nguồn này.'));
      });
    });
  }
  async probeURL(url:string,signal?:AbortSignal):Promise<Detail> {
    const input=['-rtsp_transport','tcp','-timeout','3500000','-i',url];
    const info=await run(this.ffprobe,['-v','error','-analyzeduration','900000','-probesize','196608',...input,'-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,bit_rate','-of','json'],6500,signal);
    if (!info.ok) return authPattern.test(info.err)?bad('auth',authError):bad('stream','Không đọc được mô tả luồng RTSP.');
    let streams:{codec_type:string;codec_name:string;width:number;height:number;avg_frame_rate:string;r_frame_rate:string;bit_rate?:string}[];
    try {streams=JSON.parse(info.out).streams||[];} catch {return bad('stream','Không đọc được thông tin luồng video.');}
    const video=streams.find(stream=>stream.codec_type==='video');
    if (!video) return bad('stream','Luồng RTSP không có video.');
    const frame=await run(this.ffmpeg,['-hide_banner','-nostdin','-loglevel','error','-progress','pipe:1',...input,'-map','0:v:0','-frames:v','1','-f','null','NUL'],6500,signal);
    if (!frame.ok || !/frame=\s*[1-9]\d*/.test(frame.out)) {
      if(authPattern.test(frame.err)) return bad('auth',authError);
      return /decoder|unsupported|codec not/i.test(frame.err)?bad('codec','Codec không tương thích hoặc không giải mã được.'):bad('stream','Không nhận được khung hình video hợp lệ.');
    }
    const [num,den]=(video.avg_frame_rate||video.r_frame_rate||'').split('/').map(Number);
    const fps=num/den,rate=Number(video.bit_rate);
    return {ok:true,code:'ok',reason:'',video:video.codec_name,audio:streams.find(stream=>stream.codec_type==='audio')?.codec_name,width:video.width,height:video.height,
      fps:fps>0&&fps<=240?Math.round(fps*100)/100:undefined,bitrate:rate>0&&rate<=500_000_000?rate:undefined};
  }
  private profileId(token:string):Quality{
    return 'profile:'+createHash('sha256').update(token).digest('hex').slice(0,20) as Quality;
  }
  async surveyProfiles(camera:CameraInput,force:boolean,signal:AbortSignal){
    const profiles:ProbeProfile[]=[],options:{width:number;height:number}[]=[];
    let error='',authRejected=false;
    if(signal.aborted||this.stopping||this.authBlocked(camera))return {profiles,options,error:authError};
    const port=await checkTcp(camera.ip,camera.rtspPort);
    if(port!=='open')return {profiles,options,error:'Cổng RTSP đã lưu chưa phản hồi.'};
    if(force)resetOnvif(camera.id);
    const device=await (async()=>{
      try{return (await checkTcp(camera.ip,camera.onvifPort))==='open'?await onvif(camera,true):undefined;}
      catch{return undefined;}
    })();
    const known=new Set<string>();
    const take=async(id:Quality,role:ProbeProfile['role'],url:string|undefined,variant:number,source:string)=>{
      if(!url||known.has(url)||signal.aborted||this.stopping)return false;
      known.add(url);
      const key=createHash('sha256').update(url).digest('hex');
      const live=this.entries.get(key);
      let detail:Detail;
      if(live){
       const name=await live.catch(()=>undefined);
       detail=await this.probeURL(name?'rtsp://127.0.0.1:'+this.rtsp+'/'+name:url,signal);
      }else detail=await this.probeURL(url,signal);
      if(detail.code==='auth'){
       authRejected=true;error=authError;return false;
      }
      if(detail.ok&&detail.width&&detail.height){
       profiles.push({id,role,width:detail.width,height:detail.height,fps:detail.fps,bitrate:detail.bitrate,codec:detail.video,variant,source});
       return true;
      }
      if(!error)error=detail.reason;
      return false;
    };
    for(const id of ['hd','sd','third'] as const){
     if(signal.aborted||this.authBlocked(camera)||authRejected||this.stopping)break;
     if(id==='sd'&&camera.sdUnavailable||id==='third'&&!device&&!candidatePaths(camera,id).length)continue;
     const count=Math.max(1,Math.min(3,candidatePaths(camera,id).length));
     for(let variant=0;variant<count;variant++){
      if(signal.aborted||this.authBlocked(camera)||authRejected||this.stopping)break;
      const url=await resolvedURL(camera,id,variant).catch(()=>undefined);
      if(await take(id,id==='hd'?'main':id==='sd'?'sub':'third',url,variant,camera.sourceId||''))break;
     }
    }
    if(device&&!signal.aborted&&!authRejected&&!this.authBlocked(camera)){
     const reported=sourceProfiles(camera,device);
     for(const p of reported.slice(0,8)){
      if(signal.aborted||this.stopping||authRejected||this.authBlocked(camera))break;
      const url=await onvifProfileURL(camera,device,p).catch(()=>undefined);
      await take(this.profileId(p.token),'alternate',url,0,p.sourceId);
     }
     if(!signal.aborted)options.push(...await encoderSizes(camera,device).catch(()=>[]));
    }
    return {profiles,options,error:profiles.length?profiles.some(p=>p.id==='hd')?profiles.some(p=>p.id==='sd')||camera.sdUnavailable?'':'Chưa xác minh được luồng SD.':'Chưa xác minh được luồng HD.':error||'Chưa có khung hình hợp lệ.'};
  }
  async get(camera:CameraInput,quality:Quality,variant=0) {
    if (!camera.password && camera.brand==='ezviz') throw Error('Chờ nhập mật khẩu hoặc Verification Code.');
    if (this.authBlocked(camera)) throw Error(authError);
    if (this.stopping) throw Error('Ứng dụng đang đóng.');
    let url:string;
    try {
      if(quality.startsWith('profile:')){
        const device=await onvif(camera,true),profile=sourceProfiles(camera,device).find(p=>this.profileId(p.token)===quality);
        if(!profile)throw Error('Camera không cung cấp profile đã chọn.');
        url=await onvifProfileURL(camera,device,profile);
      }else url=await resolvedURL(camera,quality==='auto'?'sd':quality,variant);
    }
    catch(error) {
      if(authPattern.test((error as Error).message)) {this.blocked.add(authKey(camera));throw Error(authError);}
      throw error;
    }
    return this.bind(camera.id,url,authKey(camera));
  }
  private async bind(id:string,url:string,owner:string) {
    if (!this.started) this.started=this.start().catch(error=>{this.started=undefined;throw error;});
    await this.started;
    const key=createHash('sha256').update(url).digest('hex');
    let keys=this.bindings.get(id);
    if (!keys) {keys=new Set();this.bindings.set(id,keys);}
    keys.add(key);
    let entry=this.entries.get(key);
    if (!entry) {
      entry=this.register(url,owner).catch(error=>{if(this.entries.get(key)===entry)this.entries.delete(key);throw error;});
      this.entries.set(key,entry);
    }
    const name=await entry;
    if (this.entries.get(key)!==entry) throw Error('Camera đã được cập nhật.');
    return {ws:this.gateway+'/'+name,rtsp:'rtsp://127.0.0.1:'+this.rtsp+'/'+name,name};
  }
  clear(id:string) {
    resetOnvif(id);
    const keys=this.bindings.get(id);
    this.bindings.delete(id);
    if (!keys) return;
    for (const key of keys) {
      if ([...this.bindings.values()].some(other=>other.has(key))) continue;
      const entry=this.entries.get(key);
      this.entries.delete(key);
      if (entry) void entry.then(name=>{
        this.names.delete(name);this.authNames.delete(name);
        if(this.relay) void this.api('/api/streams?src='+name,'DELETE').then(response=>response.body?.cancel()).catch(()=>{});
      }).catch(()=>{});
    }
  }
  async audioCapabilities(camera:CameraInput) {
    const live=await this.get(camera,'hd');
    const reply=await this.api('/api/streams?'+new URLSearchParams({src:live.name,video:'all',audio:'all'}));
    if(!reply.ok){await reply.body?.cancel();return {input:false,output:false,codecs:[] as string[]};}
    const body=await reply.json() as {producers?:{medias?:string[]}[]};
    const audio=(body.producers||[]).flatMap(p=>p.medias||[]).filter(m=>typeof m==='string'&&/^audio,/i.test(m));
    const output=audio.filter(m=>/sendonly|sendrecv/i.test(m));
    const codecs=['PCMA','PCMU','OPUS'].filter(codec=>output.some(m=>m.toUpperCase().split(/[, /]+/).includes(codec)));
    return {input:audio.some(m=>/recvonly|sendrecv/i.test(m)),output:output.length>0,codecs};
  }
  async openTalk(camera:CameraInput,codecs:string[],done:()=>void){
    this.stopTalk();
    const version=this.talkVersion;
    const live=await this.get(camera,'hd');
    if(this.talkVersion!==version)throw Error('Đã hủy yêu cầu đàm thoại.');
    const route='t'+randomBytes(20).toString('hex');
    const timer=setInterval(()=>{if(this.talkLease?.route===route&&Date.now()>this.talkLease.until)this.stopTalk();},300);
    this.talkLease={route,name:live.name,until:Date.now()+12000,timer,done,codecs};
    return {ws:this.gateway+'/'+route,codecs};
  }
  talkActive(){return !!this.talkLease;}
  touchTalk(){if(this.talkLease)this.talkLease.until=Date.now()+3000;}
  stopTalk(){
    this.talkVersion++;
    const lease=this.talkLease;this.talkLease=undefined;
    if(lease){clearInterval(lease.timer);lease.socket?.terminate();lease.done();}
  }
  private api(path: string, method = 'GET') {
    return fetch('http://127.0.0.1:' + this.http + path, {method,headers:{authorization:this.auth},redirect:'error',signal:AbortSignal.timeout(4000)});
  }
  private async register(url:string, authOwner:string) {
    const name = 'f' + randomBytes(16).toString('hex');
    const r = await this.api('/api/streams?' + new URLSearchParams({name,src:url}),'PATCH');
    await r.body?.cancel();
    if (!r.ok) throw Error('Bộ chuyển tiếp không nhận được cấu hình luồng.');
    this.names.add(name);
    this.authNames.set(name,authOwner);
    return name;
  }
  private async start() {
    // Allocate independent ports to avoid fixed-port conflicts across Windows users.
    this.http = await port();
    do {this.rtsp=await port();} while (this.rtsp === this.http);
    const ice = await port(true);
    const secret = randomBytes(32).toString('hex');
    this.auth = 'Basic ' + Buffer.from('fire:' + secret).toString('base64');
    const config = {
      api:{listen:'127.0.0.1:' + this.http, username:'fire',password:secret,local_auth:true},
      rtsp:{listen:'127.0.0.1:' + this.rtsp},
      webrtc:{listen:'127.0.0.1:' + ice + '/udp',ice_servers:[],candidates:['127.0.0.1:' + ice],filters:{loopback:true,candidates:['127.0.0.1'],networks:['udp4']}},
      ffmpeg:{bin:this.ffmpeg}, log:{level:'disabled'}
    };
    const relay = this.relay = spawn(join(this.dir,'go2rtc.exe'),['-config',JSON.stringify(config)],{windowsHide:true,stdio:'ignore',cwd:this.dir});
    let down = false;
    relay.on('error',() => {down=true;});
    relay.on('exit',() => {
      down=true;
      if (this.relay === relay) {
        this.relay=undefined; this.started=undefined; this.names.clear(); this.entries.clear(); this.bindings.clear(); this.authNames.clear();
        this.closeGateway();
      }
    });
    let ready = false;
    for (let attempts = 0; attempts < 30 && !down && !this.stopping; attempts++) {
      try {
        const result = await this.api('/api/streams');
        await result.body?.cancel();
        if (result.ok) {ready=true; break;}
      } catch { /* Child is starting. */ }
      await delay(100);
    }
    if (!ready || this.stopping) {relay.kill(); throw Error('Không thể khởi động go2rtc trên localhost.');}
    await this.openGateway();
  }
  private async openGateway() {
    const token = randomBytes(32).toString('hex');
    const http = this.server = createServer((_req,res) => {res.writeHead(404); res.end();});
    const ws = this.ws = new WebSocketServer({noServer:true,maxPayload:128*1024});
    http.on('upgrade',(req,socket,head) => {
      const [empty,challenge,name,extra] = (req.url || '').split('/');
      const lease=this.talkLease?.route===name?this.talkLease:undefined;
      if (empty!==''||extra||challenge!==token||!this.names.has(lease?.name||name)||(req.headers.origin!=='app://fire'&&req.headers.origin!=='null')||
        lease&&(lease.socket||Date.now()>lease.until)) {socket.destroy();return;}
      ws.handleUpgrade(req,socket,head,client=>{
        if(lease){lease.socket=client;client.once('close',()=>{if(this.talkLease===lease)this.stopTalk();});}
        this.bridge(client,lease?.name||name,!!lease);
      });
    });
    await new Promise<void>((resolve,reject) => {http.once('error',reject); http.listen(0,'127.0.0.1',resolve);});
    const address = http.address();
    if (!address || typeof address === 'string') throw Error('Không thể tạo cổng phát nội bộ.');
    this.gateway = 'ws://127.0.0.1:' + address.port + '/' + token;
  }
  private bridge(client:WebSocket,name:string,talk=false) {
    const upstream = new WebSocket('ws://127.0.0.1:' + this.http + '/api/ws?src=' + name + '&mp4', {
      headers:{authorization:this.auth},maxPayload:12*1024*1024,handshakeTimeout:4000
    });
    const close = () => {client.terminate(); upstream.terminate();};
    client.on('close',close); client.on('error',close);
    upstream.on('close',close); upstream.on('error',close);
    const pending: string[] = [];
    const allowed = new Set(['mse','webrtc/offer','webrtc/candidate']);
    upstream.on('open',() => { for (const item of pending) upstream.send(item); pending.length=0; });
    client.on('message',(data,binary) => {
      if (binary) return close();
      try {
        const msg = JSON.parse(data.toString());
        if (!allowed.has(msg.type) || typeof msg.value !== 'string') return close();
        if(msg.type==='webrtc/offer'){
          const senders=msg.value.split(/(?=^m=)/m).filter((part:string)=>/^m=/m.test(part)&&/^a=(?:sendonly|sendrecv)\s*$/m.test(part));
          if(senders.some((part:string)=>!talk||!part.startsWith('m=audio'))||talk&&senders.length!==1)return close();
        }
        if(talk&&msg.type==='mse')return close();
        if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify({type:msg.type,value:msg.value}));
        else if (pending.length < 48) pending.push(JSON.stringify({type:msg.type,value:msg.value}));
        else close();
      } catch { close(); }
    });
    upstream.on('message',(data,binary) => {
      if (client.readyState !== WebSocket.OPEN || client.bufferedAmount > 12*1024*1024) return close();
      if (!binary) {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'error') {
            const owner=this.authNames.get(name);
            const denied=authPattern.test(String(msg.value||''));
            if (denied && owner) this.blocked.add(owner);
            client.send(JSON.stringify({type:'error',code:denied?'auth':'stream'}));
            return;
          }
        } catch { return close(); }
      }
      client.send(data,{binary});
    });
  }
  private closeGateway() {
    for (const client of this.ws?.clients ?? []) client.terminate();
    this.ws?.close(); this.server?.close();
  }
  stop() { this.stopping=true; this.stopTalk(); this.closeGateway(); this.relay?.kill(); }
}


