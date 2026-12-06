const { test } = require('node:test');
const assert = require('node:assert/strict');
const { privateIP, cameraInput, streamURL, scheduled } = require('../dist/main/model.js');
const { managedClip } = require('../dist/main/recorder.js');
const { mkdtemp, mkdir, writeFile, realpath, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');

const camera = {id:'',name:'Kênh kho',ip:'192.168.10.25',model:'',username:'admin',password:'a@b:#/&',
  rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',protocol:'rtsp',source:'nvr',channel:4,mainPath:'',subPath:'',mode:'always',start:'18:00',end:'06:00'};
test('LAN-only IPv4 and credential-safe camera URLs', ()=>{
  assert.equal(privateIP('10.0.10.1'),true);
  assert.equal(privateIP('172.31.1.2'),true);
  assert.equal(privateIP('172.32.1.2'),false);
  assert.throws(()=>cameraInput({...camera,ip:'203.0.113.1'}),/LAN/);
  assert.throws(()=>cameraInput({...camera,subPath:'/bad#backdoor'}),/đường dẫn/i);
  assert.throws(()=>cameraInput({...camera,rtspPort:65536}),/RTSP/);
  const url=new URL(streamURL(cameraInput(camera),'sd'));
  assert.equal(decodeURIComponent(url.password),camera.password);
  assert.equal(url.searchParams.get('channel'),'4');
  assert.equal(url.searchParams.get('subtype'),'1');
  assert.equal(new URL(streamURL({...camera,mainPath:'/custom/main'},'hd')).pathname,'/custom/main');
});
test('recording schedule covers midnight and local time',()=>{
  const when=(h,m)=>new Date(2026,11,2,h,m);
  assert.equal(scheduled(camera,when(18,0)),true);
  assert.equal(scheduled(camera,when(3,0)),true);
  assert.equal(scheduled(camera,when(6,0)),false);
  assert.equal(scheduled({...camera,start:'12:00',end:'12:30'},when(12,20)),true);
  assert.equal(scheduled({...camera,start:'12:00',end:'12:30'},when(13,20)),false);
});
test('clip policy rejects arbitrary, foreign and unmanaged paths',async()=>{
  const scratch=await mkdtemp(join(tmpdir(),'FIRE-unit-'));
  try{
    const root=join(await realpath(scratch),'IMOU-FIRE-Recordings');
    await mkdir(root);
    const clip=join(root,randomUUID()+'_00000000.mp4'), foreign=join(scratch,randomUUID()+'_00000000.mp4'), arbitrary=join(root,'personal.mp4');
    for(const path of [clip,foreign,arbitrary]) await writeFile(path,'x');
    assert.equal((await managedClip({root,path:clip})).size,1);
    await assert.rejects(()=>managedClip({root,path:foreign}));
    await assert.rejects(()=>managedClip({root,path:arbitrary}));
  }finally {await rm(scratch,{recursive:true});}
});
