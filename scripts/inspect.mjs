import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader'] });
const page = await browser.newPage({ viewport:{width:1280,height:720} });
await page.goto('http://localhost:5174',{waitUntil:'networkidle'});
await page.waitForTimeout(7000);
await page.evaluate(()=>window.game.debug.start());
await page.waitForTimeout(2000);
const data = await page.evaluate(()=>{
  const g=window.game, cam=g.camera;
  const items=[];
  g.scene.traverse((o)=>{
    if(!o.isMesh || !o.visible) return;
    o.updateWorldMatrix(true,false);
    const m=o.matrixWorld.elements;
    const x=m[12], y=m[13], z=m[14];
    const d=Math.hypot(x-cam.position.x, y-cam.position.y, z-cam.position.z);
    if(d>160) return;
    o.geometry.computeBoundingBox();
    const bb=o.geometry.boundingBox;
    const sx=(bb.max.x-bb.min.x), sy=(bb.max.y-bb.min.y), sz=(bb.max.z-bb.min.z);
    const mat=Array.isArray(o.material)?o.material[0]:o.material;
    const col=mat&&mat.color?mat.color.getHexString():'-';
    const type=o.geometry.type;
    const h=g.hf.height(x,z);
    if(type.includes('Plane')){
      items.push({type,x:+x.toFixed(1),y:+y.toFixed(1),z:+z.toFixed(1),sx:+sx.toFixed(1),sy:+sy.toFixed(1),sz:+sz.toFixed(1),col, d:+d.toFixed(1), above:+(y-h).toFixed(2), mat:mat?.type, name:o.name});
    }
  });
  return items.sort((a,b)=>(b.sx*b.sz)-(a.sx*a.sz)).slice(0,40);
});
console.log(JSON.stringify(data,null,1));
await browser.close();
