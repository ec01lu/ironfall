import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.evaluate(() => window.game.newGame('survival'));
await page.waitForTimeout(1200);

const results = await page.evaluate(async () => {
  const g = window.game;
  const out = [];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (const [name, yaw] of [['N', 0], ['E', -Math.PI / 2], ['S', Math.PI], ['W', Math.PI / 2]]) {
    for (const key of ['KeyW', 'KeyD']) {
      const p = g.player;
      p.pos.set(0, 0, 0);
      p.pos.y = g.hf.height(0, 0);
      p.vel.set(0, 0, 0);
      p.yaw = yaw;
      p.pitch = 0;
      await sleep(120);
      const start = p.pos.clone();
      g.input.keys.clear();
      g.input.keys.add(key);
      await sleep(1200);
      g.input.keys.clear();
      const d = p.pos.clone().sub(start);
      const f = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
      const r = { x: Math.cos(yaw), z: -Math.sin(yaw) };
      const len = Math.hypot(d.x, d.z) || 1;
      const df = (d.x * f.x + d.z * f.z) / len;
      const dr = (d.x * r.x + d.z * r.z) / len;
      out.push({ face: name, key: key === 'KeyW' ? 'W' : 'D', moved: +len.toFixed(2), fwdDot: +df.toFixed(2), rightDot: +dr.toFixed(2) });
    }
  }
  return out;
});
let pass = true;
for (const r of results) {
  const ok = r.key === 'W' ? r.fwdDot > 0.85 : r.rightDot > 0.85;
  if (!ok) pass = false;
  console.log(`MOVE face=${r.face} key=${r.key} dist=${r.moved} fwd=${r.fwdDot} right=${r.rightDot} ${ok ? 'OK' : 'BAD'}`);
}
console.log('MOVETEST', pass ? 'PASS' : 'FAIL');

const sandbox = await page.evaluate(() => {
  const g = window.game;
  g.newGame('sandbox');
  const inv = g.player.inventory;
  return {
    mode: g.mode,
    slots: inv.slots.length,
    slot0: inv.slots[0] && inv.slots[0].id,
    held: inv.heldId,
    rifle: inv.count('rifle'), ammo: inv.count('ammo556'),
    walls: inv.count('wall'), red: inv.count('keycard_red'),
    distToOutpost: Math.round(Math.hypot(g.player.pos.x - g.monument.origin.x, g.player.pos.z - g.monument.origin.z)),
    mag: g.mags.get('rifle'),
  };
});
console.log('SANDBOX', JSON.stringify(sandbox));
await page.screenshot({ path: '/tmp/opencode/sandbox.png' });
await browser.close();
