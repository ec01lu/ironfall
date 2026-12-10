// Regression: the monuments layer.
//   1. every legacy mission is a monument in the open world
//   2. the five mission monuments claim the valley's sites, extras fill the world
//   3. garrisons stream by distance (spawn near, despawn far) and stay capped
//   4. Conquest flags come from the monuments, not fixed coordinates
//   5. loot containers open through the manager and grant through the host
//   6. a save keeps the layout and the looted state
//   7. the monument layer stays inside the perf budget
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 24130
//   GAME_URL=http://127.0.0.1:24130 node scripts/monuments-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://127.0.0.1:5174';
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
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
});

await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 90000 });

/** Start a fresh run and give the world a moment to stream. */
async function fresh() {
  await page.evaluate(async () => {
    window.game.debug.start();
    await new Promise((r) => setTimeout(r, 1400));
  });
}

// ---- 1/2. every mission is a monument, in the world ----------------------
await fresh();
const layout = await page.evaluate(() => {
  const g = window.game;
  const ms = g.monuments.monuments;
  const extent = g.world.config.extent;
  return {
    total: ms.length,
    kinds: ms.map((m) => m.def.kind),
    missionPlaces: ['fob', 'checkpoint', 'outpost-kilo', 'ridge-relay', 'village-depot'].filter((k) => ms.some((m) => m.def.kind === k)),
    homeDistance: +Math.hypot(ms.find((m) => m.def.kind === 'fob').x - g.world.spawn().x, ms.find((m) => m.def.kind === 'fob').z - g.world.spawn().z).toFixed(2),
    activities: Object.fromEntries(ms.filter((m) => m.def.activity).map((m) => [m.def.activity, m.def.kind])),
    inside: ms.every((m) => Math.abs(m.x) <= extent + 250 && Math.abs(m.z) <= extent + 250),
    dry: ms.every((m) => !g.world.isWater(m.x, m.z)),
  };
});
assert('every legacy mission is a monument', ['foothold', 'conquest', 'raid', 'defense'].every((a) => layout.activities[a]), layout.activities);
assert('the five mission monuments exist', ['fob', 'checkpoint', 'outpost-kilo', 'ridge-relay', 'village-depot'].every((k) => layout.kinds.includes(k)), layout.kinds.slice(0, 5));
assert('the world has more monuments than the old missions', layout.total > 5, layout.total);
assert('the extra monuments are all different kinds', new Set(layout.kinds).size === layout.kinds.length, layout.kinds);
assert('all monuments stand on dry world ground', layout.inside && layout.dry, { inside: layout.inside, dry: layout.dry });
assert('the five mission places are still on the board', layout.missionPlaces.length === 5, layout.missionPlaces);
assert('the FOB stands at the player spawn', layout.homeDistance < 1, layout.homeDistance);

// ---- 2b. the ten new landmarks -----------------------------------------
const LANDMARK_KINDS = ['tide-rig', 'crash-site', 'salt-mine', 'signal-garden', 'quarry-fort', 'grave-ferry', 'firewatch', 'sawmill', 'sub-pen', 'dead-eye', 'amber-temple', 'wind-orchard', 'prison-block', 'stilt-village', 'ammo-dump'];
const landmarks = await page.evaluate((kinds) => {
  const g = window.game;
  const markers = g.monuments.layout();
  return kinds.map((k) => {
    const m = g.monuments.byKind(k);
    if (!m) return { kind: k, missing: true };
    const marker = markers.find((x) => x.kind === k);
    return {
      kind: k,
      site: m.site.id,
      x: Math.round(m.x),
      z: Math.round(m.z),
      dry: !g.world.isWater(m.x, m.z),
      loot: m.loot.length,
      garrison: m.garrisonRemaining,
      marker: !!marker && marker.name === m.def.name && marker.short === m.def.short && marker.radius === m.radius,
    };
  });
}, LANDMARK_KINDS);
assert('all ten landmarks are placed', landmarks.every((l) => !l.missing), landmarks.filter((l) => l.missing).map((l) => l.kind));
assert('every landmark claimed a world site', landmarks.every((l) => typeof l.site === 'string' && l.site.length > 0), landmarks.map((l) => `${l.kind}@${l.site}`));
assert('every landmark stands on dry world ground', landmarks.every((l) => l.dry), landmarks.filter((l) => !l.dry).map((l) => l.kind));
assert('every landmark has loot and a garrison', landmarks.every((l) => l.loot > 0 && l.garrison > 0), landmarks.map((l) => `${l.kind}:${l.loot}l/${l.garrison}e`));
assert('every landmark is on the map marker list', landmarks.every((l) => l.marker), landmarks.filter((l) => !l.marker).map((l) => l.kind));

