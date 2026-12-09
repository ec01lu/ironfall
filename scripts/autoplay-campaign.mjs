import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.click('#btn-deploy'); await page.waitForTimeout(300);
await page.click('.op-card[data-op="kilo"]');
await page.click('#deploy-primary .weapon-card[data-weapon="rifle"]');
await page.click('#btn-start'); await page.waitForTimeout(2500);
// stage 0->1->2
await page.evaluate(()=>{const g=game; g.debug.give('wood',300); g.debug.give('stone',200); g.debug.give('cloth',100); g.debug.give('metal',100); g.checkStage(); g.enterBuild('sleeping_bag'); g.building.update(g.player); g.placeBuilding(); g.enterBuild('campfire'); g.building.update(g.player); g.placeBuilding(); });
console.log('prep', JSON.stringify(await page.evaluate(()=>({stage:game.missionStage,bag:game.bagPlaced,fire:game.campfirePlaced}))));
// wait for stage 2 wake
await page.waitForTimeout(1000);
// clear hostiles
const cleared = await page.evaluate(async ()=>{
  const g=game; const log=[]; let guard=0;
  while(g.enemies.filter(e=>!e.dead).length && guard++<22){
    const alive=g.enemies.filter(e=>!e.dead).sort((a,b)=>a.pos.distanceTo(g.player.pos)-b.pos.distanceTo(g.player.pos));
    const e=alive[0]; const ang=Math.random()*Math.PI*2; const d=7;
    g.player.spawn(e.pos.x+Math.cos(ang)*d, e.pos.z+Math.sin(ang)*d, 0); g.player.health=100;
    const dx=e.pos.x-g.player.pos.x, dz=e.pos.z-g.player.pos.z, dy=(e.pos.y+1.2)-g.camera.position.y;
    g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=Math.atan2(dy,Math.hypot(dx,dz)); g.player.updateCamera(0.016); g.camera.updateMatrixWorld();
    g.arsenal.weapons.rifle.mag=30; g.debug.ammoFill();
    for(let i=0;i<12 && !e.dead;i++){ g['onWeaponFire']({weapon:g.arsenal.current,projectile:false,spread:0}); await new Promise(r=>setTimeout(r,50)); }
    log.push({hp:Math.round(e.hp),dead:e.dead,type:e.type,alive:g.enemies.filter(x=>!x.dead).length});
  }
  return {log, kills:g.stats.kills, alive:g.enemies.filter(e=>!e.dead).length, stage:g.missionStage, health:g.player.health};
});
console.log('cleared', JSON.stringify(cleared,null,1));
// take cell
const cell = await page.evaluate(()=>{const g=game; g.player.spawn(-12,-75,0); g['takeFuelCell'](); return {stage:g.missionStage,cell:g.hasFuelCell};});
console.log('cell', JSON.stringify(cell));
// install and defend
const inst = await page.evaluate(()=>{const g=game; g.player.spawn(-138,-262,0); g['installFuelCell'](); return {stage:g.missionStage,def:g.defenseT,wave:g.defenseWave,alive:g.enemies.filter(e=>!e.dead).length};});
console.log('install', JSON.stringify(inst));
// survive some waves then accelerate
await page.waitForTimeout(6000);
const def = await page.evaluate(()=>({def:game.defenseT,wave:game.defenseWave,alive:game.enemies.filter(e=>!e.dead).length,health:game.player.health,state:game.state,kills:game.stats.kills}));
console.log('defending', JSON.stringify(def));
await page.evaluate(()=>{game.defenseT=2;});
await page.waitForTimeout(4000);
const end=await page.evaluate(()=>({state:game.state,end:!document.getElementById('end').classList.contains('hidden'),title:document.getElementById('end-title').textContent,sub:document.getElementById('end-sub').textContent,kills:document.getElementById('end-kills').textContent}));
console.log('end', JSON.stringify(end));
await page.screenshot({path:'/tmp/opencode/campaign-end2.png'});
console.log('errors', errs);
await browser.close();
