import { createSocket } from 'node:dgram';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { XMLParser } from 'fast-xml-parser';
import { CameraInput, privateIP, Quality } from './model';

const parser = new XMLParser({ removeNSPrefix: true, parseTagValue: false, trimValues: true, processEntities: { enabled: true, maxEntitySize: 256, maxTotalExpansions: 1200, maxExpandedLength: 65536 }, ignoreAttributes: false });
type Xml = Record<string, any>;
function xml(value: string): Xml {
  if (value.length > 1_000_000 || /<!DOCTYPE|<!ENTITY/i.test(value)) throw Error('Phản hồi ONVIF không hợp lệ.');
  return parser.parse(value);
}
const asArray = <T>(v: T | T[] | undefined) => v === undefined ? [] : Array.isArray(v) ? v : [v];
const ipNum = (ip: string) => ip.split('.').reduce((n, k) => (n << 8) | Number(k), 0);
export const escape = (text: string) => text.replace(/[<>&"']/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]!));
export function lan() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) => (entries || [])
    .filter(entry => entry.family === 'IPv4' && !entry.internal && privateIP(entry.address))
    .map(entry => ({
      name, address: entry.address, mask: entry.netmask,
      cidr: [24,16,8,0].map(shift => ((ipNum(entry.address) & ipNum(entry.netmask)) >>> shift) & 255).join('.') + '/' + entry.netmask.split('.').reduce((n, x) => n + Number(x).toString(2).replace(/0/g, '').length, 0)
    })));
}
export type Found = { ip: string; port: number; path: string; model: string };
export async function discover(address: string): Promise<Found[]> {
  const adapter = lan().find(item => item.address === address);
  if (!adapter) throw Error('Card mạng LAN đã ngắt hoặc địa chỉ đã thay đổi.');
  const sock = createSocket('udp4'), found = new Map<string, Found>();
  const id = 'urn:uuid:' + randomUUID();
  const probe = '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing" xmlns:d="http://schemas.xmlsoap.org/ws/2005/04/discovery" xmlns:dn="http://www.onvif.org/ver10/network/wsdl"><s:Header><a:MessageID>' + id + '</a:MessageID><a:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</a:To><a:Action>http://schemas.xmlsoap.org/ws/2005/04/discovery/Probe</a:Action></s:Header><s:Body><d:Probe><d:Types>dn:NetworkVideoTransmitter</d:Types></d:Probe></s:Body></s:Envelope>';
  return new Promise((resolve, reject) => {
    let finished = false;
    const timer = setTimeout(() => finish(), 3000);
    function finish(error?: Error) {
      if (finished) return;
      finished = true; clearTimeout(timer);
      try { sock.close(); } catch { /* Already closed. */ }
      if (error) reject(Error('Không gửi được truy vấn ONVIF trên card mạng đã chọn.'));
      else resolve([...found.values()].sort((a,b) => a.ip.localeCompare(b.ip, undefined, {numeric:true})));
    }
    sock.on('error', finish);
    sock.on('message', (data, remote) => {
      if (!privateIP(remote.address) || (ipNum(remote.address) & ipNum(adapter.mask)) !== (ipNum(address) & ipNum(adapter.mask))) return;
      try {
        const envelope = xml(data.toString()).Envelope;
        if (envelope?.Header?.RelatesTo && envelope.Header.RelatesTo !== id) return;
        for (const match of asArray<Xml>(envelope?.Body?.ProbeMatches?.ProbeMatch)) {
          for (const value of String(match.XAddrs || '').split(/\s+/).filter(Boolean)) {
            const url = new URL(value);
            if (url.hostname !== remote.address || !['http:','https:'].includes(url.protocol) || url.username || url.password) continue;
            // Keep the HTTP transport explicit; HTTPS discovery still leaves manual entry available.
            if (url.protocol !== 'http:') continue;
            const scope = String(match.Scopes || '').split(/\s+/).find(s => s.includes('/hardware/'));
            const model = scope ? decodeURIComponent(scope.split('/hardware/')[1]) : '';
            found.set(remote.address, { ip: remote.address, port: Number(url.port || 80), path: url.pathname + url.search, model });
          }
        }
      } catch { /* Ignore unrelated or malformed datagrams. */ }
    });
    sock.bind(0, address, () => {
      try {
        sock.setMulticastInterface(address);
        sock.setMulticastTTL(1);
        sock.send(probe, 3702, '239.255.255.250', error => { if (error) finish(error); });
      } catch (error) { finish(error as Error); }
    });
  });
}
const dev = 'http://www.onvif.org/ver10/device/wsdl';
const media = 'http://www.onvif.org/ver10/media/wsdl';
const media2 = 'http://www.onvif.org/ver20/media/wsdl';
export const ptz = 'http://www.onvif.org/ver20/ptz/wsdl';
const events = 'http://www.onvif.org/ver10/events/wsdl';
const addressNs = 'http://www.w3.org/2005/08/addressing';
const schema = 'http://www.onvif.org/ver10/schema';
export type Service = { url: URL; reference?: string };
type Profile = {token:string;pixels:number;ptz:boolean;sourceId:string;width:number;height:number;name:string;encoderToken?:string;ptzToken:string;nodeToken:string;audioIn:boolean;audioOut:boolean;media2?:boolean};
export type VideoSource={id:string;name:string;profiles:number;ptz:boolean;width:number;height:number};
export type Device = { media:Service; profiles:Profile[]; sources:VideoSource[]; ptz?:Service; events?:Service; media2?:Service; discovery?:{services:boolean;capabilities:boolean} };
function service(raw: unknown, fallback: URL): Service | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return;
  let url:URL;
  try{url=new URL(raw,fallback);}catch{return;}
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('Địa chỉ dịch vụ ONVIF không hợp lệ.');
  url.hostname = fallback.hostname;
  return { url };
}
function httpAuth(challenge: string, endpoint: URL, camera: CameraInput, body: string) {
  if (/^Basic\b/i.test(challenge)) return 'Basic ' + Buffer.from(camera.username + ':' + camera.password).toString('base64');
  if (!/^Digest\b/i.test(challenge)) return '';
  const args: Record<string,string> = {};
  for (const m of challenge.matchAll(/([a-z0-9-]+)=(?:"([^"]*)"|([^,\s]+))/gi)) args[m[1].toLowerCase()] = m[2] ?? m[3];
  const algorithm = args.algorithm || 'MD5';
  if (!/^(MD5|SHA-256)(-sess)?$/i.test(algorithm) || !args.nonce || !args.realm) return '';
  const hash = (value: string) => createHash(algorithm.replace(/-sess$/i,'').replace('-','').toLowerCase()).update(value).digest('hex');
  const cnonce = randomBytes(12).toString('hex'), nc = '00000001', uri = endpoint.pathname + endpoint.search;
  const qops = (args.qop || '').split(',').map(x => x.trim());
  const qop = qops.includes('auth') ? 'auth' : qops.includes('auth-int') ? 'auth-int' : '';
  if (args.qop && !qop) return '';
  let ha1 = hash(camera.username + ':' + args.realm + ':' + camera.password);
  if (/-sess$/i.test(algorithm)) ha1 = hash([ha1,args.nonce,cnonce].join(':'));
  const ha2 = hash('POST:' + uri + (qop === 'auth-int' ? ':' + hash(body) : ''));
  const response = hash([ha1,args.nonce,...(qop ? [nc,cnonce,qop] : []),ha2].join(':'));
  const quote = (s: string) => JSON.stringify(s);
  return 'Digest username=' + quote(camera.username) + ', realm=' + quote(args.realm) + ', nonce=' + quote(args.nonce) + ', uri=' + quote(uri) + ', response=' + quote(response) + ', algorithm=' + algorithm + (qop ? ', qop=' + qop + ', nc=' + nc : '') + (qop || /-sess$/i.test(algorithm) ? ', cnonce=' + quote(cnonce) : '') + (args.opaque ? ', opaque=' + quote(args.opaque) : '');
}
export async function soap(camera: CameraInput, endpoint: Service, ns: string, action: string, payload = '', wsa = false, timeout=7500) {
  const nonce = randomBytes(20), created = new Date().toISOString();
  const digest = createHash('sha1').update(nonce).update(created).update(camera.password).digest('base64');
  const sec = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-';
  const security = '<wsse:Security s:mustUnderstand="1" xmlns:wsse="' + sec + 'wssecurity-secext-1.0.xsd" xmlns:wsu="' + sec + 'wssecurity-utility-1.0.xsd"><wsse:UsernameToken><wsse:Username>' + escape(camera.username) + '</wsse:Username><wsse:Password Type="' + sec + 'username-token-profile-1.0#PasswordDigest">' + digest + '</wsse:Password><wsse:Nonce EncodingType="' + sec + 'soap-message-security-1.0#Base64Binary">' + nonce.toString('base64') + '</wsse:Nonce><wsu:Created>' + created + '</wsu:Created></wsse:UsernameToken></wsse:Security>';
  const actionURL = ns + '/' + (action === 'CreatePullPointSubscription' ? 'EventPortType/CreatePullPointSubscriptionRequest' : action === 'PullMessages' ? 'PullPointSubscription/PullMessagesRequest' : action);
  const addressing = wsa ? '<a:To>' + escape(endpoint.url.href) + '</a:To><a:Action>' + actionURL + '</a:Action><a:MessageID>urn:uuid:' + randomUUID() + '</a:MessageID><a:ReplyTo><a:Address>' + addressNs + '/anonymous</a:Address></a:ReplyTo>' + (endpoint.reference || '') : '';
  const body = '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:m="' + ns + '" xmlns:t="' + schema + '" xmlns:a="' + addressNs + '"><s:Header>' + security + addressing + '</s:Header><s:Body><m:' + action + '>' + payload + '</m:' + action + '></s:Body></s:Envelope>';
  const send = (authorization = '') => fetch(endpoint.url, { method:'POST', body, redirect:'error', signal: AbortSignal.timeout(timeout), headers: {
    'Content-Type':'application/soap+xml; charset=utf-8; action="' + actionURL + '"', ...(authorization ? {authorization} : {})
  }});
  let result: Response;
  try {
    result = await send();
    if (result.status === 401) {
      const auth = httpAuth(result.headers.get('www-authenticate') || '', endpoint.url, camera, body);
      await result.body?.cancel();
      if (auth) result = await send(auth);
    }
  } catch { throw Error('Thiết bị ONVIF không phản hồi.'); }
  if ([401,403].includes(result.status)) { await result.body?.cancel(); throw Error('ONVIF từ chối xác thực. Kiểm tra tài khoản, Safety Code và đồng hồ camera.'); }
  let text = '';
  if (result.body) {
    const reader = result.body.getReader(), decoder = new TextDecoder();
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      text += decoder.decode(part.value,{stream:true});
      if (text.length > 1_000_000) { await reader.cancel(); throw Error('Phản hồi ONVIF quá lớn.'); }
    }
    text += decoder.decode();
  }
  const response = xml(text).Envelope?.Body;
  if (response?.Fault && /notauthorized|failedauthentication/i.test(JSON.stringify(response.Fault))) throw Error('ONVIF từ chối xác thực. Kiểm tra tài khoản, Safety Code và đồng hồ camera.');
  if (!result.ok || !response || response.Fault) throw Error('Thiết bị không thực hiện được lệnh ONVIF ' + action + '.');
  const output=response[action+'Response'];
  return output===''?{}:output as Xml|undefined;
}
const cache = new Map<string, Promise<Device>>();
export function resetOnvif(id: string) { cache.delete(id); }
async function services(camera: CameraInput): Promise<Device> {
  const base = new URL('http://' + camera.ip + ':' + camera.onvifPort + camera.onvifPath);
  const findService=(method:string,payload:string)=>soap(camera,{url:base},dev,method,payload,false,2700);
  const found=await findService('GetServices','<m:IncludeCapability>false</m:IncludeCapability>').catch((error:Error)=>{
    if(error.message.includes('xác thực'))throw error;
    return undefined;
  });
  const capabilities=await findService('GetCapabilities','<m:Category>All</m:Category>').catch((error:Error)=>{
    if(!found&&error.message.includes('xác thực'))throw error;
    return undefined;
  });
  const cap=capabilities?.Capabilities;
  const endpoints=asArray<Xml>(found?.Service);
  const address=(ns:string)=>endpoints.find(item=>item.Namespace===ns)?.XAddr;
  const m1=service(address(media)||cap?.Media?.XAddr,base),m2=service(address(media2),base);
  const p=service(address(ptz)||cap?.PTZ?.XAddr,base);
  const evt=service(address(events)||cap?.Events?.XAddr,base);
  if(!m1&&!m2)throw Error(!found&&!capabilities?'ONVIF không phản hồi trên cổng đã chọn.':'Thiết bị chưa công bố ONVIF Media 1 hoặc Media 2.');
  const read=async(endpoint:Service|undefined,is2:boolean)=>{
   if(!endpoint)return [];
   try{
    const response=await soap(camera,endpoint,is2?media2:media,'GetProfiles',is2?'<m:Type>All</m:Type>':'',false,3200);
    return asArray<Xml>(response?.Profiles).map(value=>{
      const configs=value.Configurations||{};
      const source=is2?configs.VideoSource||configs.VideoSourceConfiguration:value.VideoSourceConfiguration;
      const encoder=is2?configs.VideoEncoder||configs.VideoEncoderConfiguration:value.VideoEncoderConfiguration;
      const control=is2?configs.PTZ||configs.PTZConfiguration:value.PTZConfiguration;
      const width=Number(encoder?.Resolution?.Width||0),height=Number(encoder?.Resolution?.Height||0);
      return {token:String(value['@_token']||''),sourceId:String(source?.SourceToken||''),name:String(value.Name||''),
        encoderToken:String(encoder?.['@_token']||''),ptzToken:String(control?.['@_token']||''),nodeToken:String(control?.NodeToken||''),
        audioIn:!!(value.AudioSourceConfiguration||value.AudioEncoderConfiguration||configs.AudioSource||configs.AudioEncoder),
        audioOut:!!(value.AudioOutputConfiguration||value.AudioDecoderConfiguration||configs.AudioOutput||configs.AudioDecoder),
        pixels:width*height,width,height,ptz:!!control,media2:is2};
    }).filter(v=>v.token);
   }catch(error){if((error as Error).message.includes('xác thực'))throw error;return [];}
  };
  const legacy=await read(m1,false);
  const modern=await read(m2,true).catch(error=>{if(!legacy.length)throw error;return [];});
  const profiles=[...legacy];
  for(const item of modern){
   const index=profiles.findIndex(existing=>existing.token===item.token&&existing.sourceId===item.sourceId);
   if(index===-1)profiles.push(item);
   else if(!profiles[index].ptzToken&&item.ptzToken)profiles[index]={...profiles[index],ptz:item.ptz,ptzToken:item.ptzToken,nodeToken:item.nodeToken};
  }
  profiles.sort((a,b)=>b.pixels-a.pixels);
  if(!profiles.length)throw Error('ONVIF không trả về cấu hình luồng video.');
  let physicalSources:Xml[]=[];
  if(m1)try{physicalSources=asArray<Xml>((await soap(camera,m1,media,'GetVideoSources','',false,2600))?.VideoSources);}catch{}
  const tokens=new Set(physicalSources.map(source=>String(source['@_token']||'')).filter(Boolean));
  for(const value of profiles)if(value.sourceId)tokens.add(value.sourceId);
  const sources=Array.from(tokens,id=>{
   const selected=profiles.filter(item=>item.sourceId===id),sensor=physicalSources.find(item=>item['@_token']===id);
   return {id,name:String(sensor?.Name||selected[0]?.name||''),profiles:selected.length,ptz:!!p&&selected.some(item=>item.ptz),
    width:Number(sensor?.Resolution?.Width||selected[0]?.width||0),height:Number(sensor?.Resolution?.Height||selected[0]?.height||0)};
  });
  return {media:m1||m2!,media2:m2,profiles,sources,ptz:p,events:evt,discovery:{services:!!found,capabilities:!!capabilities}};
}
export function onvif(camera: CameraInput, persistent: boolean) {
  if (!persistent) return services(camera);
  let saved = cache.get(camera.id);
  if (!saved) {
    saved = services(camera).catch(error => { if (cache.get(camera.id) === saved) cache.delete(camera.id); throw error; });
    cache.set(camera.id,saved);
  }
  return saved;
}
export const token = (v: string) => '<m:ProfileToken>' + escape(v) + '</m:ProfileToken>';
export function sourceProfiles(camera:CameraInput,device:Device) {
  if (camera.sourceId) return device.profiles.filter(profile=>profile.sourceId===camera.sourceId);
  const available=device.sources.filter(source=>source.profiles);
  if (available.length) {
    const source=available[camera.channel-1];
    return source ? device.profiles.filter(profile=>profile.sourceId===source.id) : [];
  }
  return camera.channel===1 ? device.profiles : [];
}
export async function onvifIdentity(camera:CameraInput) {
  const url=new URL('http://'+camera.ip+':'+camera.onvifPort+camera.onvifPath);
  const reply=await soap(camera,{url},dev,'GetDeviceInformation');
  return {model:String(reply?.Model||''),firmware:String(reply?.FirmwareVersion||''),serial:String(reply?.SerialNumber||'')};
}
export async function encoderSizes(camera:CameraInput,device:Device){
 const profile=sourceProfiles(camera,device)[0];
 if(!profile)return [];
 const endpoint=profile.media2?device.media2:device.media;
 if(!endpoint)return [];
 const params=(profile.encoderToken?'<m:ConfigurationToken>'+escape(profile.encoderToken)+'</m:ConfigurationToken>':'')+token(profile.token);
 const answer=await soap(camera,endpoint,profile.media2?media2:media,'GetVideoEncoderConfigurationOptions',params,false,2200);
 const sizes=new Map<string,{width:number;height:number}>();
 for(const item of [answer?.Options,...asArray<Xml>(answer?.Options)].filter(Boolean)){
  const groups=[item,...[item?.H264,item?.H265,item?.JPEG,item?.MPEG4,item?.Extension?.H264,item?.Extension?.H265].filter(Boolean)];
  for(const group of groups)for(const entry of asArray<Xml>(group.ResolutionsAvailable||group.Resolutions)){
   const width=Number(entry.Width),height=Number(entry.Height);
   if(Number.isInteger(width)&&Number.isInteger(height)&&width>=16&&height>=16&&width<=16384&&height<=16384)sizes.set(width+'x'+height,{width,height});
  }
 }
 return [...sizes.values()].slice(0,32);
}
export async function onvifURL(camera: CameraInput, device: Device, quality: Quality, allowSingle=true) {
  const profiles=sourceProfiles(camera,device);
  if (!profiles.length) throw Error('Không tìm thấy nguồn video ONVIF đã chọn.');
  if (quality==='sd' && profiles.length===1 && !allowSingle) throw Error('Thiết bị chỉ công bố một profile cho nguồn video này.');
  if(quality==='third'&&profiles.length<3)throw Error('ONVIF chưa công bố luồng thứ ba.');
  const profile=quality==='hd'?profiles[0]:quality==='third'?profiles[1]:profiles.at(-1)!;
  return onvifProfileURL(camera,device,profile);
}
export async function onvifProfileURL(camera:CameraInput,device:Device,profile:Profile){
  const setup=profile.media2?'<m:Protocol>RTSP</m:Protocol>':'<m:StreamSetup><t:Stream>RTP-Unicast</t:Stream><t:Transport><t:Protocol>RTSP</t:Protocol></t:Transport></m:StreamSetup>';
  const response=await soap(camera,profile.media2?device.media2!:device.media,profile.media2?media2:media,'GetStreamUri',setup+token(profile.token),false,2900);
  const url=new URL(String(response?.Uri||response?.MediaUri?.Uri||''));
  if (url.protocol !== 'rtsp:' || url.hash) throw Error('ONVIF không trả về RTSP hợp lệ.');
  url.hostname = camera.ip; url.username = encodeURIComponent(camera.username); url.password = encodeURIComponent(camera.password);
  return url.href;
}
export async function move(camera: CameraInput, x: number, y: number, zoom: number) {
  const device = await onvif(camera, true);
  const profile = camera.lensCrop ? undefined : sourceProfiles(camera,device).find(p=>p.ptz);
  if (!device.ptz || !profile) throw Error('Camera chưa công bố hỗ trợ PTZ qua ONVIF.');
  await soap(camera,device.ptz,ptz,'ContinuousMove',token(profile.token) + '<m:Velocity><t:PanTilt x="' + x + '" y="' + y + '"/><t:Zoom x="' + zoom + '"/></m:Velocity><m:Timeout>PT0.35S</m:Timeout>');
}
type Sub = { service: Service; expires: number };
export class Motion {
  private subscriptions = new Map<string, Sub>();
  private watching = new Set<string>();
  private active = new Map<string, number>();
  private failures = new Map<string, number>();
  private generations = new Map<string, symbol>();
  private messages = new Map<string, string>();
  status(id: string) { return this.messages.get(id) || ''; }
  reset(id: string) { this.subscriptions.delete(id); this.active.delete(id); this.failures.delete(id); this.generations.delete(id); this.messages.delete(id); }
  isActive(camera: CameraInput) {
    if (!this.watching.has(camera.id) && (this.failures.get(camera.id) || 0) <= Date.now()) {
      const generation = this.generations.get(camera.id) ?? Symbol();
      this.generations.set(camera.id, generation);
      this.watching.add(camera.id);
      void this.poll(camera,generation).catch(() => {
        if (this.generations.get(camera.id) !== generation) return;
        this.subscriptions.delete(camera.id);
        this.failures.set(camera.id,Date.now()+30000);
        this.messages.set(camera.id,'Chưa nhận được sự kiện chuyển động ONVIF.');
      }).finally(() => this.watching.delete(camera.id));
    }
    return (this.active.get(camera.id) || 0) > Date.now();
  }
  private async poll(camera: CameraInput, generation: symbol) {
    const current = () => this.generations.get(camera.id) === generation;
    const device = await onvif(camera,true);
    if (!device.events) throw Error('ONVIF Events không được công bố.');
    let sub = this.subscriptions.get(camera.id);
    if (!sub || sub.expires <= Date.now()) {
      const reply = await soap(camera,device.events,events,'CreatePullPointSubscription','<m:InitialTerminationTime>PT60S</m:InitialTerminationTime>',true);
      const endpoint = service(reply?.SubscriptionReference?.Address,device.events.url);
      if (!endpoint) throw Error('Không lấy được địa chỉ PullPoint.');
      if (!current()) return;
      // The simple ONVIF PullPoint profile returns the identifier in the subscription URL.
      sub = {service:endpoint,expires:Date.now()+50000};
      this.subscriptions.set(camera.id,sub);
    }
    const reply = await soap(camera,sub.service,events,'PullMessages','<m:Timeout>PT3S</m:Timeout><m:MessageLimit>30</m:MessageLimit>',true);
    if (!current()) return;
    this.messages.delete(camera.id);
    for (const event of asArray<Xml>(reply?.NotificationMessage)) {
      const topic = typeof event.Topic === 'string' ? event.Topic : event.Topic?.['#text'];
      if (!/motion/i.test(String(topic))) continue;
      const items = asArray<Xml>(event.Message?.Message?.Data?.SimpleItem);
      if (items.some(item => /^(true|1)$/i.test(String(item['@_Value'])) && /motion|state/i.test(String(item['@_Name'])))) {
        this.active.set(camera.id,Date.now()+30000);
      }
    }
  }
}

