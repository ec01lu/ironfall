import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(7000);
await page.evaluate(()=>window.game.debug.start());
await page.waitForTimeout(1500);
const mode = process.env.HIDE || 'shadows';
await page.evaluate((mode)=>{
  const g=window.game;
  g.scene.traverse((o)=>{
    if(!o.isMesh) return;
    const m=Array.isArray(o.material)?o.material[0]:o.material;
    const isPlane=o.geometry.type.includes('Plane');
    const col=m&&m.color?m.color.getHex():-1;
    if(mode==='shadows' && isPlane && col===0x000000) o.visible=false;
    if(mode==='signs' && isPlane && col===0xffffff) o.visible=false;
    if(mode==='planes' && isPlane) o.visible=false;
  });
}, mode);
await page.waitForTimeout(800);
await page.screenshot({path:'/tmp/opencode/hide-'+mode+'.png'});
await browser.close();
