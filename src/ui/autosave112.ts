import {useEffect,useRef,useState} from 'react';

export function useAutoSave<T>(value:T,valid:boolean,write:(value:T)=>Promise<unknown>,ready=true){
 const last=useRef<string|undefined>(undefined);
 const callback=useRef(write);
 const pending=useRef<Promise<unknown>>(Promise.resolve());
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const revision=useRef(0);
 const exited=useRef(false);
 const [label,setLabel]=useState('');
 callback.current=write;
 const fingerprint=JSON.stringify(value);
 function flush(){
  clearTimeout(timer.current);
  if(!ready||!valid||last.current===fingerprint)return pending.current;
  last.current=fingerprint;
  const request=revision.current;
  if(!exited.current)setLabel('Đang lưu…');
  const action=()=>callback.current(value);
  pending.current=pending.current.then(action,action).then(()=>{
   if(revision.current===request&&!exited.current)setLabel('Đã lưu');
  },error=>{
   if(revision.current===request&&!exited.current){last.current=undefined;setLabel('Lỗi lưu · '+error.message);}
  });
  return pending.current;
 }
 useEffect(()=>{
  if(!ready)return;
  if(last.current===undefined&&!label){last.current=fingerprint;return;}
  if(last.current===fingerprint)return;
  const request=++revision.current;
  if(!valid){setLabel('Đang chờ dữ liệu hợp lệ');return;}
  setLabel('Đang chờ lưu…');timer.current=setTimeout(()=>void flush(),450);
  return ()=>{if(request===revision.current)clearTimeout(timer.current);};
 },[fingerprint,valid,ready]);
 const latest=useRef(flush);latest.current=flush;
 useEffect(()=>{exited.current=false;return()=>{exited.current=true;void latest.current();};},[]);
 // Controls can flush the latest validated value when submitted or when they lose focus.
 return {label,flush};
}
