import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {createServer} from 'node:http';

export const regions={auto:'mcp.imoulife.com',sg:'mcp-sg.imoulife.com',fk:'mcp-fk.imoulife.com',vg:'mcp-vg.imoulife.com'} as const;
export type Region=keyof typeof regions;
type Fetch=typeof fetch;
export type Token={access:string;refresh:string;expires:number};
export type AuthServer={resource:string;authorization:string;token:string;registration:string;revocation?:string;scope:string};
export class ImouError extends Error{
 constructor(readonly kind:'network'|'auth'|'permission'|'rate'|'blocked'|'session'|'invalid'|'cancel',message:string,readonly retry=60_000){super(message);}
}
const official=new Set<string>(Object.values(regions));
const protocol='2025-06-18';
export const record=(input:unknown):Record<string,unknown>=>input&&typeof input==='object'&&!Array.isArray(input)?input as Record<string,unknown>:{};
export const field=(value:unknown,max:number)=>typeof value==='string'&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)?value.trim():'';
function secret(value:unknown,max=8192){return field(value,max);}
function link(value:unknown){
 let url:URL;
 try{url=new URL(field(value,2048));}catch{throw new ImouError('invalid','Imou trả về địa chỉ OAuth không hợp lệ.');}
 if(url.protocol!=='https:'||!official.has(url.hostname)||url.port||url.username||url.password||url.hash)
  throw new ImouError('blocked','Địa chỉ xác thực không thuộc máy chủ IMOU MCP đã xác minh.');
 return url;
}
function onHost(value:unknown,host:string){
 const url=link(value);
 if(url.hostname!==host||url.search)throw new ImouError('blocked','Máy chủ xác thực không khớp vùng IMOU.');
 return url.href;
}
export async function request(send:Fetch,endpoint:string,init:RequestInit={},signal?:AbortSignal){
 link(endpoint);
 const deadline=AbortSignal.timeout(12_000);
 let response:Response;
 try{response=await send(endpoint,{...init,redirect:'error',signal:signal?AbortSignal.any([signal,deadline]):deadline});}
 catch{throw signal?.aborted?new ImouError('cancel','Đã hủy thao tác.'):new ImouError('network','Không kết nối được máy chủ Imou hoặc đã hết thời gian chờ.');}
 if(response.status===429){
  const retry=response.headers.get('retry-after')||'',seconds=Number(retry),fromDate=Date.parse(retry)-Date.now();
  const wait=Math.max(15000,Math.min(900000,(Number.isFinite(seconds)&&seconds>0?seconds*1000:fromDate)||60000));
  await response.body?.cancel().catch(()=>{});
  throw new ImouError('rate','Imou đang giới hạn tần suất. Hãy thử lại sau.',wait);
 }
 return response;
}
export function limitedResponse(response:Response,max=1_048_576){
 if(!response.body)return response;
 let bytes=0;
 const limited=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(data,controller){
  bytes+=data.byteLength;
  if(bytes>max)controller.error(new ImouError('invalid','Phản hồi Imou vượt giới hạn dữ liệu.'));
  else controller.enqueue(data);
 }}));
 return new Response(limited,{status:response.status,statusText:response.statusText,headers:response.headers});
}
async function data(r:Response){try{return record(await limitedResponse(r,64000).json());}catch{throw new ImouError('invalid','Imou trả về phản hồi không hợp lệ.');}}

