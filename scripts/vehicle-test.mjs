import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>errs.push(e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
const out = await page.evaluate(async ()=>{
  const g=game; g.startNew('kilo','rifle','pistol'); g.debug.clearEnemies();
  await new Promise(r=>setTimeout(r,800));
  const v=g.vehicles[0];
  const near=g.collision.near(v.pos.x, v.pos.z, 4).length;
  g.debug.teleport(v.pos.x, v.pos.z+3, 0, 0);
  await new Promise(r=>setTimeout(r,400));
  g['interact']();
  await new Promise(r=>setTimeout(r,300));
  const entered=!!g.driving;
  const p0=v.pos.clone();
  const samples=[];
  g.input.keys.add('KeyW');
  for (let i=0;i<8;i++){ await new Promise(r=>setTimeout(r,400)); samples.push(+v.speedKmh.toFixed(1)); }
  g.input.keys.delete('KeyW');

  const moved=+v.pos.distanceTo(p0).toFixed(2);
  g.input.keys.add('KeyA'); await new Promise(r=>setTimeout(r,800)); g.input.keys.delete('KeyA');
  const yaw=+v.yaw.toFixed(2);
  g.debug.press('KeyE'); await new Promise(r=>setTimeout(r,700));
  return {near, entered, moved, samples, yaw, exited:!g.driving};
});
await page.screenshot({path:'/tmp/opencode/vehicle-drive.png'});
console.log(JSON.stringify(out));
console.log('ERRORS',errs.length);
await browser.close();
