import { useEffect, useRef, useState, RefObject } from 'react';
import { call, Latency, Quality, Status } from './types';

type Finish=()=>void;
type Failed=(auth?:boolean)=>void;
function connection(video:HTMLVideoElement,url:string,mode:'webrtc'|'mse',latency:Latency,failed:Failed,stats:(info:string)=>void,audio:(available:boolean)=>void) {
  const ws=new WebSocket(url);
  let media:MediaSource|undefined, peer:RTCPeerConnection|undefined, objectUrl='', dead=false, statsTimer=0;
  let source:SourceBuffer|undefined, segments:ArrayBuffer[]=[], buffered=0;
  ws.binaryType='arraybuffer';
  const fail=(auth=false)=>{if (!dead) failed(auth);};
  function send(type:string,value:string) {if (ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({type,value}));}
  function feed() {
    if (dead || !source || source.updating) return;
    const ranges=source.buffered;
    if (ranges.length) {
      const end=ranges.end(ranges.length-1);
      const [limit,target]=latency==='ultra'?[2.5,.45]:latency==='balanced'?[4,.85]:[7,2];
      if (end-video.currentTime>limit) video.currentTime=Math.max(ranges.start(ranges.length-1),end-target);
      if (video.currentTime-ranges.start(0)>10) {
        try {source.remove(ranges.start(0),video.currentTime-4);return;} catch {fail();return;}
      }
    }
    const next=segments.shift();
    if (next) {
      buffered-=next.byteLength;
      try {source.appendBuffer(next);} catch {fail();}
    }
  }
  async function onWebRTC() {
    const pc=peer=new RTCPeerConnection({iceServers:[],bundlePolicy:'max-bundle'});
    pc.addTransceiver('video',{direction:'recvonly'});
    pc.addTransceiver('audio',{direction:'recvonly'});
    const stream=new MediaStream();
    pc.ontrack=event=>{
      if (dead) return;
      try {Object.assign(event.receiver,{jitterBufferTarget:latency==='ultra'?0:latency==='balanced'?80:220});} catch { /* Older decoders can ignore the hint. */ }
      stream.addTrack(event.track);
      if(event.track.kind==='video')event.track.addEventListener('ended',()=>fail(),{once:true});
      if(event.track.kind==='audio'){
       audio(true);
       event.track.addEventListener('ended',()=>{if(!dead)audio(stream.getAudioTracks().some(track=>track.readyState==='live'));},{once:true});
      }
      if (video.srcObject!==stream) video.srcObject=stream;
      void video.play().catch(()=>{});
    };
    pc.onicecandidate=event=>{if (event.candidate) send('webrtc/candidate',event.candidate.candidate);};
    pc.onconnectionstatechange=()=>{if (pc.connectionState==='failed') fail();};
    let priorVideo:{bytes:number;at:number}|undefined;
    statsTimer=window.setInterval(()=>{
      void pc.getStats().then(reports=>{
        let rtt:number|undefined,jitter:number|undefined,fps:number|undefined,bitrate:number|undefined;
        reports.forEach(value=>{
          if(value.type==='candidate-pair'&&value.nominated&&value.state==='succeeded')rtt=value.currentRoundTripTime;
          if(value.type==='inbound-rtp'&&value.kind==='video'){
           jitter=value.jitter;fps=value.framesPerSecond;
           const at=Number(value.timestamp),bytes=Number(value.bytesReceived);
           if(priorVideo&&at>priorVideo.at&&bytes>=priorVideo.bytes)bitrate=(bytes-priorVideo.bytes)*8/(at-priorVideo.at);
           priorVideo={at,bytes};
          }
        });
        const values=[rtt===undefined?'':'RTT '+Math.round(rtt*1000)+' ms',jitter===undefined?'':'jitter '+Math.round(jitter*1000)+' ms',fps===undefined?'':fps+' FPS',bitrate===undefined?'':Math.round(bitrate)+' kb/s'].filter(Boolean);
        if(!dead&&values.length)stats(values.join(' · '));
      }).catch(()=>{});
    },2500);
    await pc.setLocalDescription(await pc.createOffer());
    if (pc.localDescription) send('webrtc/offer',pc.localDescription.sdp);
  }
  function onMse() {
    media=new MediaSource();
    objectUrl=URL.createObjectURL(media);
    video.src=objectUrl;
    media.addEventListener('sourceopen',()=>{
      const codecs=['avc1.640029','avc1.42E01E','hvc1.1.6.L153.B0','mp4a.40.2','opus','flac']
        .filter(codec=>MediaSource.isTypeSupported((/^(avc|hvc)/.test(codec)?'video':'audio')+'/mp4; codecs="'+codec+'"'));
      send('mse',codecs.join(','));
    },{once:true});
  }
  ws.onopen=()=>{if (mode==='webrtc') void onWebRTC().catch(()=>fail()); else onMse();};
  const candidates:string[]=[];
  let answered=false;
  ws.onmessage=event=>{
    if (dead) return;
    if (event.data instanceof ArrayBuffer) {
      segments.push(event.data); buffered+=event.data.byteLength;
      if (buffered>12*1024*1024) fail(); else feed();
      return;
    }
    void (async()=>{
      const msg=JSON.parse(event.data);
      if (msg.type==='error') return fail(msg.code==='auth');
      if (msg.type==='webrtc/answer' && peer) {
        await peer.setRemoteDescription({type:'answer',sdp:msg.value});
        answered=true;
        for (const candidate of candidates) await peer.addIceCandidate({candidate,sdpMid:'0'}).catch(()=>{});
      }
      if (msg.type==='webrtc/candidate' && peer) {
        if (answered) await peer.addIceCandidate({candidate:msg.value,sdpMid:'0'}).catch(()=>{});
        else candidates.push(msg.value);
      }
      if (msg.type==='mse' && media) {
        source=media.addSourceBuffer(msg.value);
        audio(/mp4a|opus|flac|alaw|ulaw/i.test(String(msg.value)));
        source.addEventListener('updateend',feed);
        source.addEventListener('error',()=>fail());
        void video.play().catch(()=>{});
      }
    })().catch(()=>fail());
  };
  const mediaError=()=>fail();
  video.addEventListener('error',mediaError);
  ws.onclose=()=>fail(); ws.onerror=()=>fail();
  return ()=>{
    dead=true; video.removeEventListener('error',mediaError);clearInterval(statsTimer); ws.close(); peer?.close();
    if (source?.updating && media?.readyState==='open') {try {source.abort();} catch {/* closed */}}
    video.srcObject=null; video.removeAttribute('src'); video.load();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    segments=[];
  };
}

