const {test,mock}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
require('./fixture-vault.cjs');
const {diagnoseVpn,routeFromTable}=require('../dist/main/vpn121');
const media=require('../dist/main/media');
const {SecurityStore}=require('../dist/main/security-store');

test('VPN diagnostics accept just one private target and preserve TCP status',async()=>{
 const probe=mock.method(media,'checkTcp',async()=> 'closed');
 try{
  await assert.rejects(diagnoseVpn('203.0.113.30',554),/IPv4 LAN/);
  await assert.rejects(diagnoseVpn('100.83.42.12',554),/IPv4 LAN/);
  await assert.rejects(diagnoseVpn('192.168.50.20',65536),/Cổng TCP/);
  assert.equal(probe.mock.callCount(),0);
  const result=await diagnoseVpn('192.168.50.20',8554);
  assert.equal(result.ip,'192.168.50.20');assert.equal(result.port,8554);assert.equal(result.tcp,'closed');
  assert.deepEqual(probe.mock.calls[0].arguments,['192.168.50.20',8554]);
  if(result.route)assert.equal(typeof result.route.interfaceName,'string');
 }finally{probe.mock.restore();}
});

test('event filtering uses camera ID and kind before the result limit',()=>{
 const db=new DatabaseSync(':memory:');
 const store=new SecurityStore(db);
 try{
  store.event('lens-a','Mắt 1','motion',80,'Medium');
  store.event('lens-b','Mắt 2','motion',85,'Medium');
  store.event('lens-a','Mắt 1','offline',110,'High');
  const correct=store.event('lens-a','Mắt 1','motion',100,'Medium');
  for(let i=0;i<12;i++)store.event('lens-b','Mắt 2','motion',120+i,'Medium');
  assert.deepEqual(store.events(0,999,1,'lens-a','motion').map(e=>e.id),[correct.id]);
  assert.deepEqual(store.events(0,999,1,'lens-a','snapshot'),[]);
  store.mark(correct.id,'Báo động nhầm',undefined);
  assert.deepEqual(store.events(0,999,10,'lens-a','motion',true).map(e=>e.id),[correct.id]);
 }finally{db.close();}
});

test('restricted Windows route fallback chooses longest prefix then metric',()=>{
 const adapters={Ethernet:[{address:'192.168.1.111',family:'IPv4'}],
  Tailscale:[{address:'100.91.1.20',family:'IPv4'}]};
 const rows=['0.0.0.0 0.0.0.0 192.168.1.1 192.168.1.111 10',
  '192.168.50.0 255.255.255.0 On-link 100.91.1.20 100',
  '192.168.50.0 255.255.255.0 On-link 192.168.1.111 150'].join('\n');
 assert.deepEqual(routeFromTable(rows,'192.168.50.20',adapters),{interfaceName:'Tailscale',vpnHint:true});
 assert.deepEqual(routeFromTable(rows,'192.168.1.129',adapters),{interfaceName:'Ethernet',vpnHint:false});
 assert.equal(routeFromTable(rows+'\n192.168.50.0 255.255.255.0 On-link 192.168.1.111 100','192.168.50.20',adapters),null);
});
