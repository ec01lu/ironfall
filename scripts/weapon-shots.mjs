import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
page.on('pageerror',e=>console.log('ERR',e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000); await page.click('#btn-deploy'); await page.waitForTimeout(300); await page.click('#btn-start'); await page.waitForTimeout(4000);
for(const id of ['rifle','smg','shotgun','dmr','sniper','pistol','revolver']){
  await page.evaluate((id)=>{const g=game; const prim=['rifle','smg','shotgun','dmr','sniper'].includes(id)?id:g.loadout.primary; const sec=['pistol','revolver'].includes(id)?id:g.loadout.secondary; g.loadout={primary:prim,secondary:sec}; g.arsenal.setLoadout(prim,sec); g.selectSlot(['pistol','revolver'].includes(id)?2:3); g.arsenal.select(id); g.arsenal.current.raised=1;},id);
  await page.waitForTimeout(700);
  await page.screenshot({path:`/tmp/opencode/w-${id}.png`});
}
// ADS rifle real
await page.evaluate(()=>{const g=game; g.loadout={primary:'rifle',secondary:'pistol'}; g.arsenal.setLoadout('rifle','pistol'); g.selectSlot(3); g.arsenal.select('rifle');});
await page.mouse.down({button:'right'}); await page.waitForTimeout(4000); await page.screenshot({path:'/tmp/opencode/ads-rifle.png'}); await page.mouse.up({button:'right'});
await browser.close();
