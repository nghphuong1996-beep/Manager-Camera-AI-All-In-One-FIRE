const {test,mock}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
const {get}=require('node:http');
require('./fixture-vault.cjs');
const {ImouMcp,parseChannels,toolArguments,toolData}=require('../dist/main/imou122');
const {discoverImou,pkce}=require('../dist/main/imou-oauth122');
const {overlaps,tailscaleSummary,remoteDiagnostics}=require('../dist/main/vpn122');
const {clipDetection}=require('../dist/main/ai-worker');
const media=require('../dist/main/media');

const server='https://mcp-sg.imoulife.com',resource=server+'/mcp';
const discovery=server+'/.well-known/oauth-protected-resource/mcp';
const deviceTool={name:'imou_device_list',inputSchema:{type:'object',properties:{page:{type:'integer'}}}};
const motionTool={name:'imou_motion_detection_enabled_get',inputSchema:{type:'object',properties:{deviceId:{type:'string'},channelId:{type:'integer'}},required:['deviceId','channelId']}};
const devices={list:[{deviceId:'SAFEFIXTURE0123', deviceName:'Fixture',channels:[{channelId:0,channelName:'A',online:true},{channelId:'1',channelName:'B'}]}]};
const json=(body,status=200)=>Response.json(body,{status});
const fetchLocal=address=>new Promise((resolve,reject)=>{
 const request=get(address,r=>{r.resume();r.once('end',()=>resolve(r.statusCode));});
 request.once('error',reject);
});
const {encryptString,decryptString,isEncryptionAvailable}=require('./fixture-vault.cjs');

