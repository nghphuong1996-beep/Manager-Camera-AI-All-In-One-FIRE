export type LayoutMode='auto'|'equal'|'mixed'|'priority'|'four'|'thirteen';
export type FitMode='contain'|'cover'|'stretch';
export type Cell={x:number;y:number;w:number;h:number;large:boolean};
export const layoutNames:Record<LayoutMode,string>={auto:'Tự động',equal:'Đồng đều',mixed:'Hai ô lớn',priority:'Một ô lớn',four:'Bốn ô lớn',thirteen:'13 ô lớn và nhỏ'};
const cell=(x:number,y:number,w:number,h:number,cols:number,rows:number,large=false):Cell=>({x:x/cols,y:y/rows,w:w/cols,h:h/rows,large});
export function thirteen():Cell[]{
 return [...[0,2].flatMap(y=>[0,2].map(x=>cell(x,y,2,2,5,5,true))),
  ...Array.from({length:4},(_,y)=>cell(4,y,1,1,5,5)),
  ...Array.from({length:5},(_,x)=>cell(x,4,1,1,5,5))];
}
function equal(count:number,rows:number){
 const regular=Math.floor(count/rows),extra=count%rows;
 return Array.from({length:rows},(_,y)=>{
  const columns=regular+Number(y<extra);
  return Array.from({length:columns},(_,x)=>cell(x,y,1,1,columns,rows,count===1));
 }).flat();
}
function mixed(count:number,cols:number,rows:number,large:number){
 if(cols*rows!==count+3*large||cols<2||rows<2||Math.floor(cols/2)*Math.floor(rows/2)<large)return [];
 const used=new Set<number>(),cells:Cell[]=[];
 for(let row=0;row+1<rows&&cells.length<large;row+=2)for(let col=0;col+1<cols&&cells.length<large;col+=2){
  cells.push(cell(col,row,2,2,cols,rows,true));
  for(const y of [row,row+1])for(const x of [col,col+1])used.add(y*cols+x);
 }
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++)if(!used.has(y*cols+x)&&cells.length<count)cells.push(cell(x,y,1,1,cols,rows));
 return cells;
}
function splitLayout(n:number,large:number,vertical:boolean,split:number,smallRows:number){
 const focus=equal(large,large===4?2:vertical?1:large);
 const rest=equal(n-large,smallRows);
 if(vertical)return [...focus.map(c=>({...c,w:c.w*split,x:c.x*split,large:true})),
  ...rest.map(c=>({...c,w:c.w*(1-split),x:split+c.x*(1-split),large:false}))];
 return [...focus.map(c=>({...c,h:c.h*split,y:c.y*split,large:true})),
  ...rest.map(c=>({...c,h:c.h*(1-split),y:split+c.y*(1-split),large:false}))];
}
export function solveLayout(size:number,total:number,mode:LayoutMode,stageAspect:number,aspects:number[]=[]){
 const n=mode==='thirteen'?13:size||Math.max(1,Math.min(25,total));
 const ar=Math.max(.4,Math.min(5,stageAspect||16/9));
 if(mode==='thirteen'||mode==='auto'&&(size===13||!size&&total>=10&&total<=12&&ar>=1.48&&ar<=2.35))return thirteen();
 const layouts:Cell[][]=[];
 for(let r=1;r<=Math.min(n,8);r++)layouts.push(equal(n,r));
 const large=mode==='mixed'?2:mode==='four'?4:1;
 if(mode==='priority'||mode==='mixed'||mode==='four'||mode==='auto'&&n>=5&&n<=15){
  const candidates:Cell[][]=[];
  for(let rows=2;rows<=8;rows++)for(let cols=2;cols<=8;cols++){
   const proposal=mixed(n,cols,rows,large);
   if(proposal.length===n)candidates.push(proposal);
  }
  if(n>large){
   for(const vertical of [true,false])for(const rate of [.52,.6,.67,.73])for(let rows=1;rows<=Math.min(n-large,6);rows++){
    candidates.push(splitLayout(n,large,vertical,rate,rows));
   }
  }
  if(candidates.length&&mode!=='auto')layouts.length=0;
  layouts.push(...candidates);
 }
 const score=(cells:Cell[])=>cells.reduce((sum,c,i)=>{
  const ratio=c.w*ar/c.h,wanted=aspects[i]||16/9,reserve=i<total?1:.6;
  const useful=Math.min(ratio/wanted,wanted/ratio);
  return sum+c.w*c.h*reserve*(useful-(ratio<1.24?.13:0));
 },0);
 return layouts.reduce((best,cells)=>score(cells)>score(best)+.0001?cells:best);
}
