export type Brand='imou'|'ezviz'|'dahua'|'hikvision'|'onvif'|'custom'|'auto';
export type Crop={x:number;y:number;w:number;h:number};
export type Fit='cover'|'contain'|'stretch';
export type Aspect='wide'|'original'|'standard';
export type Latency='ultra'|'balanced'|'smooth';
export type Camera = {recordEnabled?:boolean;still?:boolean;
 id:string; name:string; ip:string; model:string; username:string; rtspPort:number; onvifPort:number; onvifPath:string;
 protocol:'rtsp'|'onvif'; source:'camera'|'nvr'; channel:number; mainPath:string; subPath:string; mode:'off'|'always'|'schedule'|'motion'|'person'|'event'|'hybrid';
 start:string; end:string; ptz?:boolean; brand?:Brand; aspect?:Aspect; fitExplicit?:boolean; deviceId?:string; sourceId?:string; fit?:Fit; crop?:Crop; lensCrop?:Crop; hidden?:boolean; hasPassword?:boolean; revision?:number; quality?:Quality; nvrName?:string; sdUnavailable?:boolean
};
export type VpnMethod='tailscale'|'wireguard'|'router';
export type RemoteOrigin={method:VpnMethod;site?:string};
export type Input = Camera & {password:string;remote?:RemoteOrigin;gridPosition?:number;parentId?:string;confirmedDistinct?:boolean};
export type Settings = {recordingEnabled?:boolean;root:string; retentionDays:number; maxGb:number; segmentMinutes:number; login:boolean; tray:boolean; layout:number; latency?:Latency};
export type Adapter = {name:string; address:string; cidr:string};
export type Found = {ip:string; port:number; path:string; model:string};
export type Quality = 'sd'|'hd'|'third'|'auto'|`profile:${string}`;
export type Status = 'online'|'offline'|'pending'|'auth'|'waiting';
export type Sort='manual'|'name'|'ip'|'brand'|'status';
export type Wall={slots:(string|null)[];locked:boolean;sort:Sort;undo?:(string|null)[]};
export type Clip = {id:string; cameraId:string; name:string; start:number; duration:number; bytes:number};
export type Scope='lan'|'nvr';
export type ViewWall=Wall&{size:number;filter:string};
export type NvrDevice={id:string;name:string;ip:string;rtspPort:number;model:string;brand?:Brand;username:string;onvifPort:number;onvifPath:string;hasPassword:boolean};
export type State = {cameras:Camera[]; settings:Settings; lan:Adapter[];wall:Wall;walls:Record<Scope,ViewWall>;lastView:Scope;nvrs:NvrDevice[];version:string};
type Profile={ok:boolean;reason:string;code:string;video?:string;audio?:string;width?:number;height?:number;fps?:number};
export type Check = {hd:Profile;sd:Profile;ptz:boolean;motion:boolean;rtspPort:string;onvifPort:string;onvifState:string;
  sources:{id:string;profiles:number;ptz:boolean;width:number;height:number}[]; identity?:{model:string;firmware:string}};
export type RecordStatus = {id:string;manual:boolean;state:string};
declare global {interface Window {fire:{call:(operation:string,...input:unknown[])=>Promise<{ok:boolean;value:unknown;error?:string}>}}}
export async function call<T=void>(operation:string,...input:unknown[]):Promise<T> {
 const result=await window.fire.call(operation,...input);if(!result.ok)throw Error(result.error||'Đã xảy ra lỗi.');return result.value as T;
}
export const layouts=[...Array.from({length:26},(_,i)=>i),36];
export const blank:Input={id:'',name:'',ip:'',model:'',username:'admin',password:'',rtspPort:554,onvifPort:80,onvifPath:'/onvif/device_service',
 protocol:'rtsp',source:'camera',channel:1,mainPath:'',subPath:'',mode:'off',start:'18:00',end:'06:00',brand:'auto',fit:'contain',aspect:'wide'};
export const modes={off:'Tắt tự động',always:'Liên tục',schedule:'Theo lịch',motion:'Theo chuyển động',person:'Khi phát hiện người',event:'Theo sự kiện AI',hybrid:'Smart Hybrid'};
export const brandNames:Record<Brand,string>={imou:'IMOU',ezviz:'EZVIZ',dahua:'Dahua',hikvision:'Hikvision',onvif:'ONVIF Generic',custom:'RTSP Custom',auto:'Auto Detect'};
