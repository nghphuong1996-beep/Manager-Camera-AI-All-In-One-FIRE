const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFile}=require('node:fs/promises');
const ts=require('typescript');
async function load(path){
 const text=await readFile(path,'utf8'),out={};
 new Function('exports',ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(out);
 return out;
}
test('Each smart layout covers its region with no overlap at 100%, 125% and 150% density',async()=>{
 const {solveLayout}=await load('src/ui/layout115.ts'),{pixelRect}=await load('src/ui/edges116.ts');
 for(const dpr of [1,1.25,1.5])for(const size of [[1385.72,761.2],[1583,903],[1047.65,843.31]])for(let n=1;n<=25;n++){
  const bounds={x:218.421875,y:141.203125,width:size[0],height:size[1],dpr};
  for(const mode of ['auto','equal','priority','mixed','four',...(n===13?['thirteen']:[])]){
   const cells=solveLayout(n,n,mode,bounds.width/bounds.height).map(c=>pixelRect(c,bounds));
   assert.equal(cells.length,n);
   assert.ok(Math.abs(cells.reduce((sum,c)=>sum+c.width*c.height,0)-bounds.width*bounds.height)<.00001,JSON.stringify({dpr,n,mode,cells}));
   for(let i=0;i<cells.length;i++){
    const c=cells[i];
    assert.ok(c.left>=0&&c.top>=0&&c.width>0&&c.height>0&&c.left+c.width<=bounds.width+1e-7&&c.top+c.height<=bounds.height+1e-7);
    for(const z of cells.slice(i+1))assert.ok(Math.min(c.left+c.width,z.left+z.width)-Math.max(c.left,z.left)<1e-7||
     Math.min(c.top+c.height,z.top+z.height)-Math.max(c.top,z.top)<1e-7);
   }
  }
 }
});