// ---- 2c. a landmark streams by distance like the rest ------------------
const landmarkStream = await page.evaluate(async () => {
  const g = window.game;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const m = g.monuments.byKind('firewatch');
  g.player.spawn(m.x + 4, m.z + 4, 0);
  for (let i = 0; i < 150 && !m.active; i++) await wait(100);
  const near = { active: m.active, spawned: m.spawned.length, discovered: m.discovered };
  g.player.spawn(24, 30, 0);
  for (let i = 0; i < 150 && m.active; i++) await wait(100);
  return { near, away: { active: m.active, spawned: m.spawned.length } };
});
assert('a landmark wakes its garrison when approached', landmarkStream.near.active && landmarkStream.near.spawned > 0, landmarkStream.near);
assert('a landmark sleeps again when left', landmarkStream.away.active === false && landmarkStream.away.spawned === 0, landmarkStream.away);

// ---- 3. distance streaming ----------------------------------------------
const streaming = await page.evaluate(async () => {
  const g = window.game;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // Far monument: the warehouse, at the edge of the valley.
  const far = g.monuments.byKind('warehouse');
  const before = { active: far.active, spawned: far.spawned.length, dist: Math.hypot(far.x - g.player.pos.x, far.z - g.player.pos.z) };
  g.player.spawn(far.x + 4, far.z + 4, 0);
  // Stream in: poll instead of a fixed wait, software rendering is slow.
  for (let i = 0; i < 400 && !far.active; i++) await wait(100);
  const near = { active: far.active, spawned: far.spawned.length, discovered: far.discovered };
  g.player.spawn(24, 30, 0);
  for (let i = 0; i < 200 && far.active; i++) await wait(100);
  const away = { active: far.active, spawned: far.spawned.length };
  return { before, near, away, activateRadius: g.monuments.constructor.ACTIVATE_RADIUS };
});
assert('a far monument starts asleep', streaming.before.active === false && streaming.before.spawned === 0, streaming.before);
assert('walking up wakes its garrison', streaming.near.active === true && streaming.near.spawned > 0, streaming.near);
assert('walking away sends it back to sleep', streaming.away.active === false && streaming.away.spawned === 0, streaming.away);
assert('walking up marks the monument discovered', streaming.near.discovered === true, streaming.near);

// ---- 4. Conquest flags come from monuments ------------------------------
const flags = await page.evaluate(() => {
  const g = window.game;
  const fromWorld = g.monuments.flags();
  const fromCapture = g.capture ? g.capture.points.map((p) => ({ id: p.def.id, label: p.def.label, x: p.def.x, z: p.def.z })) : [];
  return { fromWorld: fromWorld.map((f) => ({ id: f.id, x: f.x, z: f.z })), fromCapture };
});
assert('Conquest has three flags', flags.fromCapture.length === 3, flags.fromCapture);
assert('each flag sits on a monument', flags.fromWorld.length === 3 && flags.fromCapture.every((c) => flags.fromWorld.some((w) => w.id === c.id && w.x === c.x && w.z === c.z)), { fromWorld: flags.fromWorld, fromCapture: flags.fromCapture });

// ---- 5. loot -----------------------------------------------------------
const loot = await page.evaluate(async () => {
  const g = window.game;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const holder = g.monuments.monuments.find((m) => m.loot.some((l) => !l.looted));
  if (!holder) return { ok: false, why: 'no loot' };
  const item = holder.loot.find((l) => !l.looted);
  g.player.spawn(item.x + 0.4, item.z, 0);
  await wait(250);
  const found = g.monuments.nearestLoot(g.player.pos);
  const invBefore = g.inventory.serialize();
  g.monuments.openLoot(holder, item);
  await wait(100);
  const invAfter = g.inventory.serialize();
  return {
    ok: !!found && found.loot.id === item.id && item.looted && JSON.stringify(invBefore) !== JSON.stringify(invAfter),
    found: found?.loot.id ?? null,
    expected: item.id,
    looted: item.looted,
    changed: JSON.stringify(invBefore) !== JSON.stringify(invAfter),
  };
});
assert('a loot container is found, opened and grants items', loot.ok, loot);

