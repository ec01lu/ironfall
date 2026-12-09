import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(3500);

const before = await page.evaluate(() => {
  const g = window.game;
  g.newGame('survival');
  g.player.pos.x += 12;
  g.player.inventory.add('wood', 200);
  g.building.place('foundation', { valid: true, x: g.player.pos.x, y: g.hf.height(g.player.pos.x, g.player.pos.z) + 0.62, z: g.player.pos.z, rot: 0 });
  g.save();
  return { x: g.player.pos.x, wood: g.player.inventory.count('wood'), structs: g.building.structures.length, seed: g.seed, mode: g.mode };
});

await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3500);
const after = await page.evaluate(() => {
  const g = window.game;
  g.continueGame();
  return { x: g.player.pos.x, wood: g.player.inventory.count('wood'), structs: g.building.structures.length, seed: g.seed, state: g.state, mode: g.mode };
});
const pass1 = Math.abs(after.x - before.x) < 0.5 && after.wood === before.wood && after.structs === before.structs && after.seed === before.seed && after.state === 'playing' && after.mode === 'survival';
console.log('SURVIVAL SAVELOAD', pass1 ? 'PASS' : 'FAIL', JSON.stringify({ before, after }));

const sb = await page.evaluate(() => {
  const g = window.game;
  g.newGame('sandbox');
  g.save();
  return { mode: g.mode, rifle: g.player.inventory.count('rifle'), slots: g.player.inventory.slots.length, key: Object.keys(localStorage).filter((k) => k.startsWith('wasteland')).join(',') };
});
await page.reload({ waitUntil: 'networkidle' });
await page.waitForTimeout(3500);
const sb2 = await page.evaluate(() => {
  const g = window.game;
  g.continueGame();
  return { mode: g.mode, rifle: g.player.inventory.count('rifle'), state: g.state };
});
console.log('SANDBOX SAVELOAD', sb2.mode === 'sandbox' && sb2.rifle === 1 ? 'PASS' : 'FAIL', JSON.stringify({ sb, sb2 }));
await page.screenshot({ path: '/tmp/opencode/saveload.png' });
await browser.close();
