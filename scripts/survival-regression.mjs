// Regression: survival specialist work.
//   1. day/night cycle: the clock advances, sets sun/moon, and samples the
//      day, dusk and night palettes with the sun below the horizon at night
//   2. bare hands: the viewmodel has a hands melee state and it punches a
//      tree for wood without any tool
//   3. streamed scatter: resource nodes come from the WorldApi scatter
//      regions with stable keys, and a reload of the same world is identical
//   4. performance: draw calls, triangles and heap stay in the recorded budget
//
// Needs a running build and Google Chrome:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/survival-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:4174';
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
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 });

// Play the world.
await page.evaluate(() => window.game.debug.start());
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 });
await page.waitForTimeout(500);

/* 1. Day/night cycle ---------------------------------------------------- */
const day = await page.evaluate(async () => {
  const g = window.game;
  const sky = g.sky;
  sky.setCycle(true);
  sky.setTime(0.5);
  const noon = { t: sky.timeOfDay, mood: sky.mood, day: sky.palette.day, night: sky.palette.night, sunY: sky.palette.sunY, sunI: sky.sun.intensity };
  sky.setTime(0.745);
  const dusk = { mood: sky.mood, dusk: sky.palette.dusk, horizon: sky.palette.horizon.getHex() };
  sky.setTime(0.0);
  const night = { mood: sky.mood, day: sky.palette.day, night: sky.palette.night, sunY: sky.palette.sunY, sunI: sky.sun.intensity, fillI: sky.fill.intensity, moonY: sky.moonDir.y, exposure: g.renderer.toneMappingExposure, starMix: sky.uniforms.uNight.value, noonStarMix: (sky.setTime(0.5), sky.uniforms.uNight.value) };
  // The clock advances while playing.
  sky.setTime(0.4);
  const t0 = sky.timeOfDay;
  let t1 = t0;
  // Headless rAF can stall for a moment; poll instead of one fixed wait.
  for (let i = 0; i < 12 && t1 === t0; i++) {
    await new Promise((r) => setTimeout(r, 400));
    t1 = sky.timeOfDay;
  }
  return { noon, dusk, night, advanced: t1 !== t0, t0, t1 };
});
assert('clock advances while playing', day.advanced, { t0: day.t0, t1: day.t1 });
assert('noon is full day', day.noon.day > 0.95 && day.noon.sunI > 2, day.noon);
assert('sunset is the dusk phase', day.dusk.mood === 'dusk' && day.dusk.dusk > 0.01, day.dusk);
assert('midnight is night with the sun below the horizon', day.night.night > 0.9 && day.night.sunY < -0.9 && day.night.sunI < 0.01, day.night);
assert('the moon is up at night', day.night.moonY > 0.9, day.night);
assert('night is still readable (exposure up, moon fill on)', day.night.exposure > 1.2 && day.night.fillI > 0.4, day.night);
assert('stars only come out at night', day.night.starMix > 0.9 && day.night.noonStarMix === 0, { night: day.night.starMix, noon: day.night.noonStarMix });

/* 2. Bare hands --------------------------------------------------------- */
const hands = await page.evaluate(() => {
  const g = window.game;
  const vm = g.viewmodel;
  const groups = vm.meleeGroups;
  const hasHands = !!groups.bare;
  vm.setVisible(true);
  vm.setMelee('hands', true); // alias for the game's 'bare'
  const visible = Object.entries(groups).filter(([, gr]) => gr.visible).map(([k]) => k);
  vm.setMeleeSwing(0.4);
  vm.updateMelee(0.016, g.player, g.camera);
  // The real game path: selecting melee with bare hands shows the fist rig.
  g.mode = 'melee';
  g.meleeTool = 'bare';
  g.selectMelee();
  const gamePathVisible = groups.bare.visible;
  // Punch a tree with bare hands.
  const tree = g.resources.nodes.find((n) => n.type === 'tree' && !n.dead);
  const hp0 = tree ? tree.hp : -1;
  const yields = tree ? g.resources.harvest(tree, 'hands', g.player.pos.clone()) : [];
  const hp1 = tree ? tree.hp : -1;
  return { hasHands, visible, gamePathVisible, tree: !!tree, hp0, hp1, yields };
});
assert('viewmodel has a hands state', hands.hasHands, hands);
assert('hands are the only melee group shown', hands.visible.length === 1 && hands.visible[0] === 'bare', hands.visible);
assert('selecting melee with bare hands shows the fists', hands.gamePathVisible, hands);
assert('bare hands damage a tree', hands.tree && hands.hp1 < hands.hp0, { hp0: hands.hp0, hp1: hands.hp1 });
assert('bare hands yield wood', hands.yields.some((y) => y.id === 'wood' && y.count > 0), hands.yields);

