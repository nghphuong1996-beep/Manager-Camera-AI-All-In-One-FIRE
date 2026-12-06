import {lstat} from 'node:fs/promises';
import {Media,run} from './media';
import type {Store} from './store';
import {writeFire} from './settings112';
export async function probeVideo(media:Pick<Media,'ffprobe'|'ffmpeg'>,path:string,decode=false){
 const info=await lstat(path);
 if(!info.isFile()||info.isSymbolicLink()||info.size===0)throw Error('Tệp video trống hoặc đường dẫn không hợp lệ.');
 const result=await run(media.ffprobe,['-v','error','-show_entries','stream=codec_type,codec_name,duration:format=duration','-of','json',path],9000);
 if(!result.ok)throw Error('Không đọc được thông tin video.');
 const doc=JSON.parse(result.out),streams:{codec_type?:string;codec_name?:string;duration?:string}[]=Array.isArray(doc.streams)?doc.streams:[],video=streams.find(v=>v.codec_type==='video');
 const duration=Number(doc.format?.duration||video?.duration);
 if(!video||!Number.isFinite(duration)||duration<=0)throw Error('Tệp thiếu luồng video hoặc thời lượng hợp lệ.');
 if(decode&&!(await run(media.ffmpeg,['-nostdin','-v','error','-xerror','-i',path,'-map','0:v:0','-frames:v','1','-f','null','-'],12000)).ok)
  throw Error('Không giải mã được khung hình đầu của video.');
 return {duration,codec:String(video.codec_name),audio:String(streams.find(v=>v.codec_type==='audio')?.codec_name||''),bytes:info.size};
}

export type RunMeta={cameraId:string;name:string;root:string;kind?:'always'|'manual'};
export type AssetMeta={cameraId:string;eventId:string;root:string;time:number};
export const rememberRun=(store:Store,runId:string,value:RunMeta)=>writeFire(store.db,'run:'+runId,value);
export const rememberAsset=(store:Store,id:string,value:AssetMeta)=>writeFire(store.db,'asset:'+id,value);
export const eventMode=(mode:string)=>['motion','person','event','hybrid'].includes(mode);
