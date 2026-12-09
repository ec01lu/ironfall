import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:800,height:450} });
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(6000);
await page.evaluate(()=>window.game.debug.start());
await page.waitForTimeout(1000);
const out = await page.evaluate(()=>{
  const g=window.game, hf=g.hf;
  const sx=26,sz=118, sy=hf.height(sx,sz)+1.66;
  const tx=0,tz=-158, ty=hf.height(tx,tz)+35;
  const rows=[]; let maxBlock=-999, blockAt=0;
  for(let i=0;i<=100;i++){
    const t=i/100, x=sx+(tx-sx)*t, z=sz+(tz-sz)*t;
    const lineY=sy+(ty-sy)*t;
    const h=hf.height(x,z);
    const clear=lineY-h;
    if(clear<maxBlock){maxBlock=clear;blockAt=t;}
    if(i%10===0) rows.push({t:+t.toFixed(1),x:Math.round(x),z:Math.round(z),h:+h.toFixed(1),line:+lineY.toFixed(1),clear:+clear.toFixed(1)});
  }
  return {sy,ty,rows,maxBlock:+maxBlock.toFixed(1),blockAt:+blockAt.toFixed(2),compoundH:hf.height(0,-158),spawnH:hf.height(26,118)};
});
console.log(JSON.stringify(out,null,1));
await browser.close();
