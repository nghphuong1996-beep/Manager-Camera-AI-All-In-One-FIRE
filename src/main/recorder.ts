import { spawn, ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Camera, idPattern, Recording, scheduled } from './model';
import { Media } from './media';
import {probeVideo,rememberRun} from './recording113';
import { Store } from './store';

const filePattern = /^([a-f0-9-]{36})_(\d{8})\.mp4$/i;
type Run = {run:string; cameraId:string; name:string; root:string};
type Active = Run & {child:ChildProcess; done:Promise<void>; last:number; stopping:boolean};
export async function managedClip(row: Pick<Recording,'path'|'root'> & Partial<Pick<Recording,'bytes'|'start'|'fileBirth'>>) {
  const dir = await realpath(row.root);
  if (basename(dir) !== 'IMOU-FIRE-Recordings' || dir.toLowerCase() !== row.root.toLowerCase()
      || dirname(row.path).toLowerCase() !== dir.toLowerCase() || !filePattern.test(basename(row.path))) throw Error('Tệp nằm ngoài thư mục ghi hình được quản lý.');
  const info = await lstat(row.path);
  if (!info.isFile() || info.isSymbolicLink() || (await realpath(row.path)).toLowerCase() !== row.path.toLowerCase()) throw Error('Tệp ghi hình không hợp lệ.');
  if (row.bytes !== undefined && (info.size !== row.bytes || Math.round(info.birthtimeMs) !== (row.fileBirth??row.start))) throw Error('Tệp ghi đã bị thay thế hoặc chỉnh sửa.');
  return info;
}
export class Recorder {
  private jobs = new Map<string,Active>();
  private manual = new Set<string>();
  private retry = new Map<string,number>();
  private failures = new Map<string,number>();
  private states = new Map<string,string>();
  private interval?: ReturnType<typeof setInterval>;
  private cycle?: Promise<void>;
  private closing = false;
  private nextRetention = 0;
  constructor(private store:Store,private media:Media) {}
  start() {
    this.tick();
    this.interval = setInterval(() => this.tick(),2500);
  }
  private tick() {
    if (!this.cycle && !this.closing) {
      this.cycle=this.update().catch(() => {}).finally(() => {this.cycle=undefined;});
    }
  }
  status() {
    return this.store.cameras().map(c => ({
      id:c.id, manual:this.manual.has(c.id), state:!this.manual.has(c.id)&&(c.recordEnabled===false||c.mode==='off')?'Tắt ghi hình':this.states.get(c.id) || 'Chờ ghi'
    }));
  }
  toggle(id:string, enabled:boolean) {
    if (!this.store.cameras().some(c => c.id === id)) throw Error('Camera không tồn tại.');
    if (enabled && this.store.linked(id))throw Error('Kênh này dùng ghi hình của camera LAN đã liên kết.');
    if (enabled && !this.store.settings().root) throw Error('Chọn ổ hoặc thư mục lưu trong Cài đặt trước khi ghi.');
    if (enabled) this.manual.add(id); else this.manual.delete(id);
    this.retry.delete(id); this.failures.delete(id); this.tick();
  }
  reset(id:string, keepManual = false) {
    if (!keepManual) this.manual.delete(id); this.retry.delete(id); this.failures.delete(id); this.opening.delete(id);
    const job=this.jobs.get(id);
    if (job) this.stopJob(job);
  }
  async recover() {
    for (const record of this.store.runs()) {
      try { await this.index(record,true); this.store.endRun(record.run); }
      catch { /* Disk may be disconnected. Retry when it becomes available. */ }
    }
  }
  private async update() {
    const prefs=this.store.settings(), now=new Date();
    const desired=new Set<string>();
    const cameras=this.store.cameras();
    for (const c of cameras) {
      if (this.closing) return;
      if(this.store.linked(c.id)){this.states.set(c.id,'Ghi qua camera LAN đã liên kết');continue;}
      const automatic=c.recordEnabled!==false&&c.mode!=='off';
      const wanted=this.manual.has(c.id)||automatic&&(c.mode==='always'||c.mode==='schedule'&&scheduled(c,now));
      if (!wanted || !prefs.root) {
        if (wanted) this.states.set(c.id,'Chưa chọn thư mục lưu.');
        continue;
      }
      if (!c.hasPassword && c.brand==='ezviz') {this.states.set(c.id,'Chờ nhập Verification Code');continue;}
      desired.add(c.id);
      if (this.jobs.has(c.id) || (this.retry.get(c.id) || 0) > Date.now()) continue;
      this.states.set(c.id,'Đang mở luồng ghi');
      void this.open(c,prefs.root,prefs.segmentMinutes);
    }
    for (const [id,job] of this.jobs) {
      if (!desired.has(id)) this.stopJob(job);
      else if (!job.stopping && job.child.pid) {
        try {
          await this.index(job,false);
          if (Date.now()-job.last > 24000) this.stopJob(job);
        } catch { this.stopJob(job); }
      }
    }
    if (Date.now() >= this.nextRetention) {
      this.nextRetention=Date.now()+45000;
      const active = new Set([...this.jobs.values()].map(job => job.run));
      for (const item of this.store.runs()) {
        if (active.has(item.run)) continue;
        try { await this.index(item,true); this.store.endRun(item.run); } catch { /* Disk unavailable. */ }
      }
      await this.retain(prefs.retentionDays,prefs.maxGb);
    }
  }
  private opening = new Map<string, symbol>();
  private async open(c:Camera,parent:string,minutes:number) {
    if (this.opening.has(c.id)) return;
    const request=Symbol();
    this.opening.set(c.id,request);
    try {
      if (!isAbsolute(parent)) throw Error('Thư mục không hợp lệ.');
      const dir=join(await realpath(parent),'IMOU-FIRE-Recordings');
      await mkdir(dir,{recursive:true});
      const root=await realpath(dir);
      if (root.toLowerCase() !== dir.toLowerCase() || basename(root) !== 'IMOU-FIRE-Recordings') throw Error('Thư mục lưu đã chuyển hướng.');
      const device=this.store.device(c.id);
      if (this.media.authBlocked(device)) {
        this.states.set(c.id,'Xác thực bị từ chối · kiểm tra cấu hình');
        this.retry.set(c.id,Date.now()+60000);
        return;
      }
      const url=(await this.media.get(device,'hd')).rtsp;
      const lens=c.lensCrop;
      const video=lens ? ['-vf','crop=trunc(iw*'+lens.w+'/2)*2:trunc(ih*'+lens.h+'/2)*2:trunc(iw*'+lens.x+'/2)*2:trunc(ih*'+lens.y+'/2)*2',
        '-c:v','libopenh264','-b:v','2M','-threads','2'] : ['-c:v','copy'];
      const latest=this.store.camera(c.id);
      if(this.closing||this.opening.get(c.id)!==request||!latest||
        !this.manual.has(c.id)&&(latest.recordEnabled===false||latest.mode!=='always'&&(latest.mode!=='schedule'||!scheduled(latest,new Date()))))return;
      const runId=randomUUID();
      rememberRun(this.store,runId,{cameraId:c.id,name:c.name,root,kind:this.manual.has(c.id)?'manual':'always'});
      this.store.beginRun(runId,c,root);
      const child=spawn(this.media.ffmpeg,['-hide_banner','-loglevel','error','-stats_period','1','-progress','pipe:1',
        '-rtsp_transport','tcp','-timeout','10000000','-i',url,'-map','0:v:0','-map','0:a:0?',
        ...video,'-c:a','aac','-tag:v','0','-f','segment','-segment_time',String(minutes*60),
        '-segment_format','mp4','-segment_format_options','movflags=+frag_keyframe+empty_moov+default_base_moof','-reset_timestamps','1',
        join(root,runId+'_%08d.mp4')],{windowsHide:true,stdio:['pipe','pipe','ignore']});
      const job:Active={run:runId,root,cameraId:c.id,name:c.name,child,last:Date.now(),stopping:false,done:Promise.resolve()};
      this.jobs.set(c.id,job);
      child.stdin.on('error',()=>{});
      child.on('error',()=>{});
      child.stdout.on('data',value => {
        if (/frame=\s*[1-9]\d*/.test(String(value))) {job.last=Date.now(); this.states.set(c.id,'Đang ghi'); this.failures.delete(c.id);}
      });
      job.done=new Promise<void>(resolve => {
        child.once('close', async () => {
          try { await this.index(job,true); this.store.endRun(runId); } catch { /* Recover on next pass. */ }
          this.jobs.delete(c.id);
          const failures=(this.failures.get(c.id)||0)+1;
          if(!job.stopping) this.failures.set(c.id,failures);
          this.retry.set(c.id,Date.now()+(job.stopping?0:Math.min(180000,7000*2**Math.min(failures-1,5))));
          this.states.set(c.id,job.stopping ? 'Chờ ghi' : 'Mất luồng ghi · đang thử lại');
          resolve();
        });
      });
    } catch {
      this.states.set(c.id,'Không mở được luồng hoặc ổ lưu · đang thử lại');
      this.retry.set(c.id,Date.now()+7000);
    } finally {
      if (this.opening.get(c.id) === request) this.opening.delete(c.id);
    }
  }
  private stopJob(job:Active) {
    if (job.stopping) return;
    job.stopping=true; job.child.stdin?.write('q\n');
    const kill=setTimeout(() => {if (job.child.exitCode === null) job.child.kill();},3200);
    void job.done.finally(() => clearTimeout(kill));
  }
  private async index(job:Run,finished:boolean) {
    if (!idPattern.test(job.run) || (await realpath(job.root)).toLowerCase() !== job.root.toLowerCase() || basename(job.root)!=='IMOU-FIRE-Recordings') return;
    const files=(await readdir(job.root)).filter(name => name.startsWith(job.run+'_') && filePattern.test(name)).sort();
    if (!finished) files.pop();
    for (const file of files) {
      const id=basename(file,'.mp4');
      if (this.store.clip(id)) continue;
      const path=join(job.root,file);
      const stat=await managedClip({root:job.root,path});
      const meta=await probeVideo(this.media,path,true).catch(()=>undefined);
      if(!meta){this.states.set(job.cameraId,'Đoạn ghi chưa giải mã được · giữ tệp để kiểm tra');continue;}
      const duration=meta.duration;
      this.store.addClip({id,cameraId:job.cameraId,name:job.name,start:Math.round(stat.birthtimeMs),duration,bytes:stat.size,path,root:job.root});
    }
  }
  private async retain(days:number,maxGb:number) {
    const rows=this.store.recordings().reverse();
    const cutoff=Date.now()-days*86400000;
    let total=rows.reduce((sum,row) => sum+row.bytes,0);
    for (const row of rows) {
      if (row.start >= cutoff && total <= maxGb*1024**3) break;
      try {
        await managedClip(row);
        await unlink(row.path);
        this.store.dropClip(row.id); total-=row.bytes;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          // A disconnected drive must keep its index until it returns.
          try { await realpath(row.root); this.store.dropClip(row.id); total-=row.bytes; } catch { /* Disk unavailable. */ }
        }
      }
    }
  }
  async close() {
    this.closing=true;
    clearInterval(this.interval);
    this.opening.clear();
    for (const job of this.jobs.values()) this.stopJob(job);
    await Promise.race([Promise.all([this.cycle,...[...this.jobs.values()].map(job => job.done)]),delay(8000,undefined,{ref:false})]);
  }
}

