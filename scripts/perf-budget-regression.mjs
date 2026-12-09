#!/usr/bin/env node
/**
 * Perf budget gate (GATE lane).
 *
 * Drives the built game in headless Chrome through seven fixed hot-spot
 * scenarios, samples the frame probe (src/perf/probe.ts) and fails when any
 * scenario is over budget in perf-budget.json.
 *
 * Scenarios (all deterministic from the world seed):
 *   spawn          the landing point, looking at the FOB
 *   forest         the densest forest biome cluster on the island
 *   monument       the busiest monument, garrison awake and alert
 *   night-wildlife midnight in the wilds with the animal population up
 *   landmarks      the view with the most monuments inside their draw radius
 *   combat         a ring of enemies around the player while firing
 *   fast-travel    a long teleport, measuring the chunk streaming spike
 *
 * What transfers from this machine (no GPU, software GL): draw calls,
 * triangles, geometries/textures/programs, JS heap and the game's own CPU
 * update time per frame. FPS and render ms do not transfer - the rasteriser
 * dominates them here - so they are reported but never budgeted.
 *
 * The sim runs at a fixed 1/60 s step while measuring (game.frame is fed
 * 1/60 instead of the real elapsed time): the software rasteriser runs at 1-2
 * fps, and per-frame update cost scales with dt, so the fixed step makes the
 * CPU numbers match a 60 fps machine. Setup waits still run on real dt so
 * streaming and wildlife spawn at normal speed.
 *
 * Usage:
 *   npm run build && npm run preview -- --port 4173
 *   flock /tmp/fm-akbar-browser.lock node scripts/perf-budget-regression.mjs
 *
 * Options:
 *   --frames N     frames per scenario (default 80, or PERF_FRAMES)
 *   --only a,b     run only these scenarios
 *   --no-budget    measure and print, do not check perf-budget.json
 *   --json PATH    write the raw results as JSON (also PERF_OUT)
 *   --verbose      print the per-subsystem CPU table per scenario
 *   --shots        save a screenshot per scenario (needs PERF_SHOTS_DIR)
 *   GAME_URL       base URL (default http://localhost:4173)
 *
 * Exit code 0 means every scenario is inside its budget.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GAME_URL = process.env.GAME_URL || 'http://localhost:4173';
const BUDGET_FILE = resolve(root, 'perf-budget.json');

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const FRAMES = Math.max(20, Number(option('frames', process.env.PERF_FRAMES || 80)));
const JSON_OUT = option('json', process.env.PERF_OUT || null);
const NO_BUDGET = argv.includes('--no-budget');
const VERBOSE = argv.includes('--verbose');
const SHOTS = argv.includes('--shots');
const SHOTS_DIR = process.env.PERF_SHOTS_DIR || null;
const ONLY = option('only', '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const SCENARIOS = ['spawn', 'forest', 'monument', 'night-wildlife', 'landmarks', 'combat', 'fast-travel'].filter(
  (name) => ONLY.length === 0 || ONLY.includes(name)
);

/** Which owner lane a subsystem's cost would be routed to. */
const LANE_OF = {
  terrain: 'RENDER',
  resources: 'RENDER',
  sky: 'RENDER',
  effects: 'RENDER',
  building: 'RENDER',
  worldApi: 'RENDER',
  viewmodel: 'RENDER',
  ai: 'SIM',
  squad: 'SIM',
  bullets: 'SIM',
  tracers: 'SIM',
  activities: 'SIM',
  defense: 'SIM',
  survival: 'SIM',
  wildlife: 'SIM',
  monuments: 'SIM',
  player: 'SIM',
  arsenal: 'SIM',
  level: 'SIM',
  ui: 'LEAD',
  audio: 'LEAD',
  sim: 'LEAD',
};

const ms = (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1));
const k = (v) => `${(v / 1000).toFixed(0)}k`;

