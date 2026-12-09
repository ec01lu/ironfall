import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(6000);
await page.evaluate(()=>{window.game.debug.start(); window.game.debug.fast();});
await page.waitForTimeout(1500);
await page.evaluate(()=>{
  const g=window.game;
  g.scene.traverse(o=>{ if(o.isMesh && o.name!=='sky') o.visible=false; });
  const sky=g.sky.mesh; sky.visible=true;
  g.player.pitch=0.05; g.player.yaw=0.09; g.player.updateCamera(0.016);
});
await page.waitForTimeout(1200);
await page.screenshot({path:'/tmp/opencode/sky-only.png'});
// tone mapping variants
for (const [name, tm, exp] of [['aces',4,1.0],['agx',6,1.1],['neutral',0,1.0],['linear',1,1.0]]) {
  await page.evaluate(([tm,exp])=>{ const g=window.game; g.renderer.toneMapping=tm; g.renderer.toneMappingExposure=exp; }, [tm,exp]);
  await page.waitForTimeout(700);
  await page.screenshot({path:`/tmp/opencode/sky-${name}.png`});
}
await browser.close();