test('MCP discovery refuses external metadata and requests PKCE only from the expected vendor',async()=>{
 await assert.rejects(discoverImou('sg',async()=>new Response('',{status:401,headers:{'www-authenticate':'Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"'}})),/không thuộc/);
 const verifier='dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
 assert.equal(pkce(verifier).challenge,'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});
test('native SDK flow verifies state, exchanges PKCE, stores ciphertext and keeps two MCP channels distinct',async()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT,secret BLOB)');
 const seen=[],vault={encryptString,decryptString,isEncryptionAvailable};
 let registration,challenge,access='fixture-permission-bearer',refreshes=0;
 const send=async(input,init)=>{
  const path=new URL(input).pathname;
  const headers=new Headers(init.headers);
  assert.equal(init.redirect,'error');
  seen.push(path);
  if(path===new URL(discovery).pathname)return json({resource,authorization_servers:[server+'/'],scopes_supported:['mcp.tools','offline_access']});
  if(path==='/.well-known/oauth-authorization-server')return json({issuer:server+'/',authorization_endpoint:server+'/oauth/authorize',
   token_endpoint:server+'/oauth/token',registration_endpoint:server+'/oauth/register',
   code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none']});
  if(path==='/oauth/register'){
   registration=JSON.parse(init.body);
   assert.equal(registration.token_endpoint_auth_method,'none');
   return json({client_id:'fixture-only-client',redirect_uris:registration.redirect_uris,token_endpoint_auth_method:'none'},201);
  }
  if(path==='/oauth/token'){
   if(init.body.get('grant_type')==='refresh_token'){
    assert.equal(init.body.get('refresh_token'),'fixture-refresh-token');
    refreshes++;
    access='fixture-renewed-bearer';
    return json({access_token:access,token_type:'Bearer',expires_in:3600});
   }
   assert.equal(init.body.get('grant_type'),'authorization_code');
   assert.equal(init.body.get('resource'),resource);
   assert.equal(init.body.get('code'),'fixture-authorization-code');
   assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'),challenge);
   return json({access_token:'fixture-permission-bearer',refresh_token:'fixture-refresh-token',token_type:'Bearer',expires_in:3600});
  }
  if(path==='/mcp'&&!headers.has('Authorization'))return new Response(null,{status:401,headers:{'www-authenticate':'Bearer resource_metadata="'+discovery+'"'}});
  assert.equal(path,'/mcp');assert.equal(headers.get('Authorization'),'Bearer '+access);
  if(init.method==='DELETE')return new Response(null,{status:204});
  const call=JSON.parse(init.body);
  if(call.method==='initialize')return json({jsonrpc:'2.0',id:call.id,result:{protocolVersion:call.params.protocolVersion,serverInfo:{name:'MCP test fixture',version:'1'},capabilities:{tools:{}}}});
  if(call.method==='notifications/initialized')return new Response(null,{status:202});
  if(call.method==='tools/list')return json({jsonrpc:'2.0',id:call.id,result:{tools:[deviceTool,motionTool]}});
  if(call.method==='tools/call'){
   const action=call.params.name;
   let data;
   if(action===deviceTool.name)data=devices;
   else if(action===motionTool.name){assert.deepEqual(call.params.arguments,{deviceId:'SAFEFIXTURE0123',channelId:0});data={enabled:true};}
   else assert.fail(action);
   return json({jsonrpc:'2.0',id:call.id,result:{content:[{type:'text',text:JSON.stringify(data)}]}});
  }
  assert.fail(call.method);
 };
 const browser=async raw=>{
  const link=new URL(raw);
  assert.equal(link.origin,server);assert.equal(link.pathname,'/oauth/authorize');
  const params=link.searchParams;
  challenge=params.get('code_challenge');
  assert.equal(params.get('code_challenge_method'),'S256');
  const redirect=new URL(params.get('redirect_uri'));
  assert.equal(redirect.hostname,'127.0.0.1');
  assert.equal(redirect.href,registration.redirect_uris[0]);
  redirect.searchParams.set('code','fixture-authorization-code');
  redirect.searchParams.set('state','incorrect');
  assert.equal(await fetchLocal(redirect),400);
  redirect.searchParams.set('state',params.get('state'));
  assert.equal(await fetchLocal(redirect),200);
 };
 let mcp=new ImouMcp(db,vault,browser,send);
 try{
  const status=await mcp.login('auto');
  assert.equal(status.status,'connected');assert.equal(status.region,'sg');
  assert.equal(status.channels.length,2);assert.notEqual(status.channels[0].id,status.channels[1].id);
  assert.ok(!JSON.stringify(status).includes('fixture-permission-bearer'));assert.ok(!JSON.stringify(status).includes('SAFEFIXTURE0123'));
  const row=db.prepare("SELECT data,secret FROM fire_settings WHERE key='imouSession122'").get();
  assert.equal(row.data,'{"region":"sg"}');assert.ok(!Buffer.from(row.secret).includes('fixture-permission-bearer'));
  const id=status.channels[0].id;
  assert.deepEqual(await mcp.inspect(id,'motion'),{enabled:true});
  mcp.saveChannels([{id,name:'Đã thêm',location:'site'}],site=>site==='site');
  assert.throws(()=>mcp.bind(id,'lan-1',{serial:'BAD-SERIAL',channel:1,single:true}),/serial/);
  assert.throws(()=>mcp.bind(id,'lan-1',{serial:'SAFEFIXTURE0123',channel:1,single:false}),/cùng kênh/);
  assert.equal(mcp.bind(id,'lan-1',{serial:'SAFEFIXTURE0123',channel:1,single:true}).channels[0].cameraId,'lan-1');
  await mcp.stop();
  const expired=JSON.parse(decryptString(Buffer.from(row.secret)));
  expired.token.expires=0;
  db.prepare("UPDATE fire_settings SET secret=? WHERE key='imouSession122'").run(encryptString(JSON.stringify(expired)));
  mcp=new ImouMcp(db,vault,async()=>assert.fail('A refresh must not open the browser'),send);
  await mcp.restore();
  assert.equal(refreshes,1);
  assert.equal(mcp.status().status,'connected');
  assert.equal(mcp.status().channels[0].cameraId,'lan-1');
  assert.equal((await mcp.logout()).channels.length,0);
  assert.equal(db.prepare("SELECT count(*) n FROM fire_settings").get().n,0);
 }finally{await mcp.stop();db.close();}
});
test('MCP channel identity never folds channels and fails closed for unknown required parameters',()=>{
 const rows=parseChannels(devices,new URL(server).host);
 assert.deepEqual(rows.map(row=>row.channel),[0,1]);
 assert.notEqual(rows[0].id,parseChannels(devices,'mcp-fk.imoulife.com')[0].id);
 assert.throws(()=>toolArguments({inputSchema:{type:'object',properties:{apiKey:{type:'string'}},required:['apiKey']}},'devices'),/tham số/);
 assert.deepEqual(toolData({content:[{type:'text',text:'{"result":{"events":[]}}'}]}),{events:[]});
});
test('remote diagnosis keeps evidence per TCP port and refuses external targets and bad CIDR',async()=>{
 const tcp=mock.method(media,'checkTcp',async(_ip,port)=>port===554?'open':'closed');
 try{
  await assert.rejects(remoteDiagnostics('203.0.113.30',554,80),/IPv4 LAN/);
  await assert.rejects(remoteDiagnostics('192.168.50.20',554,80,'192.168.50.0/999'),/CIDR/);
  assert.equal(tcp.mock.callCount(),0);
  const result=await remoteDiagnostics('192.168.50.20',554,80,'192.168.50.0/24');
  assert.equal(result.targetInRemote,true);
  assert.equal(result.rtsp.tcp,'open');assert.equal(result.onvif.tcp,'closed');
  assert.equal(tcp.mock.callCount(),2);
  await remoteDiagnostics('192.168.50.20',554,554,'192.168.51.0/24');
  assert.equal(tcp.mock.callCount(),3);
  assert.equal(overlaps('192.168.1.28/24','192.168.1.128/25'),true);
  assert.equal(overlaps('192.168.1.28/24','192.168.2.128/25'),false);
 }finally{tcp.mock.restore();}
});
test('Tailscale direct and DERP labels require active peer; primary routes exclude mere AllowedIPs',()=>{
 const data=tailscaleSummary({BackendState:'Running',Peer:{
  a:{HostName:'a',Online:true,Active:true,CurAddr:'fixture',Relay:'test',PrimaryRoutes:['192.168.50.0/24'],AllowedIPs:['192.168.0.0/16']},
  b:{HostName:'b',Online:true,Active:true,Relay:'test'},c:{HostName:'c',Online:false,Active:false,Relay:'test'},
 }});
 assert.deepEqual(data.peers.map(p=>p.path),['direct','relay','unknown']);
 assert.deepEqual(data.peers[0].primaryRoutes,['192.168.50.0/24']);
});
test('clipped edge detections use visible area only and discard invalid model geometry',()=>{
 const b=clipDetection(.125,.875,.5,.5);
 assert.deepEqual(b,{x:0,y:.625,w:.375,h:.375});
 assert.equal(clipDetection(NaN,0,1,1),undefined);
 assert.equal(clipDetection(.5,.5,-1,1),undefined);
});


test('local corroboration requires distinct timestamps, matching pose, movement and valid tracks',()=>{
 const {LocalVerificationHistory}=require('../dist/main/verification123');
 const judge=new LocalVerificationHistory();
 const box={label:'person',score:.89,x:.21,y:.32,w:.18,h:.33};
 const track={id:'a',box};
 judge.update(1000,[track],[box],{box,quality:.9,tilt:10});
 judge.update(1000,[track],[box],{box,quality:.9,tilt:10});
 judge.update(1600,[track],[box],{box,quality:.9,tilt:10});
 assert.equal(judge.person('a',box,1600),undefined);
 const moved={...box,x:.27};
 judge.update(2200,[{id:'a',box:moved}],[moved],{box:moved,quality:.88,tilt:12});
 assert.equal(judge.person('a',moved,2200).method,'pose');
 assert.equal(judge.person('other-lens',moved,2200),undefined);
 assert.equal(judge.person('a',moved,5301),undefined);
 judge.clear();assert.equal(judge.person('a',moved,2200),undefined);
});
test('three consistent object frames are required and stale evidence is discarded',()=>{
 const {LocalVerificationHistory}=require('../dist/main/verification123');
 const judge=new LocalVerificationHistory(),frame={label:'motorcycle',score:.84,x:.1,y:.2,w:.16,h:.12};
 judge.update(1000,[],[frame]);
 judge.update(1600,[],[frame]);
 assert.equal(judge.object(frame,1600),undefined);
 judge.update(2200,[],[frame]);
 assert.equal(judge.object(frame,2200).frames,3);
 judge.update(10000,[],[frame]);
 assert.equal(judge.object(frame,10000),undefined);
});
