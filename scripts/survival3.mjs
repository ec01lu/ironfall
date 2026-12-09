import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000); await page.click('#btn-deploy'); await page.waitForTimeout(300); await page.click('#btn-start'); await page.waitForTimeout(2500);
const tree = await page.evaluate(()=>{const g=game; const n=g.resources.nodes.find(n=>!n.dead&&n.type==='tree'&&Math.hypot(n.x-g.player.pos.x,n.z-g.player.pos.z)<120); g.player.spawn(n.x+2.2,n.z,0); const dx=n.x-g.player.pos.x,dz=n.z-g.player.pos.z; g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=-0.1; g.player.updateCamera(0.016); g.camera.updateMatrixWorld(); return {x:n.x,z:n.z,hp:n.hp};});
console.log('tree', JSON.stringify(tree));
await page.keyboard.press('Digit1'); await page.waitForTimeout(500);
for(let i=0;i<2;i++){ await page.mouse.click(640,360); await page.waitForTimeout(5000); console.log('swing',i, JSON.stringify(await page.evaluate(()=>({wood:game.inventory.count('wood'),t:game.meleeT,sw:game.meleeSwinging})))); }
console.log('after tree', JSON.stringify(await page.evaluate(()=>({wood:game.inventory.count('wood'),node:game.resources.nodes.find(n=>n.type==='tree'&&Math.abs(n.x-71.15)<1)?.hp}))));
// boulder
const b = await page.evaluate(()=>{const g=game; g.meleeTool='pickaxe'; g.viewmodel.setMelee('pickaxe',true); const n=g.resources.nodes.find(n=>!n.dead&&n.type==='boulder'&&Math.hypot(n.x-g.player.pos.x,n.z-g.player.pos.z)<150); if(!n)return null; g.player.spawn(n.x+2,n.z,0); const dx=n.x-g.player.pos.x,dz=n.z-g.player.pos.z; g.player.yaw=Math.atan2(-dx,-dz); g.player.pitch=-0.15; g.player.updateCamera(0.016); g.camera.updateMatrixWorld(); window.__b={x:n.x,z:n.z,hp:n.hp}; return window.__b;});
console.log('boulder', JSON.stringify(b));
for(let i=0;i<3;i++){ await page.mouse.click(640,360); await page.waitForTimeout(5000); }
console.log('after boulder', JSON.stringify(await page.evaluate(()=>({stone:game.inventory.count('stone'),hp:game.resources.nodes.find(n=>n.type==='boulder'&&Math.abs(n.x-window.__b.x)<1)?.hp}))));
await page.keyboard.press('KeyC'); await page.waitForTimeout(1200);
console.log('craft panel', JSON.stringify(await page.evaluate(()=>({open:!document.getElementById('crafting').classList.contains('hidden'), paused:game.paused, btns:document.querySelectorAll('.craft-do').length, tool:game.meleeTool}))));
await page.screenshot({path:'/tmp/opencode/craft2.png'});
await page.keyboard.press('KeyC'); await page.waitForTimeout(600);
await page.keyboard.press('Tab'); await page.waitForTimeout(800); await page.screenshot({path:'/tmp/opencode/inv2.png'});
console.log('errors', errs);
await browser.close();