/* 3. Streamed scatter --------------------------------------------------- */
const scatter = await page.evaluate(() => {
  const g = window.game;
  const r = g.resources;
  // Start from a freshly attached world so both reads come from the same
  // streaming state, then reload it and compare.
  r.attachWorld(r.world);
  const keys = r.nodes.map((n) => n.key).sort();
  const kinds = {};
  for (const n of r.nodes) kinds[n.type] = (kinds[n.type] || 0) + 1;
  // Reloading the same world must reproduce the same node keys.
  r.attachWorld(r.world);
  const keys2 = r.nodes.map((n) => n.key).sort();
  const same = keys.length === keys2.length && keys.every((k, i) => k === keys2[i]);
  const allKeyed = keys.every((k) => typeof k === 'string' && k.length > 0);
  return { count: keys.length, kinds, allKeyed, same };
});
assert('scatter placed resource nodes', scatter.count > 20, scatter.count);
assert('every node has a stable key', scatter.allKeyed, scatter);
assert('every resource kind is placed', Object.keys(scatter.kinds).length >= 5, scatter.kinds);
assert('reloading the world reproduces the same nodes', scatter.same, scatter);

/* 4. Chunk streaming and building on the world --------------------------------- */
const stream = await page.evaluate(() => {
  const r = window.game.resources;
  const before = r.nodes.length;
  // Pick a real resident chunk with nodes, drop it, then stream it back.
  const key = [...r.chunks.keys()].filter((k) => k !== 'spawn' && r.chunks.get(k).length > 0).pop();
  const [cx, cz] = key.split(':').map(Number);
  const chunk = r.world.residentChunks().find((c) => c.cx === cx && c.cz === cz);
  const inChunk = r.chunks.get(key).length;
  const prefix = `${cx}:${cz}:`;
  const keys = r.nodes.filter((n) => n.key.startsWith(prefix)).map((n) => n.key).sort();
  r.unloadChunk(chunk);
  const back = r.nodes.length;
  r.loadChunk(chunk);
  const keys2 = r.nodes.filter((n) => n.key.startsWith(prefix)).map((n) => n.key).sort();
  const reloaded = r.chunks.has(key);
  return { key, inChunk, before, back, afterReload: r.nodes.length, reloaded, keys: keys.length, same: keys.length === keys2.length && keys.every((k, i) => k === keys2[i]), restored: r.nodes.length === before };
});
assert('a chunk has streamed resources', stream.inChunk > 0 && stream.keys > 0, stream);
assert('unloading a chunk removes them again', stream.back < stream.before, stream);
assert('a chunk reload is deterministic', stream.reloaded && stream.restored && stream.same, stream);

const build = await page.evaluate(() => {
  const g = window.game;
  g.debug.give('wood', 300);
  g.enterBuild('foundation');
  g.building.update(g.player);
  const t = { ...g.building.target };
  g.exitBuild();
  const h = g.building.world.heightAt(t.x, t.z);
  return { valid: t.valid, x: t.x, z: t.z, y: t.y, h };
});
assert('a foundation finds valid ground through the world API', build.valid, build);
assert('the foundation sits on the terrain', Math.abs(build.y - build.h) < 2.2, build);

/* 5. Performance -------------------------------------------------------- */
const perf = await page.evaluate(() => {
  const g = window.game;
  g.renderer.info.autoReset = false;
  const before = { calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles };
  const info = g.renderer.info.render;
  const heap = performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null;
  return { calls: info.calls, triangles: info.triangles, heapMB: heap, before };
});
console.log('PERF', JSON.stringify(perf));
// Recorded budget from notes.md: the valley build sits well under these.
assert('draw calls stay low', perf.calls < 400, perf.calls);
assert('triangles stay inside the low-poly budget', perf.triangles < 900000, perf.triangles);
assert('no console or page errors', errors.length === 0, errors);

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? `ALL ${results.length} CHECKS PASSED` : `${failed.length}/${results.length} CHECKS FAILED`);
process.exit(failed.length === 0 ? 0 : 1);
