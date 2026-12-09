import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text().slice(0,300));});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.screenshot({path:'/tmp/opencode/final-menu.png'});
await page.click('#btn-deploy'); await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/opencode/final-deploy.png'});
await page.click('.op-card[data-op="kilo"]'); await page.click('#deploy-primary .weapon-card[data-weapon="rifle"]'); await page.click('#btn-start');
await page.waitForTimeout(4500); await page.screenshot({path:'/tmp/opencode/final-kilo.png'});
// scope
await page.evaluate(()=>{const g=game; g.loadout={primary:'sniper',secondary:'pistol'}; g.arsenal.setLoadout('sniper','pistol'); g.selectSlot(3); g.arsenal.select('sniper'); g.arsenal.current.raised=1; const t={x:0,z:-60}; const dx=t.x-g.player.pos.x,dz=t.z-g.player.pos.z; g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=0; g.player.updateCamera(0.016); g.camera.updateMatrixWorld(); g.debug.aim(true);});
await page.waitForTimeout(5000); await page.screenshot({path:'/tmp/opencode/final-scope.png'});
await page.evaluate(()=>game.debug.aim(false));
// night
await page.evaluate(()=>game.startNew('blackout','smg','revolver')); await page.waitForTimeout(3500);
await page.keyboard.press('KeyF'); await page.waitForTimeout(1200);
await page.screenshot({path:'/tmp/opencode/final-night.png'});
// last stand
await page.evaluate(()=>game.startNew('laststand','shotgun','pistol')); await page.waitForTimeout(3500);
await page.screenshot({path:'/tmp/opencode/final-laststand.png'});
console.log('state', JSON.stringify(await page.evaluate(()=>game.debug.state())));
console.log('errors', errs);
await browser.close();
