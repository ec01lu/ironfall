import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(10000);
await page.screenshot({path:'/tmp/opencode/ds-menu-a.png'});
await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/opencode/ds-menu-b.png'});
await page.click('#btn-deploy'); await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/opencode/ds-deploy-a.png'});
await page.click('.op-card[data-op="kilo"]'); await page.click('#btn-start'); await page.waitForTimeout(3500);
// Red dot
await page.evaluate(()=>{const g=game; g['acquireWeapon']('rifle'); g.debug.aim(true);});
await page.waitForTimeout(4500);
await page.screenshot({path:'/tmp/opencode/ds-reddot-a.png'});
await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/opencode/ds-reddot-b.png'});
// ACOG
await page.evaluate(()=>{game['acquireWeapon']('dmr');});
await page.waitForTimeout(4000);
await page.screenshot({path:'/tmp/opencode/ds-acog-a.png'});
await page.waitForTimeout(900);
await page.screenshot({path:'/tmp/opencode/ds-acog-b.png'});
// Scope
await page.evaluate(()=>{game['acquireWeapon']('sniper');});
await page.waitForTimeout(4000);
await page.screenshot({path:'/tmp/opencode/ds-scope-a.png'});
await page.evaluate(()=>{game.debug.aim(false);});
await page.waitForTimeout(1200);
// Vehicle
await page.evaluate(async ()=>{const g=game; const v=g.vehicles[0]; g.debug.teleport(v.pos.x, v.pos.z+3, 0, 0); await new Promise(r=>setTimeout(r,500)); g['interact'](); await new Promise(r=>setTimeout(r,400)); g.input.keys.add('KeyW');});
await page.waitForTimeout(2400);
await page.screenshot({path:'/tmp/opencode/ds-drive-a.png'});
await page.evaluate(()=>{game.input.keys.delete('KeyW'); game.debug.press('KeyE');});
await page.waitForTimeout(800);
// Headshot gore
await page.evaluate(async ()=>{const g=game; g.debug.clearEnemies(); g.debug.teleport(26,40,0,0); await new Promise(r=>setTimeout(r,700)); const t=g.debug.spawnTarget(g.player.pos.x, g.player.pos.z-9); t.fireTimer=1e9; t.reaction=1e9; t.alertTo=()=>{}; g['acquireWeapon']('rifle'); g.debug.aim(true); const V=t.pos.constructor; const hp=t.headPivot.getWorldPosition(new V()).add(new V(0,0.17,0)); g.debug.aimAt(hp.x,hp.y,hp.z); await new Promise(r=>setTimeout(r,900)); g.debug.fire(true); await new Promise(r=>setTimeout(r,80)); g.debug.fire(false);});
await page.waitForTimeout(180);
await page.screenshot({path:'/tmp/opencode/ds-gore-a.png'});
await page.waitForTimeout(220);
await page.screenshot({path:'/tmp/opencode/ds-gore-b.png'});
await page.waitForTimeout(300);
await page.screenshot({path:'/tmp/opencode/ds-gore-c.png'});
console.log('ERRORS',errs.length);
await browser.close();
