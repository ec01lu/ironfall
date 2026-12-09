import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:960,height:540} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
page.on('console',m=>{if(m.type()==='error'){errs.push(m.text());console.log('CONSOLE',m.text().slice(0,200));}});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'}); await page.waitForTimeout(9000);
// --- KILO
await page.click('#btn-deploy'); await page.waitForTimeout(300); await page.click('#btn-start'); await page.waitForTimeout(2500);
await page.evaluate(()=>{const g=game; g.debug.give('wood',200);g.debug.give('stone',150);g.debug.give('cloth',80);g.checkStage(); g.enterBuild('sleeping_bag');g.building.update(g.player);g.placeBuilding(); g.enterBuild('campfire');g.building.update(g.player);g.placeBuilding();});
await page.waitForTimeout(1200);
// The shelter triggers a siege; clear it so the raid phase opens.
await page.evaluate(()=>game.debug.killAll());
await page.waitForTimeout(2600);
await page.evaluate(()=>{const g=game; g.player.spawn(-12,-75,0); g['takeFuelCell'](); g.player.spawn(-112,-268,0); g['installFuelCell'](); g.defenseT=1;});
await page.waitForTimeout(12000);
const kilo=await page.evaluate(()=>({state:game.state,title:document.getElementById('end-title').textContent,kills:document.getElementById('end-kills').textContent,end:!document.getElementById('end').classList.contains('hidden')}));
console.log('KILO',JSON.stringify(kilo));
// --- BLACKOUT
await page.evaluate(()=>game.startNew('blackout','dmr','revolver')); await page.waitForTimeout(2500);
const bstart=await page.evaluate(()=>game.debug.state());
await page.evaluate(()=>game.debug.killAll()); await page.waitForTimeout(7000);
const black=await page.evaluate(()=>({state:game.state,title:document.getElementById('end-title').textContent,kills:document.getElementById('end-kills').textContent,end:!document.getElementById('end').classList.contains('hidden')}));
console.log('BLACKOUT',JSON.stringify({start:{level:bstart.level,weapon:bstart.weapon,loadout:bstart.loadout},end:black}));
// --- LAST STAND
await page.evaluate(()=>game.startNew('laststand','shotgun','pistol')); await page.waitForTimeout(2500);
await page.evaluate(()=>{game.defenseT=1;}); await page.waitForTimeout(14000);
const last=await page.evaluate(()=>({state:game.state,title:document.getElementById('end-title').textContent,end:!document.getElementById('end').classList.contains('hidden'),def:game.defenseT}));
console.log('LASTSTAND',JSON.stringify(last));
console.log('ERRORS',errs.length,errs.slice(0,5));
await browser.close();