export async function discoverImou(region:Region,send:Fetch=fetch,signal?:AbortSignal):Promise<AuthServer>{
 if(!Object.hasOwn(regions,region))throw new ImouError('invalid','Vùng IMOU không hợp lệ.');
 const host=regions[region],initial='https://'+host+'/mcp';
 const response=await request(send,initial,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({
  jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:protocol,capabilities:{},clientInfo:{name:'Manager Camera AI All In One FIRE',version:'1.2.3'}},
 })},signal);
 const challenge=response.headers.get('www-authenticate')||'';
 await response.body?.cancel().catch(()=>{});
 if(response.status!==401)throw new ImouError('blocked','Máy chủ IMOU chưa công bố OAuth cho kết nối này.');
 const meta=challenge.match(/resource_metadata="([^"]+)"/i)?.[1]||'https://'+host+'/.well-known/oauth-protected-resource/mcp';
 const location=link(meta);
 if(location.pathname!=='/.well-known/oauth-protected-resource/mcp'||location.search||region!=='auto'&&location.hostname!==host)
  throw new ImouError('blocked','Địa chỉ khám phá OAuth không khớp máy chủ IMOU đã chọn.');
 const r=await request(send,location.href,{},signal);
 if(!r.ok)throw new ImouError('blocked','Không đọc được thông tin vùng IMOU MCP.');
 const protectedData=await data(r),resource=onHost(protectedData.resource,location.hostname);
 if(new URL(resource).pathname!=='/mcp')throw new ImouError('blocked','Phạm vi máy chủ MCP không phù hợp.');
 const issuer=onHost((Array.isArray(protectedData.authorization_servers)?protectedData.authorization_servers:[])[0],location.hostname);
 if(new URL(issuer).pathname!=='/')throw new ImouError('blocked','Nhà phát hành OAuth không khớp.');
 const grant=await request(send,new URL('/.well-known/oauth-authorization-server',issuer).href,{},signal);
 if(!grant.ok)throw new ImouError('blocked','Không đọc được OAuth Discovery của Imou.');
 const desc=await data(grant);
 if(onHost(desc.issuer,location.hostname)!==issuer||
  !Array.isArray(desc.code_challenge_methods_supported)||!desc.code_challenge_methods_supported.includes('S256')||
  !Array.isArray(desc.token_endpoint_auth_methods_supported)||!desc.token_endpoint_auth_methods_supported.includes('none')||
  !desc.registration_endpoint)throw new ImouError('blocked','Máy chủ chưa cấp đăng ký công khai có PKCE S256.');
 const scopes=Array.isArray(protectedData.scopes_supported)?protectedData.scopes_supported:[];
 if(!scopes.includes('mcp.tools'))throw new ImouError('blocked','Máy chủ chưa công bố quyền mcp.tools.');
 return {resource,authorization:onHost(desc.authorization_endpoint,location.hostname),token:onHost(desc.token_endpoint,location.hostname),
  registration:onHost(desc.registration_endpoint,location.hostname),revocation:desc.revocation_endpoint?onHost(desc.revocation_endpoint,location.hostname):undefined,
  scope:scopes.includes('offline_access')?'mcp.tools offline_access':'mcp.tools'};
}

export function parseToken(input:unknown,prior='',now=Date.now()):Token{
 const raw=record(input);
 if(raw.error)throw new ImouError('auth','Phiên Imou đã hết hiệu lực. Hãy đăng nhập lại.');
 const access=secret(raw.access_token),refresh=secret(raw.refresh_token)||prior,seconds=Number(raw.expires_in);
 if(!access||String(raw.token_type).toLowerCase()!=='bearer'||!Number.isFinite(seconds)||seconds<=0)
  throw new ImouError('invalid','Máy chủ IMOU chưa cấp token phù hợp.');
 return {access,refresh,expires:now+Math.min(seconds,2678400)*1000};
}
export async function exchangeImou(desc:AuthServer,params:Record<string,string>,send:Fetch=fetch,signal?:AbortSignal,prior=''){
 const r=await request(send,desc.token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params)},signal);
 if(!r.ok){await r.body?.cancel().catch(()=>{});throw new ImouError(r.status>=500?'network':'auth',r.status>=500?'Máy chủ Imou chưa phản hồi được việc cấp token.':'Imou đã từ chối hoặc thu hồi phiên. Hãy đăng nhập lại.');}
 return parseToken(await data(r),prior);
}
export function pkce(verifier=randomBytes(48).toString('base64url')){
 return {verifier,challenge:createHash('sha256').update(verifier).digest('base64url')};
}