// ---- 5b. clearing a garrison ----
const cleared = await page.evaluate(async () => {
  const g = window.game;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const far = g.monuments.byKind('warehouse');
  g.player.spawn(far.x + 4, far.z + 4, 0);
  for (let i = 0; i < 400 && !far.active; i++) await wait(100);
  const spawned = far.spawned.length;
  g.debug.killAll();
  for (let i = 0; i < 150 && !far.cleared; i++) await wait(100);
  return { spawned, cleared: far.cleared, remaining: far.garrisonRemaining };
});
assert('wiping a garrison clears the monument', cleared.spawned > 0 && cleared.cleared && cleared.remaining === 0, cleared);

// ---- 6. save / load -----------------------------------------------------
const saved = await page.evaluate(async () => {
  const g = window.game;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const lootedBefore = g.monuments.monuments.flatMap((m) => m.loot.filter((l) => l.looted).map((l) => l.id));
  const layoutBefore = g.monuments.monuments.map((m) => `${m.def.kind}@${m.site.id}`);
  const discoveredBefore = g.monuments.monuments.filter((m) => m.discovered).map((m) => m.id);
  const clearedBefore = g.monuments.monuments.filter((m) => m.cleared).map((m) => m.id);
  g.save();
  g.loadGame();
  await wait(1200);
  const lootedAfter = g.monuments.monuments.flatMap((m) => m.loot.filter((l) => l.looted).map((l) => l.id));
  const layoutAfter = g.monuments.monuments.map((m) => `${m.def.kind}@${m.site.id}`);
  const discoveredAfter = g.monuments.monuments.filter((m) => m.discovered).map((m) => m.id);
  const clearedAfter = g.monuments.monuments.filter((m) => m.cleared).map((m) => m.id);
  return {
    lootedBefore,
    clearedKept: clearedBefore.length > 0 && clearedBefore.every((id) => clearedAfter.includes(id)),
    discoveredKept: discoveredBefore.every((id) => discoveredAfter.includes(id)),
    discovered: discoveredBefore.length,
    kept: JSON.parse(JSON.stringify(lootedBefore)).every((id) => lootedAfter.includes(id)),
    layoutKept: layoutBefore.every((id) => layoutAfter.includes(id)),
    n: lootedBefore.length,
  };
});
assert('a save keeps the layout and the looted containers', saved.n > 0 && saved.kept && saved.layoutKept, saved);
assert('a save keeps discovered monuments', saved.discovered > 0 && saved.discoveredKept, { discovered: saved.discovered, kept: saved.discoveredKept });
assert('a save keeps cleared monuments', saved.clearedKept, saved.clearedKept);

// ---- 6b. HUD intel -----------------------------------------------------
const intel = await page.evaluate(() => {
  const g = window.game;
  return g.monuments.intel(g.player.pos);
});
assert('intel names the nearest monument', !!intel.nearest && typeof intel.nearest.distance === 'number' && intel.total > 5, intel);
assert('intel counts discovered monuments', intel.discovered > 0 && intel.discovered <= intel.total, intel);

// ---- 7. performance budget ---------------------------------------------
const perf = await page.evaluate(async () => {
  const g = window.game;
  await new Promise((r) => setTimeout(r, 800));
  const stats = g.monuments.stats();
  return {
    ...stats,
    drawCalls: g.renderer.info.render.calls,
    tris: g.renderer.info.render.triangles,
    heapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    cap: 24,
  };
});
assert('the monument layer stays low-poly', perf.triangles < 200000, perf.triangles);
assert('the monument layer stays under the draw-call budget', perf.drawCalls < 600, perf.drawCalls);
assert('the living garrison respects the cap', perf.activeGarrison <= perf.cap, { active: perf.activeGarrison, cap: perf.cap });

console.log('\nPERF', JSON.stringify(perf));
console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const passed = results.filter((r) => r.ok).length;
console.log(`RESULT ${passed}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(passed === results.length && errors.length === 0 ? 0 : 1);
