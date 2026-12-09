import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>errs.push(e.message));
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
const out = await page.evaluate(async ()=>{
  const g=game; g.startNew('kilo','rifle','pistol'); g.debug.clearEnemies();
  await new Promise(r=>setTimeout(r,1200));
  const t=g.debug.spawnTarget(g.player.pos.x, g.player.pos.z-16);
  t.fireTimer=1e9; t.reaction=1e9; t.alertTo=()=>{};
  g.debug.equip('pistol');
  const s0=g.score, shots0=g.arsenal.current.shotsFired;
  g.debug.aim(true); g.debug.aimAt(t.pos.x, t.pos.y+1.89, t.pos.z);
  await new Promise(r=>setTimeout(r,700));
  for (let i=0;i<4 && !t.dead;i++){ g.debug.fire(true); await new Promise(r=>setTimeout(r,90)); g.debug.fire(false); await new Promise(r=>setTimeout(r,520)); }
  g.debug.aim(false);
  await new Promise(r=>setTimeout(r,300));
  return {dead:t.dead, headVisible:t.headPivot.visible, scoreDelta:g.score-s0, kills:g.stats.kills, heads:g.stats.heads, shots:g.arsenal.current.shotsFired-shots0};
});
console.log('HEADSHOT', JSON.stringify(out));
console.log('ERRORS', errs.length);
await browser.close();
