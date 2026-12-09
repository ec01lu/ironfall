import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
page.on('pageerror',e=>console.log('ERR',e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(10000);
await page.evaluate(()=>{const g=game; g.startNew('kilo','rifle','pistol'); g.debug.clearEnemies();});
await page.waitForTimeout(2000);
for (const [id,file] of [['rifle','reddot'],['dmr','acog']]) {
  await page.evaluate((id)=>{const g=game; g['acquireWeapon'](id); g.debug.aim(true); document.getElementById('banner').classList.remove('show');}, id);
  await page.waitForTimeout(2600);
  await page.evaluate(()=>{document.getElementById('banner').classList.remove('show'); document.querySelectorAll('.toast').forEach(t=>t.remove());});
  await page.waitForTimeout(500);
  await page.screenshot({path:`/tmp/opencode/ds-${file}-final.png`});
  await page.evaluate(()=>game.debug.aim(false));
  await page.waitForTimeout(700);
}
await browser.close();
