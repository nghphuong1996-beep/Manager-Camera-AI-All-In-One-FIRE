import {useEffect,useState} from 'react';
import {Video} from 'lucide-react';
import {call} from './types';

type Thumbnail={id:string;at:number;data:string};
const date=new Intl.DateTimeFormat('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'medium'});

export function useDeviceThumbnails(ids:string[]){
 const key=ids.join(','),[images,setImages]=useState<Record<string,Thumbnail>>({});
 useEffect(()=>{
  const cameras=key?key.split(','):[],groups:string[][]=[];
  for(let i=0;i<cameras.length;i+=40)groups.push(cameras.slice(i,i+40));
  let mounted=true,waiting=false;
  const refresh=async()=>{
   if(waiting||!groups.length)return;
   waiting=true;
   try{
    const rows=(await Promise.all(groups.map(group=>call<Thumbnail[]>('cameraThumbnails',group)))).flat();
    if(mounted)setImages(Object.fromEntries(rows.map(row=>[row.id,row])));
   }catch{/* Keep the last displayed frames while data is unavailable. */}
   finally{waiting=false;}
  };
  void refresh();
  const timer=window.setInterval(()=>void refresh(),22000);
  return()=>{mounted=false;clearInterval(timer);};
 },[key]);
 return images;
}

export function DeviceThumbnail({image,name,online}:{image?:Thumbnail;name:string;online:boolean}){
 return <figure className="device-thumbnail" title={image?date.format(image.at):undefined}>
  {image?<><img src={image.data} loading="lazy" alt={'Khung hình gần nhất của '+name}/>
   <figcaption>{online?'':'Ảnh lưu · '}<time dateTime={new Date(image.at).toISOString()}>{date.format(image.at)}</time></figcaption></>:
   <span><Video size={19}/> Chưa có ảnh</span>}
 </figure>;
}
