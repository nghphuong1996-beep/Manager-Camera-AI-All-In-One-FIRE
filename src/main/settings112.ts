
import { DatabaseSync } from 'node:sqlite';
export type BackupSettings={folder:string;period:'off'|'day'|'week'|'month'|'exit';hour:number;retain:number;days:number;groups:string[];last:number;error:string};
export const defaultBackup:BackupSettings={folder:'',period:'off',hour:2,retain:7,days:30,groups:[],last:0,error:''};
export function migrate112(db:DatabaseSync){
 const current=Number(db.prepare('PRAGMA user_version').get()?.user_version);
 if(current>=5)return;
 db.exec('BEGIN IMMEDIATE');
 try {
  db.exec("CREATE TABLE fire_settings(key TEXT PRIMARY KEY,data TEXT NOT NULL,secret BLOB NOT NULL DEFAULT X''); ALTER TABLE recordings ADD COLUMN fileBirth INTEGER; PRAGMA user_version=5;");
  if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Migration V1.1.2 có dữ liệu liên kết không hợp lệ.');
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e;}
}
export function readFire<T>(db:DatabaseSync,key:string,fallback:T):T{
 const row=db.prepare('SELECT data FROM fire_settings WHERE key=?').get(key);
 return row?JSON.parse(String(row.data)) as T:fallback;
}
export function writeFire(db:DatabaseSync,key:string,data:unknown,secret?:Uint8Array){
 if(secret)db.prepare('INSERT INTO fire_settings VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data,secret=excluded.secret').run(key,JSON.stringify(data),secret);
 else db.prepare('INSERT INTO fire_settings(key,data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data').run(key,JSON.stringify(data));
}
export function fireSecret(db:DatabaseSync,key:string){
 const row=db.prepare('SELECT secret FROM fire_settings WHERE key=?').get(key);return Buffer.from(row?.secret as Uint8Array|undefined||[]);
}