type PlayerView={index:0|1;quality:Quality;variant:number;switching:boolean;audio:boolean;audioSeeking?:boolean;error:string};
type Slot={stop:Finish;quality:Quality;variant:number;audio:boolean;ready:boolean;info:string};
const maxRetries=6;
const frameTimeout=8500;
export function usePlayer(first:RefObject<HTMLVideoElement|null>,second:RefObject<HTMLVideoElement|null>,id:string,
 quality:Quality,key:string,enabled:boolean,latency:Latency,visible:RefObject<boolean>,status:(value:Status)=>void,transport:(value:string)=>void) {
 const [view,setView]=useState<PlayerView>({index:0,quality,variant:0,switching:false,audio:false,error:''});
 const ctl=useRef<(q:Quality)=>void>(()=>{});
 const listen=useRef<(done:(available:boolean)=>void)=>void>(done=>done(false));
 const restart=useRef<(()=>void)|undefined>(undefined);
 const refresh=()=>restart.current?.();
 const [recovering,setRecovering]=useState(false);
 const [retryExhausted,setRetryExhausted]=useState(false);
 const preferred=useRef(quality);preferred.current=quality;
 useEffect(()=>{
  const elements=[first.current,second.current];if(!enabled||!elements[0]||!elements[1])return;
  let current:0|1=0,desired=preferred.current,disposed=false,next:0|1|undefined,retry=0,count=0,authBlocked=false,manualAt=-Infinity;
  let slots:[Slot|undefined,Slot|undefined]=[undefined,undefined];
  let audioResult:((available:boolean)=>void)|undefined;
  const finishAudio=(available:boolean)=>{const callback=audioResult;audioResult=undefined;callback?.(available);};
  const close=(index:0|1)=>{slots[index]?.stop();slots[index]=undefined;};
  function open(index:0|1,target:Quality,warm:boolean,search?:{quality:Quality;variant:number;mode:'webrtc'|'mse'}[]){
   close(index);const element=elements[index]!;
   let serial=0,phase=0,deadline=0,frame=0,watchdog=0,socket:Finish|undefined,dead=false;
   const slot:Slot={quality:target,variant:0,audio:false,ready:false,info:'',stop(){
    dead=true;serial++;clearInterval(watchdog);element.cancelVideoFrameCallback(frame);socket?.();
   }};
   slots[index]=slot;
   const report=()=>{if(current===index&&slot.ready)transport(slot.info);};
   function failed(auth=false){
    if(dead||disposed)return;
    if(!slot.ready&&!auth&&phase<(search?search.length-1:warm?3:5)){phase++;void attempt();return;}
    close(index);
    if(warm){
     next=undefined;
     if(search){
      setView(old=>({...old,switching:false,audioSeeking:false}));
      finishAudio(false);return;
     }
     setView(old=>({...old,switching:false,error:auth?'Xác thực luồng đích bị từ chối. Đang giữ luồng cũ.':'Luồng đích chưa trả khung hình. Đang giữ luồng cũ.'}));
     return;
    }
    if(next!==undefined){close(next);next=undefined;}
    finishAudio(false);
    status(auth?'auth':'offline');transport('');authBlocked=auth;
    setView(old=>({...old,switching:false,audio:false,audioSeeking:false,error:''}));
    clearTimeout(retry);
    if(auth){setRecovering(false);setRetryExhausted(false);return;}
    const slow=count>=maxRetries;
    setRetryExhausted(slow);setRecovering(!slow);
    const wait=slow?120000:Math.min(60000,1500*2**count++);
    retry=window.setTimeout(()=>{
     if(!disposed&&!slots[current]?.ready&&next===undefined)open(current,desired,false);
    },wait);
   }
   async function attempt(){
    const request=++serial;
    socket?.();socket=undefined;element.cancelVideoFrameCallback(frame);
    slot.audio=false;slot.ready=false;
    const choice=search?.[phase],mode=choice?.mode||(phase%2===0?'webrtc':'mse'),fallback=!warm&&phase>=4;
    const candidate=choice?.quality||(fallback?(target==='sd'?'hd':'sd'):target);
    const variant=choice?.variant??(fallback?0:Math.floor(phase/2));
    deadline=Date.now()+13500;
    try{
     const url=await call<string>('stream',id,candidate,true,variant);
     if(dead||request!==serial)return;
     deadline=Date.now()+(search?4500:mode==='webrtc'?5500:7500);
     const label=(mode==='webrtc'?'WebRTC':'MSE')+' · '+candidate.toUpperCase();
     slot.quality=candidate;slot.variant=variant;slot.info=label;
     function observe(){
      if(dead||request!==serial)return;
      frame=element.requestVideoFrameCallback(()=>{
       if(dead||request!==serial)return;
       if(search&&!slot.audio){observe();return;}
       deadline=Date.now()+frameTimeout;
       if(!slot.ready){
        slot.ready=true;count=0;authBlocked=false;setRecovering(false);setRetryExhausted(false);
        if(warm){
         // Keep the previous frame visible until React has committed the new top layer.
         const old=current,retiring=slots[old];current=index;next=undefined;warm=false;
         elements[old]!.muted=true;
         setView({index,quality:candidate,variant,switching:false,audio:slot.audio,error:''});
         if(search)finishAudio(true);
         requestAnimationFrame(()=>requestAnimationFrame(()=>{if(!disposed&&current!==old&&next!==old&&slots[old]===retiring)close(old);}));
        }else setView({index,quality:candidate,variant,switching:false,audio:slot.audio,error:''});
        status('online');report();
       }
       observe();
      });
     }
     observe();
     socket=connection(element,url,mode,latency,auth=>{if(request===serial)failed(auth);},stats=>{
      slot.info=label+' · '+stats;report();
     },available=>{
      slot.audio=available;
      if(current===index&&slot.ready)setView(old=>({...old,audio:available}));
     });
    }catch(error){if(request===serial)failed(/Sai mật khẩu|từ chối xác thực|thu hồi quyền Cloud/.test(String(error)));}
   }
   watchdog=window.setInterval(()=>{
    if(!search&&(!visible.current||document.hidden)&&deadline){deadline=Date.now()+frameTimeout;return;}
    if(deadline&&Date.now()>deadline)failed();
   },500);
   if(warm)element.muted=true;
   void attempt();
  }
  ctl.current=target=>{
   if(desired===target)return;
   desired=target;
   if(authBlocked)return;
   clearTimeout(retry);setRetryExhausted(false);
   if(next!==undefined){close(next);next=undefined;}
   if(audioResult){finishAudio(false);setView(old=>({...old,audioSeeking:false}));}
   if(slots[current]?.ready){
    if(slots[current]?.quality===target){setView(old=>({...old,switching:false,error:''}));return;}
    next=current===0?1:0;
    setView(old=>({...old,switching:true,error:''}));
    open(next,target,true);
   }else if(slots[current]?.quality!==target)open(current,target,false);
  };
  listen.current=done=>{
   const active=slots[current];
   if(!active?.ready){done(false);return;}
   if(active.audio){done(true);return;}
   if(next!==undefined||audioResult){done(false);return;}
   const search:{quality:Quality;variant:number;mode:'webrtc'|'mse'}[]=[];
   if(!active.info.startsWith('MSE'))search.push({quality:active.quality,variant:active.variant,mode:'mse'});
   const alternate=active.quality==='hd'?'sd':'hd';
   search.push({quality:alternate,variant:0,mode:'webrtc'},{quality:alternate,variant:0,mode:'mse'});
   audioResult=done;next=current===0?1:0;
   setView(old=>({...old,audioSeeking:true}));
   open(next,active.quality,true,search);
  };
  restart.current=()=>{
   if(authBlocked||performance.now()-manualAt<1500)return;
   manualAt=performance.now();
   clearTimeout(retry);count=0;
   if(next!==undefined){close(next);next=undefined;}
   finishAudio(false);
   setRecovering(true);setRetryExhausted(false);status('pending');transport('');
   setView(old=>({...old,switching:false,audio:false,audioSeeking:false,error:''}));
   open(current,desired,false);
  };
  status('pending');setRecovering(false);setRetryExhausted(false);
  setView({index:0,quality:desired,variant:0,switching:false,audio:false,error:''});
  open(0,desired,false);
  return ()=>{
   disposed=true;audioResult=undefined;clearTimeout(retry);close(0);close(1);ctl.current=()=>{};listen.current=done=>done(false);restart.current=undefined;status('pending');
  };
 },[id,key,enabled,latency,first,second,visible,status,transport]);
 useEffect(()=>ctl.current(quality),[quality]);
 return {...view,refresh,recovering,retryExhausted,listen:(done:(available:boolean)=>void)=>listen.current(done)};
}
