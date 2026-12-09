import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000); await page.click('#btn-deploy'); await page.waitForTimeout(300);
await page.click('.op-card[data-op="laststand"]'); await page.click('#deploy-primary .weapon-card[data-weapon="shotgun"]'); await page.click('#btn-start'); await page.waitForTimeout(3000);
const start=await page.evaluate(()=>({state:game.debug.state(),spawn:game.player.pos.toArray(),relay:[game.relayMesh.position.x,game.relayMesh.position.z]}));
console.log('start', JSON.stringify(start));
await page.screenshot({path:'/tmp/opencode/laststand2.png'});
// kill approaching enemies with rifle for a while
const fight=await page.evaluate(async ()=>{
  const g=game; g.loadout.primary='rifle'; g.arsenal.setLoadout('rifle','shotgun'); g.selectSlot(3); let log=[]; let guard=0;
  while(g.state==='playing' && guard++<30){
    const alive=g.enemies.filter(e=>!e.dead).sort((a,b)=>a.pos.distanceTo(g.player.pos)-b.pos.distanceTo(g.player.pos));
    if(!alive.length){ await new Promise(r=>setTimeout(r,1000)); continue; }
    const e=alive[0];
    if(e.pos.distanceTo(g.player.pos)>60){ await new Promise(r=>setTimeout(r,1500)); continue; }
    const dx=e.pos.x-g.player.pos.x,dz=e.pos.z-g.player.pos.z,dy=(e.pos.y+1.2)-g.camera.position.y;
    g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=Math.atan2(dy,Math.hypot(dx,dz)); g.player.updateCamera(0.016); g.camera.updateMatrixWorld();
    for(let i=0;i<10&&!e.dead;i++){ g['onWeaponFire']({weapon:g.arsenal.current,projectile:false,spread:0}); await new Promise(r=>setTimeout(r,40)); }
    log.push({kills:g.stats.kills,alive:g.enemies.filter(x=>!x.dead).length,def:Math.round(g.defenseT),wave:g.defenseWave,hp:Math.round(g.player.health)});
    if(g.defenseT<100) g.defenseT=Math.max(2,g.defenseT-8);
    if(g.stats.kills>=6) break;
  }
  return log;
});
console.log('fight', JSON.stringify(fight));
await page.evaluate(()=>{game.defenseT=2;});
await page.waitForTimeout(5000);
const end=await page.evaluate(()=>({state:game.state,end:!document.getElementById('end').classList.contains('hidden'),title:document.getElementById('end-title').textContent,sub:document.getElementById('end-sub').textContent,kills:document.getElementById('end-kills').textContent}));
console.log('end', JSON.stringify(end));
await page.screenshot({path:'/tmp/opencode/laststand-end.png'});
console.log('errors', errs);
await browser.close();