/**
 * Runs in the page. Everything it needs is on window: no module scope.
 * Sets the scenario up, settles streaming, resets the probe and returns
 * metadata about the spot. Measurement happens after it returns.
 */
async function setupScenario(name) {
  const g = window.game;
  const probe = window.ironfallPerf.probe;
  probe.install(g);
  probe.reset();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Wait for n real frames of the game loop. */
  const awaitFrames = (n) =>
    new Promise((resolve) => {
      let left = n;
      const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
  // The sim step is decoupled from the rasteriser only while measuring: see
  // the file header. Setup runs on the real dt.
  window.__perfFixedDt = false;
  if (!window.__perfDtWrapped) {
    window.__perfDtWrapped = true;
    const originalFrame = g.frame;
    g.frame = function (dt) {
      return originalFrame.call(this, window.__perfFixedDt ? 1 / 60 : dt);
    };
  }

  // Comparable across merges: the software rasteriser must not trigger the
  // adaptive quality tiers, and the day/night clock must not drift.
  g.applyPerfTier = () => {};
  g.perfTier = 0;
  g.sky.cycle.paused = true;
  g.sky.setTime(0.36);
  // Start each scenario from a quiet world.
  for (const m of g.monuments.monuments) g.monuments.sleep(m);
  g.debug.clearEnemies();
  g.player.health = 100;
  g.hunger = 100;
  g.thirst = 100;

  /**
   * Wait until streaming is settled: the resident chunk count is stable and
   * the terrain streamer has drained its build queue and LOD rebuilds. Without
   * the second half the measured window still contains the tail of a teleport
   * load and the update percentiles are meaningless.
   */
  const settle = async (maxMs = 60000) => {
    let last = -1;
    let stable = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < maxMs) {
      await wait(400);
      const n = g.world.residentChunks().length;
      const busy = (g.terrain.buildQueue?.length ?? 0) > 0 || (g.terrain.lodDirty?.some(Boolean) ?? false);
      if (n === last && !busy) {
        if (++stable >= 2) {
          await awaitFrames(6);
          return n;
        }
      } else {
        stable = 0;
        last = n;
      }
    }
    return last;
  };

  /** Densest cluster of the given biomes on a 64 m grid, away from water/cliffs. */
  const findSpot = (biomes, avoidWater = true) => {
    const half = g.world.config.extent * 0.88;
    const step = 64;
    const pts = [];
    for (let x = -half; x <= half; x += step) {
      for (let z = -half; z <= half; z += step) {
        if (!biomes.includes(g.world.biomeAt(x, z).id)) continue;
        if (avoidWater && g.world.isWater(x, z)) continue;
        if (g.world.slopeAt(x, z) > 0.55) continue;
        pts.push({ x, z });
      }
    }
    if (!pts.length) return { x: 0, z: 0 };
    let best = pts[0];
    let bestN = -1;
    for (const p of pts) {
      let n = 0;
      for (const q of pts) if (Math.hypot(p.x - q.x, p.z - q.z) <= 192) n++;
      if (n > bestN) {
        bestN = n;
        best = p;
      }
    }
    return best;
  };

  let meta = {};
  if (name === 'spawn') {
    const s = g.world.spawn();
    g.debug.teleport(s.x, s.z, 0.3, 0);
    await settle();
    await wait(1200);
    meta = { spot: [Math.round(s.x), Math.round(s.z)] };
  } else if (name === 'forest') {
    const spot = findSpot(['forest']);
    g.debug.teleport(spot.x, spot.z, 0, 0);
    await settle();
    await wait(1200);
    meta = { spot: [spot.x, spot.z] };
  } else if (name === 'monument') {
    const list = g.monuments.monuments;
    let best = list[0];
    let bestScore = -1;
    for (const m of list) {
      const garrison = m.def.garrison.reduce((s, e) => s + e.count, 0);
      const loot = m.def.loot.reduce((s, l) => s + l.count, 0);
      const score = garrison * 2 + loot + (m.def.tier === 'large' ? 8 : m.def.tier === 'medium' ? 4 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    g.debug.teleport(best.x + best.radius * 0.5, best.z, 0, 0);
    g.debug.aimAt(best.x, best.h + 1.5, best.z);
    await settle();
    g.monuments.activate(best);
    await wait(800);
    for (const e of g.enemies) e.dormant = false;
    await wait(1500);
    meta = { monument: best.def.name, enemies: g.enemies.length };
  } else if (name === 'night-wildlife') {
    g.sky.setTime(0.0);
    const spot = findSpot(['forest', 'scrub', 'autumn', 'marsh']);
    g.debug.teleport(spot.x, spot.z, 1.1, 0);
    await settle();
    const t0 = performance.now();
    while (g.survival.wildlife.alive.length < 6 && performance.now() - t0 < 75000) await wait(500);
    await wait(1200);
    meta = { spot: [spot.x, spot.z], animals: g.survival.wildlife.alive.length, timeOfDay: g.sky.timeOfDay };
  } else if (name === 'landmarks') {
    const list = g.monuments.monuments;
    const near = (m) => list.filter((o) => Math.hypot(m.x - o.x, m.z - o.z) <= 360);
    let best = list[0];
    let bestNear = near(best);
    for (const m of list) {
      const n = near(m);
      if (n.length > bestNear.length) {
        best = m;
        bestNear = n;
      }
    }
    let cx = 0;
    let cz = 0;
    for (const o of bestNear) {
      cx += o.x;
      cz += o.z;
    }
    cx /= bestNear.length;
    cz /= bestNear.length;
    g.debug.teleport(cx, cz, 0, 0);
    // Aim across the cluster at eye height: aiming at the ground would point
    // the camera at your feet when the centroid sits next to the monument.
    g.debug.aimAt(best.x, g.player.pos.y + g.player.curEye, best.z);
    await settle();
    await wait(1500);
    meta = { centre: [Math.round(cx), Math.round(cz)], monumentsNearBest: bestNear.length, monumentsInView: list.filter((o) => Math.hypot(o.x - cx, o.z - cz) <= 360).length };
  } else if (name === 'combat') {
    // Open ground away from any monument, so the fight's cost is the enemies
    // and effects themselves - not an unrelated garrison waking up behind us.
    const spot = findSpot(['scrub', 'sand', 'rock']);
    g.debug.teleport(spot.x, spot.z, 0.3, 0);
    await settle();
    g.player.health = 100000;
    g.debug.ammoFill();
    g.debug.equip('rifle');
    // A heavy but realistic fight: a full garrison plus reinforcements. The
    // world cap is 24 garrison soldiers, but one monument fields at most ~8.
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 14 + (i % 6) * 6;
      const e = g.debug.spawnTarget(spot.x + Math.cos(a) * r, spot.z + Math.sin(a) * r, ['grunt', 'marksman', 'heavy'][i % 3]);
      e.dormant = false;
    }
    await wait(1500);
    window.__perfHeal = setInterval(() => {
      g.player.health = 100000;
    }, 400);
    window.__perfBurst = setInterval(() => {
      g.debug.fire(true);
      setTimeout(() => g.debug.fire(false), 140);
    }, 380);
    let enemyMeshes = 0;
    for (const e of g.enemies) e.group.traverse((o) => { if (o.isMesh) enemyMeshes++; });
    meta = { enemies: g.enemies.length, enemyMeshes };
  } else if (name === 'fast-travel') {
    const s = g.world.spawn();
    g.debug.teleport(s.x, s.z, 0.3, 0);
    await settle();
    const chunksBefore = g.world.residentChunks().length;
    const tx = -s.x * 0.9 + 300;
    const tz = -s.z * 0.9;
    if (window.gc) window.gc();
    window.__perfFixedDt = true;
    probe.reset();
    // Measure from the first frame after the jump: chunks stream in around us.
    g.debug.teleport(tx, tz, 0.3, 0);
    return { from: [Math.round(s.x), Math.round(s.z)], to: [Math.round(tx), Math.round(tz)], chunksBefore };
  }

  window.__perfFixedDt = true;
  if (window.gc) window.gc();
  probe.reset();
  return meta;
}

/** Runs in the page: stop the combat drivers and leave the world quiet. */
function teardownScenario() {
  clearInterval(window.__perfBurst);
  clearInterval(window.__perfHeal);
  const g = window.game;
  g.debug.fire(false);
  g.debug.aim(false);
  g.debug.clearEnemies();
  if (window.gc) window.gc();
}

const scenarioBudget = (budget, name) => ({
  ...(budget.defaults ?? {}),
  ...(budget.scenarios?.[name] ?? {}),
});

function checkScenario(snapshot, budget) {
  const checks = [
    { key: 'draws', label: 'draws p95', value: snapshot.drawCalls.p95, limit: budget.draws },
    { key: 'triangles', label: 'tris p95', value: snapshot.triangleCount.p95, limit: budget.triangles },
    { key: 'heapMB', label: 'heap', value: snapshot.heapMB, limit: budget.heapMB },
    { key: 'updateP50Ms', label: 'update p50', value: snapshot.updateMs.p50, limit: budget.updateP50Ms },
    { key: 'updateP95Ms', label: 'update p95', value: snapshot.updateMs.p95, limit: budget.updateP95Ms },
    { key: 'updateMaxMs', label: 'update max', value: snapshot.updateMs.max, limit: budget.updateMaxMs },
  ];
  return checks
    .filter((c) => typeof c.limit === 'number')
    .map((c) => ({ ...c, ok: c.value <= c.limit, over: c.value > c.limit ? c.value - c.limit : 0 }));
}

/** The lane that owns most of a scenario's CPU when a check fails. */
function topLane(snapshot) {
  const subs = Object.entries(snapshot.subsystems).sort((a, b) => b[1].p95 - a[1].p95);
  if (!subs.length) return { lane: 'LEAD', subsystem: '-' };
  const [subsystem] = subs[0];
  return { lane: LANE_OF[subsystem] ?? 'LEAD', subsystem };
}

const results = [];
let browser;
try {
  browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-precise-memory-info',
      '--js-flags=--expose-gc',
    ],
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300));
  });
  await page.goto(GAME_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.game && window.game.state !== 'loading' && window.ironfallPerf, null, {
    timeout: 180000,
  });

  // Drop into the world once, then keep one run for every scenario.
  await page.evaluate(async () => {
    const g = window.game;
    if (g.state === 'menu') g.debug.start();
    for (let i = 0; i < 600 && g.state !== 'playing'; i++) await new Promise((r) => setTimeout(r, 100));
  });
  await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 120000 });

  // The software rasteriser is the only reason this is slow: render at a
  // quarter of the pixels. Draw calls, triangles and CPU time do not change.
  await page.evaluate(() => {
    const g = window.game;
    g.applyPerfTier = () => {};
    g.perfTier = 0;
    g.renderer.setPixelRatio(0.5);
    g.composer.setPixelRatio(0.5);
    g.composer.setSize(window.innerWidth, window.innerHeight);
  });

  for (const name of SCENARIOS) {
    const started = Date.now();
    const meta = await page.evaluate(setupScenario, name);
    await page.waitForFunction((n) => window.ironfallPerf.probe.snapshot().frames >= n, FRAMES, {
      timeout: 300000,
      polling: 500,
    });
    const snapshot = await page.evaluate(() => window.ironfallPerf.probe.snapshot());
    if (SHOTS && SHOTS_DIR) {
      mkdirSync(resolve(SHOTS_DIR), { recursive: true });
      await page.screenshot({ path: resolve(SHOTS_DIR, `${name}.png`) });
    }
    await page.evaluate(teardownScenario);
    results.push({ name, meta, snapshot, wallMs: Date.now() - started });
    console.log(
      `measured ${name.padEnd(14)} ${String(snapshot.frames).padStart(3)} frames in ${((Date.now() - started) / 1000).toFixed(1)}s`
    );
  }

  if (errors.length) {
    console.log(`PAGE ERRORS ${errors.length}:`);
    for (const e of errors.slice(0, 10)) console.log('  ' + e);
  }
  if (JSON_OUT) {
    mkdirSync(dirname(resolve(JSON_OUT)), { recursive: true });
    writeFileSync(resolve(JSON_OUT), JSON.stringify({ url: GAME_URL, frames: FRAMES, results }, null, 2) + '\n');
    console.log(`wrote ${JSON_OUT}`);
  }
} finally {
  await browser?.close();
}

