import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

export const databaseName='camera-manager.sqlite';
const maxSchema=5;
const copyPattern=/^(?:manual|pre-upgrade|pre-restore|legacy)-[0-9T_Z-]+-[a-f0-9]{8}\.sqlite$/i;
const errorCode=(error:unknown)=>(error as NodeJS.ErrnoException).code;
const savedName=(prefix:string)=>prefix+'-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8)+'.sqlite';
export function dataHome(roaming:string,local?:string) {
  return join(local&&isAbsolute(local)?local:join(dirname(roaming),'Local'),'IMOU-Camera-Manager-FIRE');
}
async function regular(path:string) {
  try {
    const info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink())throw Error('Tệp SQLite phải là tệp cục bộ thông thường.');
    return true;
  } catch(error) {
    if(errorCode(error)==='ENOENT')return false;
    throw error;
  }
}
export function verifyDatabase(db:DatabaseSync,allowNew=false) {
  const schema=Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if(schema<1&&!allowNew||schema>maxSchema)throw Error('Phiên bản cơ sở dữ liệu không được hỗ trợ.');
  const result=db.prepare('PRAGMA quick_check').all();
  if(result.length!==1||result[0].quick_check!=='ok')throw Error('Kiểm tra toàn vẹn SQLite thất bại.');
  if(db.prepare('PRAGMA foreign_key_check').get())throw Error('Cơ sở dữ liệu có liên kết không hợp lệ.');
  const tables=new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name));
  const required=schema>=2?['physical_devices','logical_channels','wall_layout','preferences','recordings','pending']:['cameras','preferences','recordings','pending'];
  if(schema>=3)required.push('events','ai_settings','telegram_settings','authorized_chats','notification_queue');
  if(schema>=5)required.push('fire_settings');
  if(schema>=4)required.push('view_layouts','live_state','nvr_devices','nvr_removed','channel_links');
  if(schema>=1&&!required.every(name=>tables.has(name)))throw Error('Tệp không có cấu trúc FIRE đầy đủ.');
  return schema;
}
function openRead(path:string) {
  const db=new DatabaseSync(path,{readOnly:true});
  db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF');
  return db;
}
export class DataHome {
  readonly location:string;
  readonly backups:string;
  constructor(readonly root:string,private legacy:string[]=[]){
    this.location=join(root,databaseName);
    this.backups=join(root,'backups');
  }
  private pending(){return join(this.root,'restore-pending.sqlite');}
  private async verifiedPath(path:string) {
    if(!await regular(path))throw Error('Không tìm thấy tệp cơ sở dữ liệu.');
    const db=openRead(path);
    try{return verifyDatabase(db);}
    finally{db.close();}
  }
  private async save(db:DatabaseSync,target:string) {
    const temp=target+'.'+randomUUID()+'.tmp';
    try {
      await backup(db,temp);
      const copied=new DatabaseSync(temp);
      try {copied.exec('PRAGMA journal_mode=DELETE');verifyDatabase(copied);}
      finally{copied.close();}
      await rename(temp,target);
    } finally {await unlink(temp).catch(()=>{});}
  }
  async prepare() {
    await mkdir(this.root,{recursive:true});
    await mkdir(this.backups,{recursive:true});
    let imported=false,restored=false,restoreError='';
    const exists=await regular(this.location);
    if(!exists) {
      for(const source of this.legacy) {
        if(source.toLowerCase()===this.location.toLowerCase()||!await regular(source))continue;
        const db=openRead(source);
        try {
          verifyDatabase(db);
          const original=join(this.backups,savedName('legacy'));
          await this.save(db,original);
          await this.save(db,this.location);
          imported=true;
        } finally {db.close();}
        break;
      }
    }
    if(await regular(this.pending())) {
      try {
        await this.verifiedPath(this.pending());
        if(await regular(this.location)) {
          const current=new DatabaseSync(this.location);
          try {
            current.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;');
            verifyDatabase(current);
            await this.save(current,join(this.backups,savedName('pre-restore')));
            const result=current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
            if(Number(result?.busy)>0)throw Error('SQLite vẫn đang được sử dụng. Thoát các phiên FIRE trước khi khôi phục.');
          } finally {current.close();}
          if(await regular(this.location+'-wal')&&(await stat(this.location+'-wal')).size>0)throw Error('SQLite còn nhật ký đang hoạt động.');
          if(await regular(this.location+'-journal'))throw Error('SQLite còn nhật ký cần phục hồi.');
        }
        await rename(this.pending(),this.location);
        restored=true;
      } catch(error) {
        restoreError=error instanceof Error?error.message:'Ứng dụng giữ cơ sở dữ liệu hiện tại.';
        await rename(this.pending(),join(this.backups,'restore-failed-'+randomUUID()+'.sqlite')).catch(()=>{});
      }
    }
    if(await regular(this.location))await this.verifiedPath(this.location);
    return {imported,restored,restoreError};
  }
  async snapshot(db:DatabaseSync,prefix:'manual'|'pre-upgrade'='manual') {
    await mkdir(this.backups,{recursive:true});
    const name=savedName(prefix);
    await this.save(db,join(this.backups,name));
    return name;
  }
  async listing() {
    try {
      const list=await readdir(this.backups,{withFileTypes:true});
      return await Promise.all(list.filter(entry=>entry.isFile()&&copyPattern.test(entry.name)).map(async entry=>{
        const info=await stat(join(this.backups,entry.name));
        return {name:entry.name,bytes:info.size,time:Math.round(info.mtimeMs)};
      })).then(items=>items.sort((a,b)=>b.time-a.time));
    } catch(error) {if(errorCode(error)==='ENOENT')return [];throw error;}
  }
  async export(db:DatabaseSync,path:string) {
    if(!isAbsolute(path)||[this.location,this.pending(),...this.legacy].some(p=>p.toLowerCase()===path.toLowerCase()))throw Error('Chọn vị trí khác để xuất dữ liệu.');
    if(await regular(path))throw Error('Tệp xuất đã tồn tại. Hãy chọn tên tệp mới.');
    await this.save(db,path);
  }
  async queueRestore(selection:string,external=false) {
    const path=external?selection:join(this.backups,basename(selection));
    if(external?!isAbsolute(path):!copyPattern.test(selection))throw Error('Tên bản sao lưu không hợp lệ.');
    if(path.toLowerCase()===this.location.toLowerCase())throw Error('Chọn bản sao thay cho dữ liệu đang hoạt động.');
    await this.verifiedPath(path);
    const db=openRead(path);
    try {await this.save(db,this.pending());}
    finally{db.close();}
  }
  async receipt(value:object) {
    await writeFile(join(this.root,'migration.json'),JSON.stringify({at:new Date().toISOString(),...value},null,2),'utf8');
  }
}
