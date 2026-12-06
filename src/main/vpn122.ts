import {execFile} from 'node:child_process';
import {access} from 'node:fs/promises';
import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';
import {join} from 'node:path';
import {checkTcp} from './media';
import {limitInt,privateIP} from './model';
import {diagnoseVpn,vpnAdapters} from './vpn121';

const system32=join(process.env.SystemRoot||'C:\\Windows','System32');
const object=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const list=(v:unknown)=>Array.isArray(v)?v.filter(x=>typeof x==='string') as string[]:[];
const name=(v:unknown)=>typeof v==='string'?v.slice(0,120):'';
const run=(file:string,args:string[])=>new Promise<{text:string;ok:boolean}>(resolve=>{
 execFile(file,args,{windowsHide:true,timeout:5500,maxBuffer:2*1024*1024},(error,stdout)=>resolve({ok:!error,text:stdout}));
});
const ipv4=(value:string)=>value.split('.').reduce((n,x)=>(n<<8)|Number(x),0)>>>0;
const mask=(bits:number)=>bits?(0xffffffff<<(32-bits))>>>0:0;

export function parseCidr(value:string){
 const [ip,bits,extra]=value.trim().split('/');
 if(extra!==undefined||!isIPv4(ip)||!/^([0-9]|[12][0-9]|3[0-2])$/.test(bits||''))return null;
 const prefix=Number(bits);
 return {network:(ipv4(ip)&mask(prefix))>>>0,prefix};
}
export function overlaps(left:string,right:string){
 const a=parseCidr(left),b=parseCidr(right);
 if(!a||!b)return false;
 const shared=mask(Math.min(a.prefix,b.prefix));
 return (a.network&shared)===(b.network&shared);
}
export function tailscaleSummary(raw:unknown){
 const state=object(raw),self=object(state.Self);
 const peers=Object.values(object(state.Peer)).slice(0,150).map(peer=>{
  const p=object(peer);
  return {name:name(p.HostName)||name(p.DNSName)||'Thiết bị Tailscale',
   addresses:list(p.TailscaleIPs).filter(isIPv4).slice(0,4),online:p.Online===true,
   path:p.Active!==true?'unknown':p.CurAddr?'direct':p.Relay?'relay':'unknown',
   primaryRoutes:list(p.PrimaryRoutes).filter(value=>parseCidr(value)).slice(0,30)};
 });
 return {backend:name(state.BackendState)||'Unknown',online:self.Online===true,
  addresses:list(self.TailscaleIPs??state.TailscaleIPs).filter(isIPv4).slice(0,4),peers};
}
export async function tailscaleStatus(){
 const base={adapters:vpnAdapters(),installed:false,service:'unknown',...tailscaleSummary(null)};
 if(process.platform!=='win32')return base;
 const folders=[...new Set([process.env.ProgramW6432,process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter((v):v is string=>!!v))];
 const paths=folders.map(folder=>join(folder,'Tailscale','tailscale.exe'));
 const available=await Promise.all(paths.map(file=>access(file).then(()=>file,()=>'')));
 const client=available.find(Boolean);
 const serviceResult=run(join(system32,'sc.exe'),['query','Tailscale']);
 const [status,service]=await Promise.all([client?run(client,['status','--json']):undefined,serviceResult]);
 const code=service.text.match(/:\s+(\d)\s+(?:RUNNING|STOPPED|START_PENDING|STOP_PENDING)\b/i)?.[1];
 const details={...base,installed:!!client||service.ok,service:code==='4'?'running':code==='1'?'stopped':code?'starting':service.ok?'unknown':'unavailable'};
 if(status?.text)try{return {...details,...tailscaleSummary(JSON.parse(status.text))};}catch{}
 return details;
}
export async function remoteDiagnostics(ip:string,port:number,onvifPort?:number,rawCidr?:string){
 const cidr=typeof rawCidr==='string'?rawCidr.trim():'';
 if(cidr&&(!parseCidr(cidr)||!privateIP(cidr.split('/')[0])))throw Error('Nhập dải LAN IPv4 từ xa theo CIDR, ví dụ 192.168.50.0/24.');
 const target=typeof ip==='string'?ip.trim():'';
 if(!privateIP(target))throw Error('Nhập IPv4 LAN của camera hoặc đầu ghi.');
 const onvif=onvifPort!==undefined?limitInt(onvifPort,1,65535,'Cổng ONVIF'):undefined;
 const vpn=new Set(vpnAdapters().map(adapter=>adapter.name));
 const local=Object.entries(networkInterfaces()).flatMap(([name,addresses])=>vpn.has(name)?[]:
  (addresses||[]).filter(a=>a.family==='IPv4'&&!a.internal&&a.cidr).map(a=>a.cidr!));
 const started=performance.now();
 const pingPort=async(p:number)=>{
  const tcp=await checkTcp(target,p);
  return {port:p,tcp,ms:Math.round(performance.now()-started)};
 };
 const [diagnosis,other]=await Promise.all([diagnoseVpn(target,port,pingPort),onvif&&onvif!==port?pingPort(onvif):undefined]);
 const rtsp={port:diagnosis.port,tcp:diagnosis.tcp,ms:diagnosis.ms??0};
 const intersect=cidr?local.filter(lan=>overlaps(lan,cidr)):[];
 return {...diagnosis,rtsp,onvif:onvif===port?rtsp:other,local,remoteCidr:cidr,intersect,targetInRemote:cidr?overlaps(cidr,target+'/32'):null};
}

