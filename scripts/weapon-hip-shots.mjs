import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
page.on('pageerror',e=>console.log('ERR',e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.evaluate(()=>game.startNew('kilo','rifle','pistol'));
await page.waitForTimeout(2000);
for (const id of ['rifle','sniper','smg','shotgun','dmr','pistol','revolver']) {
  await page.evaluate((id)=>{const g=game; g.debug.equip(id); g.debug.aim(false);}, id);
  await page.waitForTimeout(1300);
  await page.screenshot({path:`/tmp/opencode/hip-${id}.png`});
}
await browser.close();