function callback(signal:AbortSignal){
 return new Promise<{redirect:string;state:string;code:Promise<string>;close:()=>void}>((resolve,reject)=>{
  const state=randomBytes(32).toString('base64url');
  let approve:(code:string)=>void,deny:(e:Error)=>void,host='';
  const code=new Promise<string>((ok,no)=>{approve=ok;deny=no;});
  void code.catch(()=>{});
  const server=createServer((req,res)=>{
   if(req.method!=='GET'||req.headers.host!==host||req.socket.remoteAddress!=='127.0.0.1'){
    res.writeHead(404);res.end();return;
   }
   let url:URL;
   try{url=new URL(req.url||'','http://'+host);}catch{res.writeHead(400);res.end();return;}
   const received=Buffer.from(url.searchParams.get('state')||''),expected=Buffer.from(state);
   if(url.pathname!=='/imou-mcp/callback'||url.origin!=='http://'+host||received.length!==expected.length||!timingSafeEqual(received,expected)){
    res.writeHead(400);res.end('Invalid authorization response.');return;
   }
   const secretCode=secret(url.searchParams.get('code'),4096);
   if(url.searchParams.has('error')||!secretCode){deny(new ImouError('auth','Imou chưa cấp quyền cho FIRE.'));res.writeHead(400);res.end('Authorization was not granted.');return;}
   res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'"});
   res.end('Đã nhận phản hồi IMOU. Hãy quay lại ứng dụng FIRE.');approve(secretCode);
  });
  const cancel=()=>{const error=new ImouError('cancel','Đã hủy hoặc quá thời gian đăng nhập IMOU.');deny(error);reject(error);close();};
  const close=()=>{signal.removeEventListener('abort',cancel);server.close();server.closeAllConnections();};
  if(signal.aborted){cancel();return;}
  signal.addEventListener('abort',cancel,{once:true});
  server.once('error',()=>{close();reject(new ImouError('blocked','Windows chưa mở được callback OAuth trên localhost.'));});
  server.requestTimeout=16000;
  server.listen(0,'127.0.0.1',()=>{
   const address=server.address();
   if(!address||typeof address==='string'){cancel();return;}
   host='127.0.0.1:'+address.port;
   resolve({redirect:'http://'+host+'/imou-mcp/callback',state,code,close});
  });
 });
}

export async function loginImou(region:Region,open:(url:string)=>Promise<void>,send:Fetch,signal:AbortSignal){
 const desc=await discoverImou(region,send,signal),listener=await callback(signal);
 try{
  const registered=await request(send,desc.registration,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
   client_name:'Manager Camera AI All In One FIRE',redirect_uris:[listener.redirect],grant_types:['authorization_code','refresh_token'],
   response_types:['code'],token_endpoint_auth_method:'none',scope:desc.scope,
  })},signal);
  if(!registered.ok){await registered.body?.cancel().catch(()=>{});throw new ImouError('blocked','IMOU chưa chấp nhận đăng ký client FIRE cho vùng đã chọn.');}
  const registration=await data(registered),clientId=secret(registration.client_id,512);
  if(!clientId||!Array.isArray(registration.redirect_uris)||!registration.redirect_uris.includes(listener.redirect)||registration.token_endpoint_auth_method!=='none')
   throw new ImouError('blocked','Đăng ký Imou trả về callback hoặc kiểu xác thực khác cấu hình FIRE.');
  const {verifier,challenge}=pkce(),url=new URL(desc.authorization);
  url.search=new URLSearchParams({response_type:'code',client_id:clientId,redirect_uri:listener.redirect,scope:desc.scope,state:listener.state,
   code_challenge:challenge,code_challenge_method:'S256',resource:desc.resource}).toString();
  await open(url.href);
  const token=await exchangeImou(desc,{grant_type:'authorization_code',client_id:clientId,redirect_uri:listener.redirect,code:await listener.code,
   code_verifier:verifier,resource:desc.resource},send,signal);
  return {desc,clientId,token,region};
 }finally{listener.close();}
}
