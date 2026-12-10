// Regression: round-9 performance work. Covers, in order:
//   1. resource instance buffers are not re-uploaded every frame
//      (version stays put while idle, moves when a tree is harvested)
//   2. the enemy list is compacted in place (same array object, corpses gone)
//   3. the arsenal keeps a flat weapon list instead of rebuilding it per frame
//   4. vehicles stay merged (the round-6 draw-call diet)
//   5. the bullet / tracer loop runs with no new vectors per frame
//   6. the perf overlay opens with ?perf=1, toggles with F3 and reports numbers
// Plus: the built game starts all three operations with zero console errors.
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/perf-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:4173';
const PERF_URL = URL + (URL.includes('?') ? '&' : '?') + 'perf=1';
const errors = [];
const results = [];
const assert = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + JSON.stringify(detail) : ''}`);
};

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
});
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
await page.goto(PERF_URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading' && window.ironfallPerf, null, { timeout: 120000 });

// 0. Perf overlay: ?perf=1 opens it, F3 toggles it, and it reports live numbers.
const overlay = () =>
  page.evaluate(() => {
    const el = document.getElementById('perf-overlay');
    return { present: !!el, display: el ? getComputedStyle(el).display : 'missing', text: el?.textContent ?? '' };
  });
let ov = await overlay();
assert('?perf=1 opens the perf overlay', ov.present && ov.display !== 'none', ov.display);
await page.waitForTimeout(800);
ov = await overlay();
assert(
  'perf overlay reports draws, triangles and update ms',
  /draws \d+/.test(ov.text) && /tris \d+k/.test(ov.text) && /cpu update/.test(ov.text),
  ov.text.split('\n').slice(0, 3)
);
await page.keyboard.press('F3');
assert('F3 hides the perf overlay', (await overlay()).display === 'none');
await page.keyboard.press('F3');
assert('F3 shows the perf overlay again', (await overlay()).display !== 'none');
await page.keyboard.press('F3'); // leave it off for the rest of the suite

// 0. All three operations start clean (kilo, night raid, last stand).
for (const op of ['kilo', 'blackout', 'laststand']) {
  const errsBefore = errors.length;
  await page.evaluate(async (id) => {
    const g = window.game;
    g.debug.startLevel(id);
    for (let i = 0; i < 400 && (g.state === 'loading' || g.state === 'menu'); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }, op);
  await page.waitForTimeout(800);
  assert(`${op} starts with zero console errors`, errors.length === errsBefore, errors.slice(errsBefore));
}

await page.evaluate(async () => {
  const g = window.game;
  g.debug.startLevel('kilo');
  for (let i = 0; i < 400 && (g.state === 'loading' || g.state === 'menu'); i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
});
await page.waitForTimeout(1000);

// 1. Instance buffers: idle frames must not bump the upload version.
const inst = await page.evaluate(async () => {
  const g = window.game;
  const buf = g.resources.inst.tree.instanceMatrix;
  const stump = g.resources.stumpInst.instanceMatrix;
  const v0 = buf.version;
  const s0 = stump.version;
  await new Promise((r) => setTimeout(r, 1500));
  const vIdle = buf.version;
  const sIdle = stump.version;
  // Harvest the nearest live tree: its matrix (and the stump) must change.
  let node = g.resources.nodes.find((n) => n.type === 'tree' && !n.dead);
  if (node) {
    g.debug.teleport(node.x + 1.4, node.z + 1.4, 0, 0);
    for (let i = 0; i < 30 && !node.dead; i++) {
      g.resources.harvest(node, 'hatchet', g.player.pos.clone());
      await new Promise((r) => setTimeout(r, 30));
    }
  }
  await new Promise((r) => setTimeout(r, 400));
  return { v0, vIdle, s0, sIdle, vAfter: buf.version, sAfter: stump.version, felled: !!node?.dead };
});
assert('idle frames do not re-upload tree instance matrices', inst.vIdle === inst.v0, inst);
assert('idle frames do not re-upload stump instance matrices', inst.sIdle === inst.s0, inst);
assert('felling a tree updates its instance matrix', inst.felled && inst.vAfter > inst.vIdle, inst);
assert('felling a tree updates the stump matrix', inst.felled && inst.sAfter > inst.sIdle, inst);

// 2. Enemy list identity survives corpse removal (in-place compaction).
const enemies = await page.evaluate(async () => {
  const g = window.game;
  const ref = g.enemies;
  const e = g.debug.spawnTarget(g.player.pos.x + 6, g.player.pos.z - 6, 'grunt');
  const before = g.enemies.length;
  g.damageEnemy(e, 999, false, e.pos.clone(), g.player.pos.clone().set(0, 0, -1), 8, 'DEBUG');
  let waited = 0;
  while (g.enemies.includes(e) && waited < 20000) {
    await new Promise((r) => setTimeout(r, 100));
    waited += 100;
  }
  return {
    sameArray: g.enemies === ref,
    removed: !g.enemies.includes(e),
    noCorpses: !g.enemies.some((x) => x.removed),
    before,
    after: g.enemies.length,
    waited,
  };
});
assert('corpse removal keeps the same enemy array', enemies.sameArray && enemies.removed, enemies);
assert('corpse removal leaves no dead entries behind', enemies.noCorpses && enemies.after <= enemies.before, enemies);

// 3. Arsenal keeps one flat list of weapons.
const arsenal = await page.evaluate(() => {
  const g = window.game;
  const all = g.arsenal.all;
  const again = g.arsenal.all;
  const ids = all.map((w) => w.def.id).sort();
  return { n: all.length, sameArray: all === again, unique: new Set(ids).size === ids.length, ids };
});
assert('arsenal exposes one reused weapon list', arsenal.n > 0 && arsenal.sameArray && arsenal.unique, arsenal);

// 4. Vehicles stay merged: a hull plus a few wheel meshes, not ~70.
const vehicle = await page.evaluate(() => {
  const g = window.game;
  const v = g.vehicles[0];
  let meshes = 0;
  v.group.traverse((o) => { if (o.isMesh) meshes++; });
  return { meshes, wheels: v.wheels?.length ?? 0 };
});
assert('vehicle meshes stay merged', vehicle.meshes > 0 && vehicle.meshes < 40, vehicle);

// 5. Bullet / tracer loop: a burst must not leak vectors (list sizes bounded).
const bullets = await page.evaluate(async () => {
  const g = window.game;
  const ref = g.bullets;
  g.debug.aim(true);
  g.debug.fire(true);
  await new Promise((r) => setTimeout(r, 250));
  g.debug.fire(false);
  g.debug.aim(false);
  await new Promise((r) => setTimeout(r, 2500));
  return { sameArray: g.bullets === ref, left: g.bullets.length, tracers: g.enemyTracers.length };
});
assert('bullet list is reused and drains after firing', bullets.sameArray && bullets.left < 4, bullets);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
