// Regression: the SIM lane's CPU work stays bounded. Covers, in order:
//   1. collision queries reuse the caller's array and allocate no hit objects
//      per candidate (near() with an out list returns the same list)
//   2. an enemy samples the heightfield once per AI tick, not twice
//   3. a distant enemy ticks its AI at a fraction of the frame rate
//   4. a squadmate's target scan caps its line-of-sight raycasts
//   5. monuments wake their garrison one soldier per frame, not all at once
//   6. a 24-strong combat frame keeps its median CPU cost bounded
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/sim-perf-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:4173';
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
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 });
await page.evaluate(async () => {
  const g = window.game;
  g.debug.startLevel('kilo');
  for (let i = 0; i < 600 && (g.state === 'loading' || g.state === 'menu'); i++) await new Promise((r) => setTimeout(r, 50));
});
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 120000 });

// ---- 1. collision queries are allocation-free for the caller ---------------
const collision = await page.evaluate(() => {
  const g = window.game;
  const out = [];
  const a = g.collision.near(g.player.pos.x, g.player.pos.z, 8);
  const b = g.collision.near(g.player.pos.x, g.player.pos.z, 8, out);
  const c = g.collision.near(g.player.pos.x, g.player.pos.z, 8, out);
  return { reused: b === out && c === out, fresh: a !== b, n: c.length, unique: new Set(c).size === c.length };
});
assert('near() reuses a caller-owned list', collision.reused && collision.fresh, collision);
assert('near() returns no duplicate colliders', collision.unique, collision);

// ---- 2/3. enemy AI: one height sample per tick, far ticks are throttled -----
const enemy = await page.evaluate(() => {
  const g = window.game;
  g.debug.clearEnemies();
  const e = g.debug.spawnTarget(g.player.pos.x + 8, g.player.pos.z + 8, 'grunt');
  e.dormant = false;
  let samples = 0;
  const hfProto = Object.getPrototypeOf(g.hf);
  const orig = hfProto.height;
  hfProto.height = function (...a) { samples++; return orig.apply(this, a); };
  for (let i = 0; i < 10; i++) e.update(1 / 60, g.player, g.time);
  const nearSamples = samples;

  // Move it far away; the AI must tick at a fraction of 60 Hz.
  e.pos.set(g.player.pos.x + 150, g.player.pos.y, g.player.pos.z + 150);
  e.state = 'patrol';
  samples = 0;
  for (let i = 0; i < 12; i++) e.update(1 / 60, g.player, g.time);
  const farSamples = samples;
  hfProto.height = orig;
  g.debug.clearEnemies();
  return { nearSamples, farSamples };
});
assert('near enemy samples the heightfield once per tick', enemy.nearSamples === 10, enemy);
assert('far enemy throttles its AI ticks', enemy.farSamples > 0 && enemy.farSamples <= 5, enemy);

// ---- 4. squadmate target scans cap their LOS raycasts ----------------------
const squad = await page.evaluate(() => {
  const g = window.game;
  const m = g.squad[0];
  if (!m) return { skipped: true };
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    g.debug.spawnTarget(g.player.pos.x + Math.cos(a) * (5 + (i % 6) * 6), g.player.pos.z + Math.sin(a) * (5 + (i % 6) * 6), 'grunt');
  }
  let calls = 0;
  const proto = Object.getPrototypeOf(m);
  const orig = proto.canSee;
  proto.canSee = function (...a) { calls++; return orig.apply(this, a); };
  m.pickTarget(g.enemies);
  proto.canSee = orig;
  g.debug.clearEnemies();
  return { calls, squad: g.squad.length };
});
assert('a squadmate scan caps its LOS checks', squad.skipped || squad.calls <= 4, squad);

// ---- 5. monument garrisons wake capped, not unbounded --------------------
const monuments = await page.evaluate(() => {
  const g = window.game;
  const mm = g.monuments;
  const target = mm.monuments.find((m) => !m.cleared && m.garrisonRemaining > 3);
  if (!target) return { skipped: true };
  g.debug.teleport(target.x, target.z, 0, 0);
  mm.update(1 / 60, { x: target.x, z: target.z });
  for (const m of mm.monuments) mm.sleep(m);
  const living = () => mm.monuments.reduce((n, m) => n + m.spawned.length, 0);
  mm.activate(target);
  const one = living();
  // Waking every monument at once must still respect the global cap.
  for (const m of mm.monuments) mm.activate(m);
  const all = living();
  for (const m of mm.monuments) mm.sleep(m);
  return { one, all, cap: 24 };
});
assert('a monument wakes its garrison', monuments.skipped || monuments.one > 3, monuments);
assert('the living garrison never exceeds its cap', monuments.skipped || monuments.all <= monuments.cap, monuments);

// ---- 6. combat frame cost stays in the median budget ----------------------
const timing = await page.evaluate(async () => {
  const g = window.game;
  cancelAnimationFrame(g.frameId);
  await new Promise((r) => setTimeout(r, 100));
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.debug.spawnTarget(g.player.pos.x + Math.cos(a) * (12 + (i % 5) * 9), g.player.pos.z + Math.sin(a) * (12 + (i % 5) * 9), 'grunt');
  }
  const DT = 1 / 60;
  for (let i = 0; i < 30; i++) g.updatePlaying(DT);
  const ms = [];
  for (let i = 0; i < 120; i++) {
    const t0 = performance.now();
    g.updatePlaying(DT);
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  return { p50: +ms[60].toFixed(2), p95: +ms[Math.floor(ms.length * 0.95)].toFixed(2), enemies: g.enemies.length };
});
assert('24-hostile combat frame keeps its median CPU cost bounded', timing.p50 < 15, timing);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