const budget = NO_BUDGET ? null : JSON.parse(readFileSync(BUDGET_FILE, 'utf8'));
let failed = 0;

console.log('');
console.log('SCENARIO        DRAWS          TRIS           HEAP        UPDATE p50/p95 ms');
console.log('-'.repeat(84));
for (const r of results) {
  const s = r.snapshot;
  const b = budget ? scenarioBudget(budget, r.name) : {};
  const checks = budget ? checkScenario(s, b) : [];
  const bad = checks.filter((c) => !c.ok);
  if (bad.length) failed++;
  const drawCell = `${Math.round(s.drawCalls.p95)}${typeof b.draws === 'number' ? '/' + b.draws : ''}`;
  const triCell = `${k(s.triangleCount.p95)}${typeof b.triangles === 'number' ? '/' + k(b.triangles) : ''}`;
  const heapCell = `${s.heapMB.toFixed(0)}${typeof b.heapMB === 'number' ? '/' + b.heapMB : ''} MB`;
  const cpuCell = `${ms(s.updateMs.p50)}/${ms(s.updateMs.p95)}${typeof b.updateP95Ms === 'number' ? ' (max ' + ms(s.updateMs.max) + ')' : ''}`;
  console.log(
    `${r.name.padEnd(14)}  ${drawCell.padEnd(13)}  ${triCell.padEnd(13)}  ${heapCell.padEnd(12)}  ${cpuCell}  ${bad.length ? 'FAIL' : budget ? 'PASS' : ''}`
  );
  if (VERBOSE) {
    const subs = Object.entries(s.subsystems).sort((a, b2) => b2[1].p95 - a[1].p95);
    for (const [label, v] of subs) {
      console.log(`    ${label.padEnd(12)} p50 ${ms(v.p50).padStart(6)}  p95 ${ms(v.p95).padStart(6)}  max ${ms(v.max).padStart(6)}`);
    }
    console.log(
      `    fps ${s.fps.toFixed(1)} (software rasteriser - not representative)  geo ${s.geometries}  tex ${s.textures}  prog ${s.programs}`
    );
  }
  for (const c of bad) {
    const lane = topLane(s);
    const unit = c.key === 'heapMB' ? ' MB' : c.key === 'triangles' ? ' tris' : c.key === 'draws' ? ' draws' : ' ms';
    console.log(
      `  OVER ${c.label} ${c.value.toFixed(c.key.endsWith('Ms') ? 2 : 0)} > ${c.limit}${unit} by ${c.over.toFixed(c.key.endsWith('Ms') ? 2 : 0)} - cost sits in ${lane.subsystem} -> ${lane.lane}`
    );
  }
}

console.log('-'.repeat(84));
if (!budget) {
  console.log(`MEASURED ${results.length} scenarios (--no-budget: nothing checked)`);
} else if (failed === 0) {
  console.log(`PERF BUDGET OK: ${results.length} scenarios inside ${BUDGET_FILE}`);
} else {
  console.log(`PERF BUDGET FAILED: ${failed}/${results.length} scenarios over budget`);
}
process.exit(budget && failed > 0 ? 1 : 0);
