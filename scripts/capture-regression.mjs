// Regression: round-5 Conquest bugs in Night Raid (capture points and
// reinforcement tickets). Covers, in order:
//   1. flags bleed by real control, not ownership (no phantom drain)
//   2. hostiles defend and retake flags
//   3. mission tracker / compass / insertion banner follow the flags
//   4. the ticket win takes 2-3 minutes of holding, not 43 seconds
//   5. capture ticks from a vehicle
//   6. a contested flag says CONTESTED
//   7. the capture ring follows the terrain
//   8. flags and tickets survive save / CONTINUE
//   9. the ticket win has its own end-screen copy
//  10. the flag strip stays readable while scoped
// Plus: the built game starts all three operations with zero console errors.
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 24120
//   GAME_URL=http://localhost:24120 node scripts/capture-regression.mjs
// Exit code 0 means every assertion passed with zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:5174';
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
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`);
});

const log = (...a) => console.log(...a);
await page.goto(URL, { waitUntil: 'networkidle' });
// Software rasterisation can take several seconds to build the world on a slow
// host. Wait for the game to leave loading (bounded) rather than a fixed delay,
// otherwise the very first startLevel() is swallowed and reports state "menu".
await page
  .waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 60000 })
  .catch(() => {});

// ---- A. the open world starts, Conquest running ---------------------------
const boot = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  await new Promise((r) => setTimeout(r, 800));
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 400));
  return { state: g.state, enemies: g.enemies.length, hp: g.player.health, conquest: g.activities.conquest };
});
assert('starts the open world with Conquest', boot.state === 'playing' && boot.enemies > 0 && boot.hp > 0 && boot.conquest === 'active', boot);

// ---- B. HUD, banners and rings describe the Conquest mission --------------
await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
});
const hud = await page.evaluate(async () => {
  const g = window.game;
  g.capture.points[2].setState('player', 1);
  // The HUD syncs once per frame; on a software renderer one frame can take
  // most of a second, so poll for the flag to show as held.
  const t0 = performance.now();
  while (performance.now() - t0 < 8000 && !/HELD/i.test(document.getElementById('mission-tasks')?.textContent || '')) {
    await new Promise((r) => setTimeout(r, 250));
  }
  const txt = (id) => (document.getElementById(id)?.textContent || '').trim();
  return {
    sector: txt('mission-sector'),
    name: txt('mission-name'),
    desc: txt('mission-desc'),
    tasks: [...document.querySelectorAll('#mission-tasks .task')].map((e) => e.textContent.replace(/\s+/g, ' ').trim()),
    compassLabel: txt('obj-marker-label'),
    compassDist: txt('obj-marker-dist'),
    bannerSub: txt('banner-sub'),
    chips: [...document.querySelectorAll('#cap-flags .cap-flag')].map((e) => e.textContent.trim()),
    ticketText: txt('cap-ticket-count'),
  };
});
assert('tracker names the Conquest flags', /FLAGS/i.test(hud.name) && hud.tasks.some((t) => /A CHECKPOINT/.test(t)) && hud.tasks.some((t) => /B OUTPOST KILO/.test(t)) && hud.tasks.some((t) => /C VILLAGE DEPOT/.test(t)), hud);
assert('tracker shows A/B/C owners', /C VILLAGE DEPOT.*HELD/i.test(hud.tasks.join(' ')), hud.tasks);
assert('compass points at a flag', hud.compassLabel === 'CONQUEST' && /^\d+M$/.test(hud.compassDist), hud.compassLabel + ' ' + hud.compassDist);
assert('insertion banner is about flags', /CONTESTED|FLAGS/i.test(hud.bannerSub), hud.bannerSub);
await page.evaluate(() => window.game.capture.points[2].setState('enemy', -1));

const rings = await page.evaluate(() => {
  const g = window.game;
  return g.capture.points.map((p) => {
    const group = p.group;
    const mesh = group.children.find((c) => c.isMesh && c.geometry?.attributes?.position && c.geometry.attributes.position.count > 100);
    if (!mesh) return { id: p.def.id, ok: false };
    const pos = mesh.geometry.attributes.position;
    let maxDev = 0, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const worldY = group.position.y + y;
      const terrain = g.hf.height(group.position.x + x, group.position.z + z);
      maxDev = Math.max(maxDev, Math.abs(worldY - terrain));
      minY = Math.min(minY, worldY);
      maxY = Math.max(maxY, worldY);
    }
    return { id: p.def.id, maxDev: +maxDev.toFixed(3), spread: +(maxY - minY).toFixed(3), verts: pos.count };
  });
});
assert('capture rings follow the terrain', rings.every((r) => r.maxDev < 0.25) && rings.some((r) => r.spread > 0.3), rings);

// ---- C. AI defends and retakes flags ---------------------------------------
const ai = await page.evaluate(() => {
  const g = window.game;
  const pts = g.capture.points;
  return {
    guards: pts.map((p) => ({
      id: p.def.id,
      inside: g.enemies.filter((e) => !e.dead && Math.hypot(e.pos.x - p.def.x, e.pos.z - p.def.z) <= p.def.radius).length,
    })),
    alive: g.enemies.filter((e) => !e.dead).length,
    withObjective: g.enemies.filter((e) => !e.dead && e.objective).length,
  };
});
assert('every flag starts garrisoned', ai.guards.every((g) => g.inside >= 1), ai.guards);
assert('every hostile has a flag objective', ai.alive > 0 && ai.withObjective === ai.alive, ai);

const retake = await page.evaluate(async () => {
  const g = window.game;
  const c = g.capture.points[2];
  c.setState('player', 1);
  g.debug.teleport(c.def.x, c.def.z, 0, 0);
  // In a 4.8 km world the nearest garrison can be a kilometre away, so put
  // one retaker just outside the ring: the test is the march, not the commute.
  const column = g.enemies.find((e) => !e.dead && !e.stationary && !e.dormant) ?? g.enemies.find((e) => !e.dead && !e.stationary);
  if (column) {
    const d = c.def.radius + 16;
    column.pos.set(c.def.x + d, g.hf.height(c.def.x + d, c.def.z), c.def.z);
    // Put it back on the march, not in a firefight with the player standing here.
    column.state = 'patrol';
    column.dormant = false;
  }
  g.assignCaptureObjectives();
  // Urgency is assigned on the next AI pass. Poll for it instead of sleeping a
  // fixed 600 ms: one frame alone can take that long on a software renderer.
  const t0 = performance.now();
  let urgent = 0;
  while (performance.now() - t0 < 8000 && urgent === 0) {
    await new Promise((r) => setTimeout(r, 250));
    urgent = g.enemies.filter((e) => !e.dead && e.objective?.urgent).length;
  }
  // Track the closest approach over a long window: live AI may step back into
  // cover after closing in, so the final sample alone is not the march.
  let d0 = Infinity;
  let dmin = Infinity;
  const t1 = performance.now();
  while (performance.now() - t1 < 24000) {
    for (const e of g.enemies) {
      if (e.dead) continue;
      const d = Math.hypot(e.pos.x - c.def.x, e.pos.z - c.def.z);
      if (d > c.def.radius) dmin = Math.min(dmin, d);
    }
    if (!Number.isFinite(d0) && Number.isFinite(dmin)) d0 = dmin;
    await new Promise((r) => setTimeout(r, 250));
  }
  return { d0: Number.isFinite(d0) ? +d0.toFixed(2) : null, dmin: Number.isFinite(dmin) ? +dmin.toFixed(2) : null, urgent, value: +c.value.toFixed(2), owner: c.owner };
});
assert('a lost flag is assigned for retake', retake.urgent > 0, retake);
// The capture-bar maths is covered by the model section below; this checks
// the AI actually marches the column at a flag it lost.
assert(
  'a retake column marches on the flag',
  retake.d0 !== null && retake.dmin !== null && retake.dmin < retake.d0 - 1.5,
  { before: retake.d0, closest: retake.dmin, value: retake.value, owner: retake.owner }
);

// ---- D. drain, pacing and contested, straight against the model ------------
const model = await page.evaluate(() => {
  const g = window.game;
  const net = g.capture;
  const [A, B, C] = net.points;
  // C owned by the player, one hostile walking into its ring, player far away.
  A.setState('enemy', -1); B.setState('enemy', -1); C.setState('player', 1);
  net.tickets = 300;
  const enemyList = [{ pos: { x: C.def.x, z: C.def.z }, dead: false }];
  const player = { x: 68, z: -8, dead: false };
  const early = [];
  for (let i = 0; i < 100; i++) {
    net.update(0.1, player, enemyList);
    if (i === 9) early.push(net.tickets);
  }
  const drainDuringRetake = +(300 - net.tickets).toFixed(2);
  const valueAfter = +C.value.toFixed(2);
  const ownerAfter = C.owner;
  // A fully held map must take two to three minutes to bleed out.
  A.setState('player', 1); B.setState('player', 1); C.setState('player', 1);
  net.tickets = 300;
  net.update(1, player, []);
  const perSecond = +(300 - net.tickets).toFixed(2);
  const holdSeconds = +(300 / perSecond).toFixed(0);
  // Contested: both inside, the bar must freeze and the flag must say so.
  C.setState('enemy', -1);
  const contestPlayer = { x: C.def.x, z: C.def.z, dead: false };
  const before = C.value;
  for (let i = 0; i < 20; i++) net.update(0.1, contestPlayer, enemyList);
  return {
    drainDuringRetake,
    valueAfter,
    ownerAfter,
    perSecond,
    holdSeconds,
    contested: C.contested,
    contestDelta: +(C.value - before).toFixed(3),
  };
});
assert('a retaken flag stops bleeding', model.drainDuringRetake < 5 && model.ownerAfter === 'enemy', model);
assert('holding all three flags takes 2-3 minutes', model.perSecond > 1.9 && model.perSecond < 2.3 && model.holdSeconds >= 120 && model.holdSeconds <= 180, model);
assert('a contested flag freezes and reports', model.contested === true && Math.abs(model.contestDelta) < 0.01, model);

// ---- E. HUD contested warning on a live frame ------------------------------
await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
  const c = g.capture.points[2];
  c.setState('enemy', -1);
  g.debug.teleport(c.def.x, c.def.z, 0, 0);
  g.player.health = 100;
  const e = g.enemies.find((en) => !en.dead);
  if (e) {
    e.pos.set(c.def.x + 8, g.hf.height(c.def.x + 8, c.def.z), c.def.z);
    e.dormant = false;
    // Stand still so the contest lasts long enough to be observed at 2 fps.
    e.stationary = true;
    e.state = 'idle';
    e.hp = e.maxHp;
  }
  // Poll for the contest instead of trusting one software-rendered frame.
  const t0 = performance.now();
  while (performance.now() - t0 < 8000 && !c.contested) await new Promise((r) => setTimeout(r, 200));
  await new Promise((r) => setTimeout(r, 400));
});
const contestedHud = await page.evaluate(() => {
  const g = window.game;
  const c = g.capture.points[2];
  return {
    status: (document.getElementById('cap-status')?.textContent || '').trim(),
    statusVisible: !document.getElementById('cap-status')?.classList.contains('hidden'),
    contestedChip: !!document.querySelector('#cap-flags .cap-flag.contested'),
    contested: c.contested,
    value: +c.value.toFixed(2),
  };
});
assert('the strip warns CONTESTED', contestedHud.contested && /CONTEST/i.test(contestedHud.status) && contestedHud.statusVisible && contestedHud.contestedChip, contestedHud);

// ---- F. capture from a vehicle ---------------------------------------------
const drive = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
  const c = g.capture.points[2];
  c.setState('enemy', -1);
  g.debug.teleport(c.def.x, c.def.z, 0, 0);
  // Nothing may contest the point while we drive: streamed garrisons walk
  // back in, so keep clearing them for the duration of the capture.
  const clear = () => {
    for (const e of g.enemies) {
      if (!e.dead) {
        e.pos.set(-320, g.hf.height(-320, -320), -320);
        e.dead = true;
      }
    }
  };
  clear();
  const timer = setInterval(clear, 150);
  const v = g.vehicles[0];
  v.pos.set(c.def.x, g.hf.height(c.def.x, c.def.z), c.def.z);
  g.enterVehicle(v);
  await new Promise((r) => setTimeout(r, 1000));
  const v0 = c.value;
  await new Promise((r) => setTimeout(r, 5000));
  clearInterval(timer);
  return { v0: +v0.toFixed(3), v1: +c.value.toFixed(3), driving: !!g.driving };
});
assert('a vehicle captures a flag', drive.driving && drive.v1 > drive.v0 + 0.05, drive);
await page.evaluate(() => window.game.exitVehicle(false));

// ---- F2. a downed player neither pushes nor contests a flag ----------------
const downedCap = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
  const c = g.capture.points[2];
  c.setState('enemy', -0.5);
  g.debug.teleport(c.def.x, c.def.z, 0, 0);
  for (const e of g.enemies) if (!e.dead) e.pos.set(-320, g.hf.height(-320, -320), -320);
  for (const m of g.squad) m.pos.set(-300, g.hf.height(-300, -300), -300);
  g.player.damage(500);
  const downed = g.downed;
  await new Promise((r) => setTimeout(r, 300));
  const v0 = c.value;
  await new Promise((r) => setTimeout(r, 3000));
  return { downed, stillDowned: g.downed, v0: +v0.toFixed(3), v1: +c.value.toFixed(3) };
});
assert('a downed player does not push a flag', downedCap.downed && downedCap.stillDowned && downedCap.v1 <= downedCap.v0 + 0.001, downedCap);

// ---- G. flags and tickets survive save / CONTINUE -------------------------
const saved = await page.evaluate(() => {
  const g = window.game;
  const c = g.capture.points[2];
  c.setState('player', 1);
  g.capture.tickets = 250;
  const score = g.score;
  g.save();
  g.loadGame();
  const pts = g.capture.points.map((p) => ({ id: p.def.id, owner: p.owner, value: +p.value.toFixed(2) }));
  return { pts, tickets: +g.capture.tickets.toFixed(1), scoreBefore: score, scoreAfter: g.score };
});
const cState = saved.pts.find((p) => p.id === 'C');
assert('save/continue keeps the flags and tickets', cState.owner === 'player' && cState.value === 1 && saved.tickets === 250, saved);
assert('save/continue does not re-award flag score', saved.scoreBefore === saved.scoreAfter, saved);

// ---- H. the flag strip is readable through the optic ----------------------
const scoped = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
  g.mode = 'gun';
  g.arsenal.allowed = null;
  g.debug.equip('sniper');
  g.debug.aim(true);
  await new Promise((r) => setTimeout(r, 2500));
  const strip = document.getElementById('capture-strip');
  const cs = getComputedStyle(strip);
  const rect = strip.getBoundingClientRect();
  const out = {
    scoped: g.arsenal.current.scoped,
    display: cs.display,
    opacity: cs.opacity,
    visible: rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight,
    top: Math.round(rect.top),
    bottom: Math.round(rect.bottom),
    ticket: (document.getElementById('cap-ticket-count')?.textContent || '').trim(),
  };
  g.debug.aim(false);
  return out;
});
assert('the flag strip stays on screen while scoped', scoped.scoped && scoped.display !== 'none' && scoped.visible && scoped.ticket.length > 0, scoped);

// ---- I. a ticket win completes Conquest, not the whole run --------------
const victory = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  g.startActivity('conquest');
  await new Promise((r) => setTimeout(r, 500));
  for (const p of g.capture.points) p.setState('player', 1);
  g.capture.tickets = 0.03;
  for (const e of g.enemies) if (!e.dead) e.pos.set(-320, g.hf.height(-320, -320), -320);
  g.player.health = 100;
  const score0 = g.score;
  await new Promise((r) => setTimeout(r, 6000));
  return {
    state: g.state,
    conquest: g.activities.conquest,
    winReason: g.winReason,
    scoreUp: g.score - score0,
    endHidden: document.getElementById('end')?.classList.contains('hidden'),
    bannerKicker: (document.getElementById('banner-kicker')?.textContent || '').trim(),
  };
});
assert('ticket victory completes Conquest in place', victory.conquest === 'complete' && victory.state === 'playing' && victory.winReason === 'tickets' && victory.scoreUp >= 1000 && victory.endHidden, victory);

// ---- J. a queued end-of-run does not survive a restart --------------------
// The 3.2 s victory timer must die with the run it was queued in.
const restart = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  await new Promise((r) => setTimeout(r, 1200));
  const titleBefore = (document.getElementById('end-title')?.textContent || '').trim();
  g.activities.foothold = 'complete';
  g.activities.conquest = 'complete';
  g.activities.raid = 'complete';
  g.completeActivity('defense'); // queues victory() for +3.2 s
  const queued = (document.getElementById('banner-kicker')?.textContent || '').includes('ACTIVITY COMPLETE');
  await new Promise((r) => setTimeout(r, 600));
  g.debug.start(); // restart inside the window
  await new Promise((r) => setTimeout(r, 5000));
  const end = document.getElementById('end');
  return {
    queued,
    state: g.state,
    endHidden: !!end && end.classList.contains('hidden'),
    titleBefore,
    titleAfter: (document.getElementById('end-title')?.textContent || '').trim(),
    saved: !!localStorage.getItem('ironfall.save.v1'),
  };
});
assert(
  'a queued victory does not survive a restart',
  restart.queued && restart.state === 'playing' && restart.endHidden && restart.titleAfter === restart.titleBefore && restart.saved,
  restart
);

// ---- K. listener noise -----------------------------------------------------
assert('zero console errors', errors.length === 0, errors.slice(0, 5));
const passed = results.filter((r) => r.ok).length;
console.log(`RESULT ${passed}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(passed === results.length && errors.length === 0 ? 0 : 1);
