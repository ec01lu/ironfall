import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error'){errs.push(m.text());console.log('CONSOLE',m.text().slice(0,200));}});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.evaluate(()=>{game.startNew('kilo','rifle','pistol'); game.arsenal.allowed=null; game.debug.clearEnemies(); game.debug.teleport(26,40,0,0); game.debug.ammoFill();});
await page.waitForTimeout(1500);
const ids=['rifle','sniper','smg','shotgun','dmr','pistol','revolver'];
const results=[];
for (const id of ids) {
  const r = await page.evaluate(async (id)=>{
    const g=game;
    g.debug.clearEnemies();
    const px=g.player.pos.x, pz=g.player.pos.z;
    const t=g.debug.spawnTarget(px, pz-18);
    t.fireTimer=1e9; t.reaction=1e9; t.alertTo=()=>{};
    g.debug.equip(id);
    const w=g.arsenal.current;
    g.debug.aimAt(t.pos.x, t.pos.y+1.25, t.pos.z);
    g.debug.aim(true);
    await new Promise(r=>setTimeout(r,900));
    const hp0=t.hp, shots0=w.shotsFired;
    const auto = w.def.kind==='auto';
    if (auto) {
      g.debug.fire(true); await new Promise(r=>setTimeout(r,450)); g.debug.fire(false);
    } else {
      const n = w.def.kind==='bolt' ? 2 : 3;
      for (let i=0;i<n;i++){ g.debug.fire(true); await new Promise(r=>setTimeout(r,80)); g.debug.fire(false); await new Promise(r=>setTimeout(r, w.def.kind==='bolt'?1200:600)); }
    }
    await new Promise(r=>setTimeout(r,1600));
    const out={id, weapon:w.def.name, hp0, hp1:Math.max(0,Math.round(t.hp)), dead:t.dead, shots:w.shotsFired-shots0, mag:w.mag, adsT:+w.adsT.toFixed(2)};
    g.debug.aim(false);
    // Reload test.
    w.mag=1; w.reserve=Math.max(w.reserve, w.def.magSize*2);
    w.reload();
    await new Promise(r=>setTimeout(r, (w.def.reloadTime+1.2)*1000));
    out.reloadMag=w.mag;
    g.debug.clearEnemies();
    return out;
  }, id);
  results.push(r); console.log(JSON.stringify(r));
}
console.log('ERRORS',errs.length);
await browser.close();
