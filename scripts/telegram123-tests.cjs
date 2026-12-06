const {test}=require('node:test');
const assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {Telegram}=require('../dist/main/telegram');
const {shouldResetTelegramPairing}=require('../dist/main/telegram-identity');
const {SecurityStore}=require('../dist/main/security-store');
const vault=require('./fixture-vault.cjs');

const token='123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi';
const prefs=(db)=>new SecurityStore(db,vault);
const config=(overrides={})=>({enabled:true,name:'FIRE Test Bot',chat:'917264301',media:true,reminder:90,clipSeconds:30,verifiedFallback:true,...overrides});

test('pairing survives a same-bot token rotation but is cleared for a different or unidentified bot',()=>{
 assert.equal(shouldResetTelegramPairing('123456789','123456789',2),false);
 assert.equal(shouldResetTelegramPairing('123456789','987654321',2),true);
 assert.equal(shouldResetTelegramPairing(undefined,'987654321',2),true);
 assert.equal(shouldResetTelegramPairing('123456789','987654321',0),false);
});

test('Telegram save keeps encrypted token when settings save sends empty or masked field and restores the authorized primary chat',async()=>{
 const root=await mkdtemp(join(tmpdir(),'fire-telegram123-'));
 let db=new DatabaseSync(join(root,'profile.sqlite'));
 let store=prefs(db);
 try{
  store.saveTelegram(config({token,botId:'123456789',botUsername:'fire_test_bot'}));
  const encrypted=Buffer.from(db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get().secret);
  store.saveTelegram(config({name:'Renamed Bot',token:''}));
  assert.deepEqual(Buffer.from(db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get().secret),encrypted);
  store.saveTelegram(config({name:'Renamed Bot',token:'••••••••'}));
  assert.deepEqual(Buffer.from(db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get().secret),encrypted);
  assert.equal(store.botToken(),token);
  assert.equal(store.telegram().name,'Renamed Bot');
  assert.equal(store.telegram().chat,'917264301');
  assert.equal(JSON.stringify(store.telegram()).includes(token),false);
  assert.equal(Buffer.from(db.prepare('SELECT secret FROM telegram_settings WHERE id=1').get().secret).includes(Buffer.from(token)),false);
  db.prepare('INSERT INTO authorized_chats VALUES(?,?)').run('917264301','Nick chính');
  db.close();
  db=new DatabaseSync(join(root,'profile.sqlite'));store=prefs(db);
  assert.equal(store.botToken(),token);
  assert.equal(store.telegram().name,'Renamed Bot');
  assert.equal(store.telegram().reminder,90);
  assert.equal(store.telegram().clipSeconds,30);
  assert.equal(store.telegram().botId,'123456789');
  assert.equal(store.telegram().botUsername,'fire_test_bot');
  const bot=new Telegram(store,{cameras:()=>[],storage:()=>({total:1,free:1}),snapshot:async()=>undefined},async(url)=>{
   assert.match(String(url),/\/bot123456789:[A-Za-z0-9]+\/getMe$/);
   return Response.json({ok:true,result:{id:123456789,is_bot:true,first_name:'FIRE Test Bot',username:'fire_test_bot'}});
  });
  assert.equal((await bot.verify()).username,'fire_test_bot');
  const state=bot.status();
  assert.equal(state.chat,'917264301');
  assert.deepEqual(state.authorized.map(row=>({...row})),[{id:'917264301',name:'Nick chính'}]);
 }finally{db.close();await rm(root,{recursive:true,force:true});}
});

test('token replacement is encrypted, preference changes remain independent, and invalid or unavailable credentials fail closed',()=>{
 const db=new DatabaseSync(':memory:');
 const store=prefs(db);
 try{
  store.saveTelegram(config({token}));
  const replacement='987654321:zyxwvutsrqponmlkjihgfedcba987654321';
  store.saveTelegram(config({name:'Bot mới',chat:'917264301',clipSeconds:60,token:replacement}));
  assert.equal(store.botToken(),replacement);
  assert.equal(store.telegram().clipSeconds,60);
  assert.throws(()=>store.saveTelegram(config({token:'not-a-token'})),/không đúng định dạng/);
  assert.equal(store.botToken(),replacement);
  const unavailable=new SecurityStore(db,{...vault,isEncryptionAvailable:()=>false});
  assert.throws(()=>unavailable.saveTelegram(config({token:'111111111:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'})),/DPAPI chưa sẵn sàng/);
  assert.equal(store.botToken(),replacement);
 }finally{db.close();}
});
