
const {createServer}=require('node:net');
function packet(seq,stamp,pt=0,channel=0){
 const data=Buffer.alloc(4+12+160,0xff);data[0]=0x24;data[1]=channel;data.writeUInt16BE(172,2);
 data[4]=0x80;data[5]=pt;data.writeUInt16BE(seq%65536,6);data.writeUInt32BE(stamp>>>0,8);data.writeUInt32BE(0x12abcd34,12);
 return data;
}
async function talkFixture(){
 let incoming=0,offered=0;
 const server=createServer(socket=>{
  let pending=Buffer.alloc(0),audioChannel=0,backChannel=2,period,seq=1;
  socket.on('error',()=>{});socket.on('close',()=>clearInterval(period));
  const sdp=enabled=>['v=0','o=- 0 0 IN IP4 127.0.0.1','s=FIRE RTSP audio test','c=IN IP4 127.0.0.1','t=0 0','a=control:*',
   'm=audio 0 RTP/AVP 0','a=rtpmap:0 PCMU/8000','a=recvonly','a=control:track1',
   ...(enabled?['m=audio 0 RTP/AVP 8','a=rtpmap:8 PCMA/8000','a=sendonly','a=control:track2']:[]),''].join('\r\n');
  socket.on('data',chunk=>{
   pending=Buffer.concat([pending,chunk]);
   while(pending.length){
    if(pending[0]===0x24){
     if(pending.length<4)break;
     const size=pending.readUInt16BE(2);
     if(pending.length<size+4)break;
     if(pending[1]===backChannel&&size>=13&&(pending[5]&0x7f)===8)incoming++;
     pending=pending.subarray(4+size);continue;
    }
    const end=pending.indexOf('\r\n\r\n');
    if(end<0)break;
    const raw=pending.subarray(0,end).toString('utf8'),bodyLength=Number(/\r\nContent-Length:\s*(\d+)/i.exec(raw)?.[1]||0);
    if(pending.length<end+4+bodyLength)break;
    pending=pending.subarray(end+4+bodyLength);
    const [method,path]=raw.split(' '),cseq=/\r\nCSeq:\s*(\d+)/i.exec(raw)?.[1]||'1';
    const respond=(headers={},response='')=>socket.write('RTSP/1.0 200 OK\r\nCSeq: '+cseq+'\r\n'+Object.entries(headers)
      .map(([key,value])=>key+': '+value+'\r\n').join('')+(response?'Content-Length: '+Buffer.byteLength(response)+'\r\n':'')+'\r\n'+response);
    if(method==='DESCRIBE'){
     const back=raw.includes('www.onvif.org/ver20/backchannel');if(back)offered++;
     respond({'Content-Type':'application/sdp','Content-Base':'rtsp://127.0.0.1:'+server.address().port+'/talk/'},sdp(back));
    }else if(method==='SETUP'){
     const request=/\r\nTransport:\s*([^\r\n]+)/i.exec(raw)?.[1]||'RTP/AVP/TCP;unicast;interleaved=0-1';
     const first=Number(/interleaved=(\d+)/i.exec(request)?.[1]||0);
     if(path.includes('track2'))backChannel=first;else audioChannel=first;
     respond({Session:'LOCALFIRE;timeout=60',Transport:request});
    }else if(method==='PLAY'){
     respond({Session:'LOCALFIRE'});
     if(!period)period=setInterval(()=>{if(!socket.destroyed)socket.write(packet(seq,seq++*160,0,audioChannel));},20);
    }else if(method==='OPTIONS')respond({Public:'OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN, GET_PARAMETER'});
    else respond({Session:'LOCALFIRE'});
   }
  });
 });
 const sockets=new Set();server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 return {port:server.address().port,received:()=>incoming,offered:()=>offered,
  close:async()=>{for(const s of sockets)s.destroy();await new Promise(ok=>server.close(ok));}};
}
module.exports={talkFixture};
