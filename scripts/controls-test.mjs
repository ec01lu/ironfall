import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', headless:true, args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
const errs=[]; page.on('pageerror',e=>{errs.push(e.message);console.log('ERR',e.message);});
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(9000); await page.click('#btn-deploy'); await page.waitForTimeout(300);
await page.click('#deploy-primary .weapon-card[data-weapon="smg"]'); await page.click('#deploy-secondary .weapon-card[data-weapon="revolver"]'); await page.click('#btn-start'); await page.waitForTimeout(2500);
const snap=async()=>await page.evaluate(()=>({mode:game.mode,mag:game.arsenal.current.mag,weapon:game.arsenal.current.def.name,slot:game.selectedSlot,reserve:game.ammoReserve(game.arsenal.current.def.id),reloading:game.arsenal.current.reloading}));
console.log('start',JSON.stringify(await snap()));
await page.keyboard.press('Digit2'); await page.waitForTimeout(800); console.log('slot2',JSON.stringify(await snap()));
await page.keyboard.press('Digit1'); await page.waitForTimeout(800); console.log('slot1',JSON.stringify(await snap()));
await page.keyboard.press('Digit3'); await page.waitForTimeout(800); console.log('slot3',JSON.stringify(await snap()));
// fire some rounds
await page.mouse.down(); await page.waitForTimeout(1500); await page.mouse.up(); await page.waitForTimeout(500);
console.log('after auto',JSON.stringify(await snap()));
await page.keyboard.press('KeyR'); await page.waitForTimeout(2500); console.log('after reload',JSON.stringify(await snap()));
// crouch via ctrl should not open crafting
await page.keyboard.down('ControlLeft'); await page.waitForTimeout(1200);
console.log('crouch',JSON.stringify(await page.evaluate(()=>({crouch:game.player.crouching,craftOpen:!document.getElementById('crafting').classList.contains('hidden'),paused:game.paused}))));
await page.keyboard.up('ControlLeft');
// B opens build, B closes
await page.keyboard.press('KeyB'); await page.waitForTimeout(800);
console.log('build',JSON.stringify(await page.evaluate(()=>({build:game.buildMode,dock:!document.getElementById('build-dock').classList.contains('hidden'),vm:game.viewmodel.vmVisible}))));
await page.keyboard.press('KeyB'); await page.waitForTimeout(800);
console.log('build off',JSON.stringify(await page.evaluate(()=>({build:game.buildMode,dock:!document.getElementById('build-dock').classList.contains('hidden'),vm:game.viewmodel.vmVisible}))));
console.log('errors',errs);
await browser.close();
