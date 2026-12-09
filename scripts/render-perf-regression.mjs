// Regression: the render-side triangle budget. Covers, in order:
//   1. the resource field is split into a near (full detail) and a far (LOD)
//      pool, both drawn, with every node assigned to one of them
//   2. the split follows distance: everything close is near, everything far is far
//   3. the resource pools stay under their triangle budget (the LOD split is
//      worth ~113k triangles - a revert to one full-detail pool fails here)
//   4. a plain frame and a shadow-refresh frame both stay under their budgets
//   5. harvesting still works from the far pool (gameplay did not change)
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/render-perf-regression.mjs
// On a shared machine wrap the run in the project browser lock:
//   flock /tmp/fm-akbar-browser.lock nice -n 10 node scripts/render-perf-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:4173';
const errors = [];
const results = [];
const assert = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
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
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 180000 });
await page.evaluate(() => window.game.debug.start());
await page.waitForTimeout(5000);

// 1 + 2. Pool split and distance policy.
const split = await page.evaluate(() => {
  const g = window.game;
  const p = g.player.pos;
  const pools = {};
  let nearTris = 0;
  let farTris = 0;
  let nearCount = 0;
  let farCount = 0;
  const meshes = (m) => ((m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3) * m.count;
  for (const [k, m] of Object.entries(g.resources.inst)) {
    const f = g.resources.farInst[k];
    pools[k] = { near: m.count, far: f.count, nearTris: meshes(m), farTris: meshes(f), sharedMaterial: m.material === f.material, farNoShadow: !f.castShadow && f.receiveShadow };
    nearTris += meshes(m);
    farTris += meshes(f);
    nearCount += m.count;
    farCount += f.count;
  }
  const nodes = g.resources.nodes;
  let unassigned = 0;
  let nearRule = 0;
  let farRule = 0;
  let nearMax = 0;
  for (const n of nodes) {
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (n.pool === 'none' || !n.active) unassigned++;
    if (d < 90 && n.pool !== 'near') nearRule++;
    if (d > 120 && n.pool !== 'far') farRule++;
    if (n.pool === 'near') nearMax = Math.max(nearMax, d);
  }
  return {
    pools,
    nearTris,
    farTris,
    totalTris: nearTris + farTris,
    nearCount,
    farCount,
    nodes: nodes.length,
    unassigned,
    nearRule,
    farRule,
    nearMax,
  };
});
const poolValues = Object.values(split.pools);
assert('resource field has a near and a far pool for every type', poolValues.length >= 8 && poolValues.every((p) => p.near + p.far > 0), split.pools);
assert('near and far pools are both drawn', split.nearCount > 0 && split.farCount > 0, { near: split.nearCount, far: split.farCount });
assert('far pools share the near material and cast no shadow (85m shadow camera)', poolValues.every((p) => p.sharedMaterial && p.farNoShadow), {});
assert('every resource node is assigned to a pool', split.unassigned === 0 && split.nearCount + split.farCount === split.nodes, { unassigned: split.unassigned, pools: split.nearCount + split.farCount, nodes: split.nodes });
assert('nodes under 90m are near, nodes over 120m are far', split.nearRule === 0 && split.farRule === 0, { nearRule: split.nearRule, farRule: split.farRule, nearMax: Math.round(split.nearMax) });

// 3. Triangle budget for the whole resource field.
assert('resource field stays under its triangle budget', split.totalTris < 65000, { total: Math.round(split.totalTris), near: Math.round(split.nearTris), far: Math.round(split.farTris), budget: 65000 });

// 4. Frame budgets (plain frame and the shadow-refresh frame).
const frames = await page.evaluate(async () => {
  const g = window.game;
  const ts = [];
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => requestAnimationFrame(r));
    ts.push(g.renderer.info.render.triangles);
  }
  const s = [...ts].sort((a, b) => a - b);
  return { p50: s[10], max: s[s.length - 1] };
});
assert('frame triangles stay under budget (p50)', frames.p50 < 160000, { p50: frames.p50, budget: 160000 });
assert('shadow-refresh frame stays under budget (max of 20)', frames.max < 200000, { max: frames.max, budget: 200000 });

// 5. Gameplay: a node in the far pool still harvests.
const harvest = await page.evaluate(async () => {
  const g = window.game;
  const p = g.player.pos;
  const farTree = g.resources.nodes.find((n) => n.type === 'tree' && !n.dead && n.pool === 'far');
  if (!farTree) return { found: false };
  const key = farTree.key;
  for (let i = 0; i < 60 && !farTree.dead; i++) {
    g.resources.harvest(farTree, 'hatchet', p.clone());
    await new Promise((r) => setTimeout(r, 10));
  }
  return { found: true, key, dead: farTree.dead, active: farTree.active, pool: farTree.pool };
});
assert('a far-pool tree still harvests and fells', harvest.found && harvest.dead && harvest.active, harvest);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
