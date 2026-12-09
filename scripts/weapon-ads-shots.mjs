import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error'){errs.push(m.text());console.log('CONSOLE',m.text().slice(0,200));}});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000);
await page.evaluate(()=>{game.startNew('kilo','rifle','pistol'); game.unlocked=new Set(Object.keys(game.arsenal.weapons)); game.arsenal.allowed=game.unlocked; game.debug.clearEnemies(); game.player.health=100;});
await page.waitForTimeout(2500);
const ids=['rifle','sniper','smg','shotgun','dmr','pistol','revolver'];
for (const id of ids) {
  await page.evaluate((id)=>{const g=game; g.arsenal.select(id); g.arsenal.current.raised=1; g.arsenal.current.switching=0; g.arsenal.current.mag=g.arsenal.current.def.magSize; g.debug.aim(true);}, id);
  await page.waitForTimeout(2600);
  const st=await page.evaluate(()=>({w:game.arsenal.current.def.id,adsT:game.arsenal.current.adsT,scoped:game.arsenal.current.scoped,vm:game.viewmodel.active?.group?.visible,lower:game.viewmodel.lower}));
  console.log(JSON.stringify(st));
  await page.screenshot({path:`/tmp/opencode/ads-${id}.png`});
  await page.evaluate(()=>{game.debug.fire(true);});
  await page.waitForTimeout(400);
  await page.evaluate(()=>{game.debug.fire(false); game.debug.aim(false); game.debug.clearEnemies(); game.player.health=100;});
  await page.waitForTimeout(500);
}
console.log('ERRORS',errs.length);
await browser.close();
