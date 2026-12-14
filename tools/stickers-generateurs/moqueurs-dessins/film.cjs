const { chromium } = require('playwright'); const fs=require('fs'); const {execFileSync}=require('child_process');
const T=128, COLS=12, FPS=12.5, N=30;
(async()=>{
 const fams=['objets','bestioles','mochi','mots','instants','glyphes'];
 const b=await chromium.launch();
 for (const fam of fams){
  execFileSync('node',['/tmp/atl/sheet.mjs',String(T),String(COLS),fam]);
  const order=JSON.parse(fs.readFileSync('/tmp/atl/order.json','utf8'));
  const rows=Math.ceil(order.length/COLS);
  const p=await b.newPage({viewport:{width:T*COLS,height:T*rows}});
  await p.goto('file:///tmp/atl/sheet.html'); await p.waitForTimeout(1200);
  await p.evaluate(()=>document.getAnimations().forEach(a=>a.pause()));
  const dir=`/tmp/atl/f-${fam}`; fs.rmSync(dir,{recursive:true,force:true}); fs.mkdirSync(dir);
  for(let i=0;i<N;i++){ await p.evaluate(t=>document.getAnimations().forEach(a=>{a.currentTime=t}), i*1000/FPS); await p.screenshot({path:`${dir}/${String(i).padStart(3,'0')}.png`,omitBackground:true}); }
  fs.writeFileSync(`${dir}/order.json`, JSON.stringify({order,cols:COLS,rows,T}));
  await p.close();
  execFileSync('ffmpeg',['-y','-loglevel','error','-framerate',String(FPS),'-i',`${dir}/%03d.png`,'-c:v','libwebp_anim','-lossless','0','-q:v','60','-compression_level','4','-loop','0',`/home/user/stk-canvas/sheet-${fam}.webp`]);
  console.log(fam, order.length, fs.statSync(`/home/user/stk-canvas/sheet-${fam}.webp`).size);
 }
 await b.close();
})();
