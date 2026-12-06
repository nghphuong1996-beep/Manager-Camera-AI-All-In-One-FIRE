import { isIPv4 } from 'node:net';

export type Quality = 'sd' | 'hd' | 'third' | 'auto' | `profile:${string}`;
export const validQuality=(value:unknown):value is Quality=>typeof value==='string'&&(value==='sd'||value==='hd'||value==='third'||value==='auto'||/^profile:[0-9a-f]{20}$/.test(value));
export type ViewScope='lan'|'nvr';
export const brands = ['imou','ezviz','dahua','hikvision','onvif','custom','auto'] as const;
export type Brand = typeof brands[number];
export type Fit = 'cover' | 'contain' | 'stretch';
export type Aspect='wide'|'original'|'standard';
export type Crop = {x:number;y:number;w:number;h:number};
export type Camera = {
  recordEnabled?:boolean; still?:boolean;
  id: string; name: string; ip: string; model: string; username: string;
  rtspPort: number; onvifPort: number; onvifPath: string; protocol: 'rtsp' | 'onvif';
  source: 'camera' | 'nvr'; channel: number; mainPath: string; subPath: string;
  mode: 'off' | 'always' | 'schedule' | 'motion' | 'person' | 'event' | 'hybrid'; start: string; end: string;
  ptz?: boolean; aspect?:Aspect; fitExplicit?:boolean; deviceId?: string; sourceId?: string; brand?: Brand; fit?: Fit; crop?: Crop;
  lensCrop?: Crop; hidden?: boolean; hasPassword?: boolean; revision?: number; quality?:Quality; nvrName?:string; sdUnavailable?:boolean;
};
export type CameraInput = Camera & { password: string };
export type Settings = { recordingEnabled?:boolean; root: string; retentionDays: number; maxGb: number; segmentMinutes: number; login: boolean; tray: boolean; layout: number; latency?:'ultra'|'balanced'|'smooth' };
export type Recording = { id: string; cameraId: string; name: string; start: number; duration: number; bytes: number; path: string; root: string; fileBirth?:number|null };
export type LayoutSort = 'manual'|'name'|'ip'|'brand'|'status';
export type Layout = { slots:(string|null)[]; locked:boolean; sort:LayoutSort; undo?:(string|null)[] };
export const sorts:LayoutSort[]=['manual','name','ip','brand','status'];
export const layouts = [...Array.from({length:26},(_,i)=>i),36];
export const defaultSettings: Settings = { root: '', retentionDays: 14, maxGb: 100, segmentMinutes: 5, login: false, tray: true, layout: 4, latency:'ultra' };
export const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const physicalKeys = ['ip','brand','model','username','rtspPort','onvifPort','onvifPath','source'] as const;
export function physical(camera:Camera) {
  const {ip, brand, model, username, rtspPort, onvifPort, onvifPath, source} = camera;
  return {ip, brand, model, username, rtspPort, onvifPort, onvifPath, source};
}
export function privateIP(ip: string) {
  if (!isIPv4(ip)) return false;
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168 || a === 169 && b === 254;
}
export function limitInt(v: unknown, min: number, max: number, label: string) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw Error(label + ' không hợp lệ.');
  return n;
}
const str = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
export function validCrop(input:unknown):Crop|undefined {
  if (!input || typeof input !== 'object') return;
  const {x,y,w,h}=input as Crop;
  if (![x,y,w,h].every(Number.isFinite) || x<0 || y<0 || w<0.02 || h<0.02 || x+w>1.000001 || y+h>1.000001)
    throw Error('Vùng cắt phải nằm trong ảnh và rộng, cao ít nhất 2%.');
  return {x,y,w,h};
}
export function cameraInput(value: CameraInput, allowTest = false): CameraInput {
  const ip = str(value.ip, 45);
  if (!privateIP(ip) && !(allowTest && ip === '127.0.0.1')) throw Error('Nhập địa chỉ IPv4 riêng của camera hoặc đầu ghi trong mạng LAN.');
  const name = str(value.name, 96);
  if (!name) throw Error('Nhập tên camera.');
  const rtspPath = (input: unknown) => {
    const path = str(input,512);
    if (path && (!path.startsWith('/') || path.startsWith('//') || /[\\#\s\u0000-\u001f]/.test(path))) throw Error('Đường dẫn phải bắt đầu bằng dấu / và dùng ký tự đã mã hóa URL.');
    return path;
  };
  const time = (t: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : '00:00';
  const brand=brands.includes(value.brand!) ? value.brand : 'imou';
  const fit=value.fit==='cover'||value.fit==='stretch'?value.fit:'contain';
  const aspect=value.aspect==='original'||value.aspect==='standard'?value.aspect:'wide';
  const mainPath=rtspPath(value.mainPath);
  if (brand==='custom' && !mainPath && value.source!=='nvr') throw Error('Nhập đường dẫn RTSP tùy chỉnh cho luồng HD.');
  return {
    id: idPattern.test(value.id) ? value.id : '', name, ip, model: str(value.model, 100),
    username: str(value.username,128)||'admin', password: typeof value.password==='string' ? value.password.slice(0,256) : '',
    rtspPort: limitInt(value.rtspPort,1,65535,'Cổng RTSP'),
    onvifPort: limitInt(value.onvifPort,1,65535,'Cổng ONVIF'), onvifPath: rtspPath(value.onvifPath)||'/onvif/device_service',
    protocol: value.protocol==='onvif' ? 'onvif' : 'rtsp', source: value.source==='nvr' ? 'nvr' : 'camera',
    channel: limitInt(value.channel,1,256,'Kênh'), mainPath, subPath:rtspPath(value.subPath),
    mode: ['always','schedule','motion','person','event','hybrid'].includes(value.mode) ? value.mode : 'off', start:time(value.start),end:time(value.end),
    recordEnabled:typeof value.recordEnabled==='boolean'?value.recordEnabled:undefined,still:typeof value.still==='boolean'?value.still:undefined,
    brand,fit,aspect,fitExplicit:value.fitExplicit===true,crop:validCrop(value.crop),lensCrop:validCrop(value.lensCrop),hidden:value.hidden===true,
    deviceId:idPattern.test(value.deviceId||'') ? value.deviceId : undefined, sourceId:str(value.sourceId,160),quality:validQuality(value.quality)?value.quality:undefined,sdUnavailable:value.sdUnavailable===true&&!value.subPath,
  };
}
export function effectiveBrand(camera:Camera):Brand {
  if (camera.brand && camera.brand!=='auto') return camera.brand;
  if (!camera.brand) return 'imou';
  const model=camera.model.toLowerCase();
  if (/ezviz|^cs-/.test(model)) return 'ezviz';
  if (/dahua|^dhi-|^dh-/.test(model)) return 'dahua';
  if (/hikvision|^ds-/.test(model)) return 'hikvision';
  if (/imou|^ipc-/.test(model)) return 'imou';
  return 'auto';
}
export function candidatePaths(camera:Camera,quality:Quality):string[] {
  const custom=quality==='hd'?camera.mainPath:quality==='sd'?camera.subPath:'';
  if (custom) return [custom];
  const channel=camera.channel, hd=quality==='hd', brand=effectiveBrand(camera);
  if(quality==='third'){
    if(brand==='imou'||brand==='dahua')return ['/cam/realmonitor?channel='+channel+'&subtype=2'];
    if(brand==='hikvision')return ['/Streaming/Channels/'+channel+'03'];
    if(brand==='ezviz')return ['/ch'+channel+'/third','/Streaming/Channels/'+channel+'03'];
    return [];
  }
  const imou='/cam/realmonitor?channel='+channel+'&subtype='+(hd?0:1);
  const ezviz='/ch'+channel+'/'+(hd?'main':'sub');
  const hik='/Streaming/Channels/'+channel+(hd?'01':'02');
  if (brand==='imou'||brand==='dahua') return [imou];
  if (brand==='ezviz') return [ezviz,hik];
  if (brand==='hikvision') return [hik];
  if (brand==='auto'||brand==='onvif') return [imou,ezviz,hik];
  return [];
}
export function streamURL(camera: CameraInput, quality: Quality, path=candidatePaths(camera,quality)[0]) {
  if (!path) throw Error('Thiết bị chỉ có một luồng hoặc chưa cấu hình đường dẫn.');
  const base = new URL('rtsp://' + camera.ip + ':' + camera.rtspPort);
  base.username = encodeURIComponent(camera.username);
  base.password = encodeURIComponent(camera.password);
  return base.href.replace(/\/$/, '') + path;
}
export function scheduled(camera: Pick<Camera, 'start'|'end'>, date: Date) {
  const now = date.getHours()*60+date.getMinutes();
  const minutes = (time: string) => Number(time.slice(0,2))*60+Number(time.slice(3));
  const start=minutes(camera.start),end=minutes(camera.end);
  return start===end || (start<end ? start<=now&&now<end : start<=now||now<end);
}
