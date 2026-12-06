import type {Cell} from './layout115';

export type GridBounds={x:number;y:number;width:number;height:number;dpr:number};
export function pixelRect(cell:Cell,bounds:GridBounds){
 const {x,y,width,height,dpr}=bounds;
 const boundary=(ratio:number,span:number,offset:number)=>{
  if(ratio<=1e-8)return 0;
  if(ratio>=1-1e-8)return span;
  return Math.min(span,Math.max(0,Math.round((offset+ratio*span)*dpr)/dpr-offset));
 };
 const left=boundary(cell.x,width,x),right=boundary(cell.x+cell.w,width,x);
 const top=boundary(cell.y,height,y),bottom=boundary(cell.y+cell.h,height,y);
 return {left,top,width:right-left,height:bottom-top};
}
