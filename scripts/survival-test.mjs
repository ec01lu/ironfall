import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error'){errs.push(m.text());console.log('CONSOLE',m.text().slice(0,250));}});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);

// 1. Survival start: pistol only.
const start = await page.evaluate(()=>{
  game.startNew('kilo','sniper','revolver');
  return {weapon:game.arsenal.current.def.id, unlocked:[...game.unlocked], primary:game.loadout.primary,
    ammo556:game.inventory.count('ammo556'), ammo308:game.inventory.count('ammo308'), ammo9:game.inventory.count('ammo9'),
    stage:game.missionStage, threat:game.threat};
});
console.log('START', JSON.stringify(start));

// 2. Space held auto-jump.
const jump = await page.evaluate(async ()=>{
  game.debug.teleport(26,40,0,0);
  await new Promise(r=>setTimeout(r,400));
  game.input.keys.add('Space');
  let maxV=0, maxY=-1e9, minY=1e9;
  const t0=performance.now();
  while (performance.now()-t0 < 2600) {
    maxV=Math.max(maxV, game.player.vel.y);
    maxY=Math.max(maxY, game.player.pos.y); minY=Math.min(minY, game.player.pos.y);
    await new Promise(r=>setTimeout(r,50));
  }
  game.input.keys.delete('Space');
  return {maxV:+maxV.toFixed(2), rise:+(maxY-minY).toFixed(2)};
});
console.log('AUTOJUMP', JSON.stringify(jump));

// 3. Headshot with the M9: head hidden, +200 score.
const head = await page.evaluate(async ()=>{
  const g=game; g.debug.clearEnemies();
  const t=g.debug.spawnTarget(g.player.pos.x, g.player.pos.z-16);
  t.fireTimer=1e9; t.reaction=1e9; t.alertTo=()=>{};
  g.debug.equip('pistol');
  const s0=g.score;
  g.debug.aim(true); g.debug.aimAt(t.pos.x, t.pos.y+1.88, t.pos.z);
  await new Promise(r=>setTimeout(r,700));
  for (let i=0;i<6 && !t.dead;i++){ g.debug.fire(true); await new Promise(r=>setTimeout(r,90)); g.debug.fire(false); await new Promise(r=>setTimeout(r,520)); }
  g.debug.aim(false);
  return {dead:t.dead, headVisible:t.headPivot.visible, scoreDelta:g.score-s0, kills:g.stats.kills, heads:g.stats.heads};
});
console.log('HEADSHOT', JSON.stringify(head));

// 4. Loot a crate: checkpoint cache gives the shotgun.
const loot = await page.evaluate(async ()=>{
  const g=game; g.debug.teleport(82, -8, 0, 0);
  await new Promise(r=>setTimeout(r,500));
  g['interact']();
  await new Promise(r=>setTimeout(r,500));
  return {unlocked:[...g.unlocked].sort(), current:g.arsenal.current.def.id, stage:g.missionStage};
});
console.log('LOOT', JSON.stringify(loot));

// 5. Build the camp -> siege -> clear -> stage 2.
const siege = await page.evaluate(async ()=>{
  const g=game; g.debug.give('wood',300); g.debug.give('stone',200); g.debug.give('cloth',80);
  g.debug.teleport(26,40,0,0);
  g.enterBuild('sleeping_bag'); g.building.update(g.player); g.placeBuilding();
  g.enterBuild('campfire'); g.building.update(g.player); g.placeBuilding();
  await new Promise(r=>setTimeout(r,1200));
  const started=g.siegeStarted, group=g.siegeGroup.length;
  g.debug.killAll();
  await new Promise(r=>setTimeout(r,2500));
  return {started, group, cleared:g.siegeCleared, stage:g.missionStage, threat:+g.threat.toFixed(2)};
});
console.log('SIEGE', JSON.stringify(siege));

// 6. Vehicle enter / drive / exit.
const veh = await page.evaluate(async ()=>{
  const g=game; const v=g.vehicles[0];
  g.lootBags.forEach(b=>b.mesh.removeFromParent()); g.lootBags=[];
  g.debug.teleport(v.pos.x-1.5, v.pos.z+1.5, 0, 0);
  await new Promise(r=>setTimeout(r,500));
  g['interact']();
  await new Promise(r=>setTimeout(r,300));
  const entered=!!g.driving;
  const p0=v.pos.clone();
  g.input.keys.add('KeyW');
  await new Promise(r=>setTimeout(r,1800));
  g.input.keys.delete('KeyW');
  const moved=+v.pos.distanceTo(p0).toFixed(2);
  const speed=+v.speedKmh.toFixed(1);
  g.debug.press('KeyE');
  await new Promise(r=>setTimeout(r,600));
  return {entered, moved, speed, exited:!g.driving, playerOnFoot:!g.player.dead};
});
console.log('VEHICLE', JSON.stringify(veh));

// 7. Save / load keeps unlocked weapons.
const persist = await page.evaluate(async ()=>{
  const g=game; g.save();
  const before=[...g.unlocked].sort();
  g['loadGame']();
  await new Promise(r=>setTimeout(r,800));
  return {before, after:[...g.unlocked].sort(), current:g.arsenal.current.def.id};
});
console.log('PERSIST', JSON.stringify(persist));

console.log('ERRORS', errs.length);
await browser.close();
