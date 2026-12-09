import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
page.on('pageerror', e=>console.log('ERR',e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(7000);
await page.evaluate(()=>window.game.debug.start());
await page.waitForTimeout(1500);
const info = await page.evaluate(()=>{
  const g=window.game; let n=0; let t=0;
  g.scene.traverse((o)=>{ if(o.isMesh){ t++; if(o.name==='terrain'){o.visible=false;n++;} } });
  return {n,t};
});
console.log('hidden', info);
await page.waitForTimeout(600);
await page.screenshot({path:'/tmp/opencode/hide-terrain.png'});
await browser.close();
