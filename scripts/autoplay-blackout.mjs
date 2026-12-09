import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE',m.text().slice(0,300));});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.click('#btn-deploy'); await page.waitForTimeout(300);
await page.click('.op-card[data-op="blackout"]');
await page.click('#deploy-primary .weapon-card[data-weapon="rifle"]');
await page.click('#btn-start'); await page.waitForTimeout(3000);
console.log('start', JSON.stringify(await page.evaluate(()=>game.debug.state())));
const result = await page.evaluate(async ()=>{
  const g=game; const log=[];
  const aimAt=(e,dist)=>{
    const dx=e.pos.x-g.player.pos.x, dz=e.pos.z-g.player.pos.z;
    const dy=(e.pos.y+1.2)-g.camera.position.y;
    g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=Math.atan2(dy,Math.hypot(dx,dz));
    g.player.updateCamera(0.016); g.camera.updateMatrixWorld();
  };
  for(let round=0; round<40; round++){
    const alive=g.enemies.filter(e=>!e.dead).sort((a,b)=>a.pos.distanceTo(g.player.pos)-b.pos.distanceTo(g.player.pos));
    if(!alive.length) break;
    const e=alive[0];
    const ang=Math.random()*Math.PI*2; const d=8;
    g.player.spawn(e.pos.x+Math.cos(ang)*d, e.pos.z+Math.sin(ang)*d, 0);
    g.player.health=100;
    aimAt(e,d);
    g.arsenal.weapons.rifle.mag=30; g.loadout.primary='rifle'; g.arsenal.setLoadout('rifle','pistol'); g.selectSlot(3);
    for(let i=0;i<8 && !e.dead;i++){
      g['onWeaponFire']({weapon:g.arsenal.current, projectile:false, spread:0});
      await new Promise(r=>setTimeout(r,60));
    }
    log.push({round, hp:Math.round(e.hp), dead:e.dead, type:e.type, alive:g.enemies.filter(x=>!x.dead).length});
    if(!e.dead){
      // second pass from point blank
      g.player.spawn(e.pos.x+2, e.pos.z+2, 0); aimAt(e,3);
      for(let i=0;i<10 && !e.dead;i++){ g['onWeaponFire']({weapon:g.arsenal.current, projectile:false, spread:0}); await new Promise(r=>setTimeout(r,40)); }
      log.push({round, retry:true, hp:Math.round(e.hp), dead:e.dead, alive:g.enemies.filter(x=>!x.dead).length});
    }
  }
  return {log, state:g.debug.state(), kills:g.stats.kills, alive:g.enemies.filter(e=>!e.dead).length, stage:g.missionStage, stateName:g.state};
});
console.log('result', JSON.stringify(result,null,1));
await page.waitForTimeout(4000);
const end=await page.evaluate(()=>({state:game.state, end:!document.getElementById('end').classList.contains('hidden'), title:document.getElementById('end-title').textContent, kills:document.getElementById('end-kills').textContent, score:document.getElementById('end-score').textContent}));
console.log('end', JSON.stringify(end));
await page.screenshot({path:'/tmp/opencode/blackout-end.png'});
console.log('errors', errs);
await browser.close();
