import {execFile} from 'node:child_process';
import {networkInterfaces} from 'node:os';
import {isIPv4} from 'node:net';
import {join} from 'node:path';
import {checkTcp} from './media';
import {limitInt,privateIP} from './model';

const vpnName=/(?:tailscale|wireguard|wintun|zerotier|openvpn|tap-windows|vpn)/i;
export type Route={interfaceName:string;index?:number;gateway?:string;vpnHint:boolean};
const system32=join(process.env.SystemRoot||'C:\\Windows','System32');

export function vpnAdapters(){
 return Object.entries(networkInterfaces()).flatMap(([name,addresses])=>{
  if(!vpnName.test(name))return [];
  const ipv4=addresses?.filter(address=>address.family==='IPv4'&&!address.internal).map(address=>address.address)||[];
  return ipv4.length?[{name,ipv4}]:[];
 });
}

function bestRoute(ip:string){
 if(process.platform!=='win32')return Promise.resolve<Route|null>(null);
 return new Promise<Route|null>(resolve=>{
  const script=[
   "$ErrorActionPreference='Stop'",
   "$candidates=Find-NetRoute -RemoteIPAddress $env:FIRE_ROUTE_TARGET",
   "$route=$candidates | Where-Object { $_.InterfaceIndex -and $_.PSObject.Properties.Name -contains 'DestinationPrefix' } | Select-Object -First 1",
   "if(!$route){ $route=$candidates | Where-Object InterfaceIndex | Select-Object -First 1 }",
   "if($route){ [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $route | Select-Object InterfaceAlias,InterfaceIndex,NextHop | ConvertTo-Json -Compress }",
  ].join('\n');
  execFile(join(system32,'WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{
   env:{...process.env,FIRE_ROUTE_TARGET:ip},timeout:4500,windowsHide:true,maxBuffer:16384,
  },(error,output)=>{
   if(error||!output.trim()){resolve(null);return;}
   try{
    const route=JSON.parse(output);
    const interfaceName=String(route?.InterfaceAlias||'').slice(0,160),index=Number(route?.InterfaceIndex);
    resolve(interfaceName&&Number.isInteger(index)&&index>0?{interfaceName,index,gateway:isIPv4(String(route?.NextHop||''))&&route.NextHop!=='0.0.0.0'?route.NextHop:undefined,vpnHint:vpnName.test(interfaceName)}:null);
   }catch{resolve(null);}
  });
 });
}

function ipValue(ip:string){
 return ip.split('.').reduce((sum,segment)=>(sum<<8)|Number(segment),0)>>>0;
}

// route.exe remains readable on accounts denied access to the NetTCPIP CIM provider.
export function routeFromTable(text:string,ip:string,interfaces=networkInterfaces()):Route|null{
 const target=ipValue(ip),names=new Map<string,string>();
 for(const [name,addresses] of Object.entries(interfaces)){
  for(const address of addresses||[])if(address.family==='IPv4')names.set(address.address,name);
 }
 const candidates=text.split(/\r?\n/).flatMap(line=>{
  const [network,mask,,address,weight,...rest]=line.trim().split(/\s+/);
  if(rest.length||!isIPv4(network)||!isIPv4(mask)||!names.has(address)||!/^\d+$/.test(weight||''))return [];
  const bits=ipValue(mask);
  if(((target&bits)>>>0)!==ipValue(network))return [];
  return [{interfaceName:names.get(address)!,prefix:Math.clz32((~bits)>>>0),metric:Number(weight)}];
 }).sort((a,b)=>b.prefix-a.prefix||a.metric-b.metric);
 const route=candidates[0];
 if(!route||candidates.some(item=>item.prefix===route.prefix&&item.metric===route.metric&&item.interfaceName!==route.interfaceName))return null;
 return {interfaceName:route.interfaceName,vpnHint:vpnName.test(route.interfaceName)};
}
async function windowsRoute(ip:string){
 if(process.platform!=='win32')return null;
 const route=await bestRoute(ip);
 if(route)return route;
 return new Promise<Route|null>(resolve=>{
  execFile(join(system32,'route.exe'),['PRINT','-4'],{timeout:2500,windowsHide:true,maxBuffer:128*1024},
   (error,output)=>resolve(error?null:routeFromTable(output,ip)));
 });
}

export async function diagnoseVpn(raw:string,rawPort:number,timed?: (port:number)=>Promise<{tcp:Awaited<ReturnType<typeof checkTcp>>;ms:number}>){
 const ip=typeof raw==='string'?raw.trim():'';
 if(!privateIP(ip))throw Error('Nhập IPv4 LAN của camera hoặc đầu ghi, ví dụ 192.168.50.20.');
 const port=limitInt(rawPort,1,65535,'Cổng TCP');
 const [route,result]=await Promise.all([windowsRoute(ip),timed?timed(port):checkTcp(ip,port)]);
 return typeof result==='string'?{ip,port,route,tcp:result}:{ip,port,route,tcp:result.tcp,ms:result.ms};
}
