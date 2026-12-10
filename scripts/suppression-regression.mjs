// Regression: suppression must not leak outside live on-foot play (round-4
// bug 1) and player fire must not suppress hostiles behind cover (bug 2).
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 24120
//   GAME_URL=http://localhost:24120 node scripts/suppression-regression.mjs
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
// Small viewport: software GL is fill-rate bound and the checks are about
// simulation state, not pixels.
const page = await browser.newPage({ viewport: { width: 480, height: 270 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
});
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));

await page.goto(URL, { waitUntil: 'networkidle' });
// The first level build can outlast a fixed sleep on a software renderer, and
// startNew() ignores a call made while the game is still loading.
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 }).catch(() => {});

// ---- A. the open world starts ---------------------------------------------
await page.evaluate(() => window.game.debug.start());
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 }).catch(() => {});
const boot = await page.evaluate(() => ({
  state: window.game.state,
  enemies: window.game.enemies.length,
  hp: window.game.player.health,
}));
assert('starts the open world', boot.state === 'playing' && boot.enemies > 0 && boot.hp > 0, boot);

// ---- helpers ---------------------------------------------------------------
const overlay = () => page.evaluate(() => ({
  value: window.game.player.suppression,
  opacity: +(document.getElementById('suppression')?.style.opacity || '0'),
  state: window.game.state,
  paused: window.game.paused,
  driving: !!window.game.driving,
}));
const frame = (ms = 200) => page.waitForTimeout(ms);
/** Poll the overlay until `pred` holds (or time out) and return the last read. */
const waitOver = async (pred, timeout = 20000) => {
  const t0 = Date.now();
  let o = await overlay();
  while (!pred(o) && Date.now() - t0 < timeout) {
    await page.waitForTimeout(120);
    o = await overlay();
  }
  return o;
};

// ---- B. bug 1: suppression resets/suspends outside live play ---------------
await page.evaluate(() => { window.game.debug.start(); window.game.debug.fast(); });
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 }).catch(() => {});
await page.evaluate(() => window.game.debug.clearEnemies());
await frame(400);

// 1. live on foot: suppression visible and decaying
await page.evaluate(() => window.game.player.suppress(0.9));
const live1 = await waitOver((o) => o.opacity > 0.3 && o.value > 0.5, 5000);
// Poll for the decay: one software-rendered frame can take seconds.
const live2 = await waitOver((o) => o.value < live1.value, 20000);
assert('live play shows suppression', live1.opacity > 0.3 && live1.value > 0.5, { live1, live2 });
assert('live play decays suppression', live2.value < live1.value, { from: live1.value, to: live2.value });

// 2. pause: value cleared, overlay hidden (no dark card)
await page.evaluate(() => { window.game.player.suppress(0.9); window.game.pause(); });
await frame(250);
const paused = await overlay();
await frame(400);
const pausedLater = await overlay();
assert('pause hides the vignette', paused.opacity === 0, paused);
assert('pause clears suppression', paused.value === 0 && pausedLater.value === 0, { paused, pausedLater });
await page.evaluate(() => window.game.resume());
await frame(200);

// 3. death: cleared, overlay hidden (no squad, so the blow really kills:
// with a squad alive a lethal hit goes down first and revives you instead)
await page.evaluate(() => {
  for (const m of window.game.squad) m.dispose(window.game.scene);
  window.game.squad = [];
  window.game.player.suppress(0.9);
  window.game.player.damage(999);
});
const dead = await waitOver((o) => o.state === 'dead' && o.value === 0 && o.opacity === 0);
assert('death clears suppression and vignette', dead.state === 'dead' && dead.value === 0 && dead.opacity === 0, dead);

// 4. respawn: starts calm even if the next frame is reached in a new state
await page.evaluate(() => { window.game.player.suppress(0.9); window.game.respawnPlayer(); });
const respawned = await waitOver((o) => o.state === 'playing' && o.value === 0 && o.opacity === 0);
assert('respawn starts with zero suppression', respawned.state === 'playing' && respawned.value === 0 && respawned.opacity === 0, respawned);

// 5. vehicle: value and overlay cleared while driving, and nothing waits on exit
await page.evaluate(() => {
  const g = window.game;
  const v = g.vehicles[0];
  g.debug.teleport(v.pos.x, v.pos.z + 3, 0, 0);
});
await frame(300);
await page.evaluate(() => window.game.interact());
await waitOver((o) => o.driving);
await page.evaluate(() => window.game.player.suppress(0.8));
const driving = await waitOver((o) => o.driving && o.value === 0 && o.opacity === 0);
await page.evaluate(() => {
  window.game.debug.press('KeyE'); // climb out (KeyE is the exit control)
  window.game.input.keys.delete('KeyE');
});
const exited = await waitOver((o) => !o.driving);
assert('vehicle clears suppression and vignette', driving.driving && driving.value === 0 && driving.opacity === 0, driving);
assert('no suppression waiting after exiting', !exited.driving && exited.value === 0 && exited.opacity === 0, exited);

