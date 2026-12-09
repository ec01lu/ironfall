import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.click('#btn-deploy'); await page.waitForTimeout(300);
await page.click('.op-card[data-op="blackout"]');
await page.click('#deploy-primary .weapon-card[data-weapon="sniper"]');
await page.click('#deploy-secondary .weapon-card[data-weapon="revolver"]');
await page.click('#btn-start'); await page.waitForTimeout(3000);
// real ADS
await page.mouse.down({button:'right'}); await page.waitForTimeout(5000);
let st = await page.evaluate(()=>({adsT:game.arsenal.current.adsT, scoped:game.arsenal.current.scoped, fov:game.player.fov, mag:game.arsenal.current.mag}));
console.log('scope', JSON.stringify(st));
await page.screenshot({path:'/tmp/opencode/scope2.png'});
await page.mouse.up({button:'right'});
// fire each weapon at nearest enemy via direct pipeline
const results = await page.evaluate(async ()=>{
  const g = window.game;
  const out = {};
  const aimAt = (e)=>{
    const dx=e.pos.x-g.player.pos.x, dz=e.pos.z-g.player.pos.z;
    const dy=(e.pos.y+1.2)-g.camera.position.y;
    g.player.yaw=Math.atan2(-dx,-dz);
    g.player.pitch=Math.atan2(dy,Math.hypot(dx,dz));
    g.player.updateCamera(0.016); g.camera.updateMatrixWorld();
  };
  const near = ()=>g.enemies.filter(e=>!e.dead).sort((a,b)=>a.pos.distanceTo(g.player.pos)-b.pos.distanceTo(g.player.pos))[0];
  for (const id of ['rifle','sniper','smg','shotgun','dmr','pistol','revolver']) {
    const e = near(); if(!e) break;
    g.loadout.primary = ['rifle','sniper','smg','shotgun','dmr'].includes(id)?id:g.loadout.primary;
    g.loadout.secondary = ['pistol','revolver'].includes(id)?id:g.loadout.secondary;
    g.arsenal.setLoadout(g.loadout.primary,g.loadout.secondary);
    g.mode='gun'; g.selectedSlot = ['pistol','revolver'].includes(id)?2:3;
    g.arsenal.select(id); g.arsenal.current.raised=1; g.arsenal.current.adsT=1;
    g.arsenal.current.mag = g.arsenal.current.def.magSize;
    // place near enough to guarantee a clear shot, on flat ground
    g.player.spawn(e.pos.x+8, e.pos.z+8, 0);
    aimAt(e);
    const before={hp:e.hp, dead:e.dead, shots:g.stats.shots};
    const def=g.arsenal.current.def;
    g['onWeaponFire']({weapon:g.arsenal.current, projectile:def.projectile, spread:0});
    await new Promise(r=>setTimeout(r, 1200));
    out[id]={before, after:{hp:e.hp, dead:e.dead, shots:g.stats.shots, mag:g.arsenal.current.mag}, dist:Math.round(e.pos.distanceTo(g.player.pos))};
  }
  return out;
});
console.log('weapons', JSON.stringify(results,null,1));
console.log('errors', errs);
await browser.close();
