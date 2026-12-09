// enemy-death-test.mjs — verify enemy corpses disappear and only loot remains.
// Reads src/entities/enemy.ts (fall/fade in Enemy.update) and updateEnemies in src/game.ts.
import { chromium } from 'playwright';

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });

const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push('console: ' + m.text().slice(0, 300)); });

await page.goto('http://localhost:5174', { waitUntil: 'networkidle' });

// Boot takes ~9s.
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 40000 });
await page.waitForTimeout(500);

await page.evaluate(() => window.game.startNew('kilo', 'rifle', 'pistol'));
await page.waitForTimeout(2000);

const results = [];
const rec = (name, pass, detail) => results.push({ name, pass, detail });

// --- record + kill ---
const initial = await page.evaluate(() => {
  const g = window.game;
  // stash group references so we can verify removal after enemies array is emptied
  window.__groups = g.enemies.map((e) => e.group);
  const before = { enemies: g.enemies.length, lootBags: g.lootBags.length, state: g.state };
  g.debug.killAll();
  const dead = g.enemies.filter((e) => e.dead);
  return {
    before,
    after: { enemies: g.enemies.length, lootBags: g.lootBags.length },
    deadCount: dead.length,
    allDeadGroupsInScene: dead.length > 0 && dead.every((e) => g.scene.children.includes(e.group)),
  };
});

rec('initial record (enemies>0, lootBags=0)',
  initial.before.enemies > 0,
  `enemies=${initial.before.enemies} lootBags=${initial.before.lootBags} state=${initial.before.state}`);
rec('loot bags increased after killAll',
  initial.after.lootBags > initial.before.lootBags,
  `lootBags ${initial.before.lootBags} -> ${initial.after.lootBags}`);
rec('each dead enemy group still in scene (fall anim)',
  initial.allDeadGroupsInScene,
  `dead=${initial.deadCount}/${initial.before.enemies}`);

// --- ~1.2s: fall flat, no floating ---
await page.waitForTimeout(1200);
const mid = await page.evaluate(() => {
  const g = window.game;
  const dead = g.enemies.find((e) => e.dead);
  if (!dead) return null;
  return {
    posY: dead.pos.y,
    groupY: dead.group.position.y,
    rotX: dead.group.rotation.x,
    rotXMag: Math.abs(dead.group.rotation.x),
    inScene: g.scene.children.includes(dead.group),
  };
});
rec('dead enemy not floating (groupY ~ posY)',
  mid !== null && Math.abs(mid.groupY - mid.posY) <= 0.05,
  mid ? `posY=${mid.posY.toFixed(3)} groupY=${mid.groupY.toFixed(3)}` : 'no dead enemy found');
rec('dead enemy falling flat (|rot.x| > 0.5)',
  mid !== null && mid.rotXMag > 0.5,
  mid ? `rotX=${mid.rotX.toFixed(3)}` : 'no dead enemy found');

// --- wait for corpses to be removed (~3.5s total) ---
await page.waitForFunction(() => window.game.enemies.length === 0, null, { timeout: 10000 });
const final = await page.evaluate(() => {
  const g = window.game;
  const groups = window.__groups || [];
  const stillInScene = groups.filter((gr) => g.scene.children.includes(gr)).length;
  return {
    enemies: g.enemies.length,
    lootBags: g.lootBags.length,
    groupsCount: groups.length,
    stillInScene,
  };
});
rec('corpses removed (enemies.length === 0)', final.enemies === 0, `enemies=${final.enemies}`);
rec('loot remains (lootBags.length > 0)', final.lootBags > 0, `lootBags=${final.lootBags}`);
rec('dead enemy groups no longer children of scene',
  final.stillInScene === 0,
  `stillInScene=${final.stillInScene}/${final.groupsCount}`);
rec('no page errors', pageErrors.length === 0, pageErrors.length ? pageErrors.slice(0, 5).join(' | ') : 'clean');

// --- report ---
let fail = 0;
for (const r of results) {
  if (!r.pass) fail++;
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`);
}
console.log(`\nSUMMARY: ${results.length - fail}/${results.length} passed`);
await browser.close();
process.exit(fail ? 1 : 0);
