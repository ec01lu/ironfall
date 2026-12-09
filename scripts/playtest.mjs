import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

await page.evaluate(() => {
  window.game.newGame();
  window.__fps = 0;
  window.__frames = 0;
  const tick = () => { window.__frames++; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
});

// walk forward, sprint, swing
await page.evaluate(() => {
  const g = window.game;
  g.input.keys.add('KeyW');
  g.input.keys.add('ShiftLeft');
});
await page.waitForTimeout(4000);
await page.evaluate(() => {
  const g = window.game;
  g.input.keys.delete('ShiftLeft');
  g.input.keys.add('KeyD');
});
await page.waitForTimeout(2000);
await page.evaluate(() => { window.game.input.keys.clear(); });

// craft a hatchet through the UI code path
const craftRes = await page.evaluate(() => {
  const g = window.game;
  const r = window.__recipes ? null : null;
  const rec = { id: 'hatchet', out: { id: 'hatchet', count: 1 }, cost: [{ id: 'wood', count: 30 }, { id: 'stone', count: 20 }], category: 'tools' };
  g.player.inventory.add('wood', 100);
  g.player.inventory.add('stone', 100);
  g.craft(rec);
  return { hatchet: g.player.inventory.count('hatchet'), wood: g.player.inventory.count('wood') };
});

// harvest a tree via the real attack path with the new hatchet
const harvest = await page.evaluate(async () => {
  const g = window.game;
  const idx = g.player.inventory.slots.findIndex((s) => s && s.id === 'hatchet');
  g.player.inventory.selectSlot(idx);
  let best = null, bd = 1e9;
  for (const c of g.resources.chunks.values()) for (const n of c.nodes) {
    if (!n.alive || (n.kind !== 'oak' && n.kind !== 'pine')) continue;
    const d = Math.hypot(n.x - g.player.pos.x, n.z - g.player.pos.z);
    if (d < bd && d > 2.4) { bd = d; best = n; }
  }
  if (!best) return { err: 'no tree' };
  g.player.pos.set(best.x + 2.2, g.hf.height(best.x + 2.2, best.z), best.z);
  const dx = best.x - g.player.pos.x, dz = best.z - g.player.pos.z;
  const dy = (best.y + 1.2) - (g.player.pos.y + 1.62);
  const len = Math.hypot(dx, dy, dz);
  g.player.yaw = Math.atan2(-dx, -dz);
  g.player.pitch = Math.asin(dy / len);
  const before = g.player.inventory.count('wood');
  for (let i = 0; i < 8; i++) { g.fireCooldown = 0; g.attack(); }
  return { woodBefore: before, woodAfter: g.player.inventory.count('wood'), treeHp: best.hp, alive: best.alive };
});

// building flow
const build = await page.evaluate(() => {
  const g = window.game;
  g.player.inventory.add('foundation', 4);
  g.player.inventory.add('wall', 8);
  const before = g.building.structures.length;
  g.player.pitch = -0.5;
  g.building.buildRot = 0;
  const fi = g.player.inventory.slots.findIndex((s) => s && s.id === 'foundation');
  g.player.inventory.selectSlot(fi);
  g.placeBuild('foundation');
  const wi = g.player.inventory.slots.findIndex((s) => s && s.id === 'wall');
  g.player.inventory.selectSlot(wi);
  g.placeBuild('wall');
  return { before, after: g.building.structures.length, types: g.building.structures.map((s) => s.type) };
});

await page.waitForTimeout(1500);
const stats = await page.evaluate(() => {
  const g = window.game;
  return {
    pos: [g.player.pos.x.toFixed(1), g.player.pos.y.toFixed(1), g.player.pos.z.toFixed(1)],
    chunks: g.terrain.group.children.length,
    resChunks: g.resources.chunks.size,
    enemies: g.enemies.length,
    alive: g.enemies.filter((e) => e.alive).length,
    health: Math.round(g.player.health),
    hunger: Math.round(g.player.hunger),
    frames: window.__frames,
    state: g.state,
  };
});

console.log('CRAFT', JSON.stringify(craftRes));
console.log('HARVEST', JSON.stringify(harvest));
console.log('BUILD', JSON.stringify(build));
console.log('STATS', JSON.stringify(stats));
console.log('ERRORS', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();