// 6. main menu: cleared
await page.evaluate(() => { window.game.player.suppress(0.9); window.game.toMenu(false); });
const menu = await waitOver((o) => o.state === 'menu' && o.value === 0 && o.opacity === 0);
assert('main menu clears suppression and vignette', menu.state === 'menu' && menu.value === 0 && menu.opacity === 0, menu);

// 7. next run: fresh insertion is calm
await page.evaluate(() => window.game.startNew());
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 }).catch(() => {});
const fresh = await waitOver((o) => o.state === 'playing' && o.value === 0 && o.opacity === 0, 5000);
assert('new run starts calm', fresh.state === 'playing' && fresh.value === 0 && fresh.opacity === 0, fresh);

// ---- C. bug 2: cover stops suppression ------------------------------------
// Find a genuinely flat, unobstructed 40 m line so terrain cannot confound
// the wall test: the same shot must suppress in the open and not through cover.
const cover = await page.evaluate(async () => {
  const g = window.game;
  g.debug.start();
  await new Promise((r) => setTimeout(r, 800));
  // Start is rock-in-hand; the revolver is the ranged tool for this test.
  g.equipWeapon('revolver');
  g.debug.clearEnemies();
  const vec = () => g.camera.position.clone();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  let spot = null;
  for (let x = -300; x <= 300 && !spot; x += 20) {
    for (let z = -300; z <= 300 && !spot; z += 20) {
      if (Math.hypot(x, z) > 340) continue;
      const eye = g.hf.height(x, z) + 1.62;
      for (let i = 0; i < 12 && !spot; i++) {
        const yaw = (i * Math.PI) / 6;
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const tx = x + fx * 40, tz = z + fz * 40;
        if (Math.hypot(tx, tz) > 380) continue;
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const ax = tx + rx * 1.5, az = tz + rz * 1.5;
        const ay = g.hf.height(tx, tz) + 0.15 + 1.1;
        const dx = ax - x, dy = ay - eye, dz = az - z;
        const len = Math.hypot(dx, dy, dz);
        const dir = vec().set(dx / len, dy / len, dz / len);
        if (g.hf.raycast(x, eye, z, dir.x, dir.y, dir.z, 60) < 60) continue;
        if (g.collision.raycast(vec().set(x, eye, z), dir, 60)) continue;
        if (g.hf.slope(x, z) > 0.08 || g.hf.slope(tx, tz) > 0.08) continue;
        spot = { x, z, yaw, tx, tz, ax, ay, az };
      }
    }
  }
  if (!spot) return { err: 'no clear test line found' };

  g.debug.teleport(spot.x, spot.z, spot.yaw, 0);
  await sleep(400);
  const e = g.debug.spawnTarget(spot.tx, spot.tz, 'grunt');
  e.dormant = true;
  e.suppressT = 0;
  const hp0 = e.hp;
  g.debug.aimAt(spot.ax, spot.ay, spot.az);
  g.debug.aim(true); // tight cone so a single round stays in the 2.2 m corridor
  await sleep(900);

  const fireOnce = async () => {
    const before = g.stats.shots;
    // A software-rendered frame can take seconds: keep trying long enough
    // for the game loop to process the trigger.
    for (let i = 0; i < 40; i++) {
      g.debug.fire(true);
      g.debug.fire(false);
      await sleep(400);
      if (g.stats.shots > before) return true;
    }
    return false;
  };

  const openFired = await fireOnce();
  await sleep(300);
  const openLine = { fired: openFired, suppressT: e.suppressT, hp: e.hp, hp0 };

  // Solid wall 5 m ahead (its near face ~2.6 m out), enemy 40 m back.
  const eye = g.player.pos.y + g.player.curEye;
  const fx = -Math.sin(g.player.yaw), fz = -Math.cos(g.player.yaw);
  const wall = g.collision.addBox(g.player.pos.x + fx * 5, g.player.pos.z + fz * 5, 2, 2, eye - 3, eye + 3, 'metal', 'regression-wall');
  const wallHit = g.collision.raycast(vec().set(g.player.pos.x, eye, g.player.pos.z), g.camera.getWorldDirection(vec()), 90);
  e.suppressT = 0;
  g.debug.aimAt(spot.ax, spot.ay, spot.az);
  await sleep(400);
  const wallFired = await fireOnce();
  await sleep(300);
  const behindWall = { fired: wallFired, suppressT: e.suppressT, hp: e.hp, hp0, wallDist: wallHit ? wallHit.dist : null };
  wall.enabled = false;
  g.debug.aim(false);
  return { spot, openLine, behindWall };
});
assert('open-line shot still suppresses', cover.openLine?.fired && cover.openLine.suppressT > 0, cover.openLine);
assert('wall-hit shot does not suppress the hostile behind it', cover.behindWall?.fired && cover.behindWall.suppressT === 0, cover.behindWall);
assert('setup: the wall really stops the round', cover.behindWall?.wallDist > 1 && cover.behindWall.wallDist < 10, cover.behindWall);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
