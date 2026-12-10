// Regression: gun feel and shooting mechanics.
//
//   1. the starter kit is the revolver + rock, and every weapon has a rig
//   2. iron sights line up with the camera axis (3D sights, incl. the starter
//      revolver) and every optic's aim point sits on the axis too
//   3. per-weapon recoil: pitch/yaw kick, spring recovery, ADS damping,
//      viewmodel kick, and a sustained-auto burst stays controllable
//   4. a real shot fires, spends a round and keeps the viewmodel alive
//   5. the headshot crunch plays, stays quiet next to gunfire, and only for
//      the player's own headshots
//   6. the viewmodel draw-call / triangle budget is not raised
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   flock /tmp/ironfall-browser.lock node scripts/gun-regression.mjs
// GAME_URL overrides the URL. Exit code 0 means every assertion passed with
// zero console errors.
import { chromium } from 'playwright';

const URL = process.env.GAME_URL || 'http://localhost:4173';
const errors = [];
const results = [];
const assert = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
};

// Budgets from the pre-rework measurement of the viewmodel.
// The merged rigs must stay at or under these mesh counts and the whole
// viewmodel scene at or under the old triangle total (+100 for the sight work).
const MESH_CAP = { sniper: 27, rifle: 27, smg: 21, shotgun: 20, dmr: 25, pistol: 14, revolver: 17 };
const TRI_CAP = { sniper: 6316, rifle: 7818, smg: 4612, shotgun: 3252, dmr: 5772, pistol: 3088, revolver: 2704 };
const SCENE_TRI_CAP = 34446 + 100;

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200));
});
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 });

// Start the open world, note the starter kit, then give the test every weapon.
const starter = await page.evaluate(async () => {
  const g = window.game;
  g.debug.startLevel('kilo');
  for (let i = 0; i < 400 && g.state === 'loading'; i++) await new Promise((r) => setTimeout(r, 50));
  const kit = {
    current: g.arsenal.current.def.id,
    owned: [...g.unlocked],
    hotbar0: g.hotbar.get(0)?.kind,
    hotbar0id: g.hotbar.get(0)?.id,
    rigs: Object.keys(g.viewmodel.rigs).sort(),
    sights: Object.values(g.viewmodel.rigs).every((r) => !!r.sight),
  };
  g.debug.clearEnemies();
  g.unlocked = new Set(Object.keys(g.arsenal.weapons));
  g.arsenal.allowed = g.unlocked;
  g.debug.ammoFill();
  g.debug.fast();
  return kit;
});
await page.waitForTimeout(800);

// 1. Starter kit: revolver owned, bare hands in the melee slot.
assert('starter weapon is the revolver', starter.current === 'revolver' && starter.owned.length === 1 && starter.owned[0] === 'revolver', starter);
assert('starter melee slot is bare hands', starter.hotbar0 === 'melee' && starter.hotbar0id === 'bare', starter);
assert('every weapon has a rig and a sight marker', starter.rigs.length === 7 && starter.sights, starter.rigs);

// 2. Sight alignment. At full ADS the aim point must sit on the camera axis:
// the shot leaves the camera centre, so any offset is the error at range.
const WEAPONS = ['revolver', 'pistol', 'shotgun', 'rifle', 'smg', 'dmr', 'sniper'];
const IRON = new Set(['revolver', 'pistol', 'shotgun']);
const align = [];
for (const id of WEAPONS) {
  await page.evaluate((id) => {
    const g = window.game;
    g.equipWeapon(id, -1);
    const w = g.arsenal.current;
    w.raised = 1;
    w.switching = 0;
    w.reloading = false;
    g.debug.aim(true);
  }, id);
  await page.waitForFunction(
    (id) => {
      const g = window.game;
      return g.arsenal.current.def.id === id && g.arsenal.current.adsT > 0.995;
    },
    id,
    { timeout: 60000 }
  );
  // Let the sway / breathing springs settle so the steady-state pose is read.
  await page.waitForTimeout(1200);
  const row = await page.evaluate((id) => {
    const g = window.game;
    const vm = g.viewmodel;
    const w = g.arsenal.current;
    const rig = vm.rigs[id];
    // The "lower" animation drops the gun away once a 2D optic overlay owns
    // the sight picture; hold it at 0 with a zero-length step so the pose math
    // itself is measured.
    vm.lower = 0;
    vm.update(0, w, g.player, g.camera, w.scoped);
    const eye = rig.sight.position.clone();
    const v = rig.sight.getWorldPosition(eye);
    const dist = Math.max(0.01, -v.z);
    const ang = Math.atan2(Math.hypot(v.x, v.y), dist);
    return {
      id,
      sight: w.def.sight,
      visible: rig.group.visible,
      lower: +vm.lower.toFixed(3),
      x: +v.x.toFixed(5),
      y: +v.y.toFixed(5),
      z: +v.z.toFixed(4),
      mrad: +(ang * 1000).toFixed(2),
      at50m: +(Math.tan(ang) * 50).toFixed(3),
      spreadMrad: +(w.spread * 1000).toFixed(2),
      hasMag: !!rig.mag,
      hasOptic: rig.group.children.some((c) => c.userData?.opticGroup),
    };
  }, id);
  align.push(row);
  const iron = IRON.has(id);
  assert(
    `${id}: sight on the camera axis (${row.sight})`,
    row.mrad < 5 && row.at50m < 0.25 && (!iron || (row.visible && row.lower === 0)),
    row
  );
}

// 3. Recoil. Fire the weapon's own fire() path with the shot callback muted so
// only the recoil math runs, then step the player spring deterministically.
const recoil = await page.evaluate(() => {
  const g = window.game;
  const out = {};
  const stepSpring = (p, frames) => {
    let peak = 0;
    for (let i = 0; i < frames; i++) {
      p.update(1 / 60, g.input, false);
      peak = Math.max(peak, Math.abs(p.recoilPitch), Math.abs(p.recoilYaw));
    }
    return peak;
  };
  for (const id of Object.keys(g.arsenal.weapons)) {
    const w = g.arsenal.weapons[id];
    const p = g.player;
    const savedFire = w.onFire;
    w.onFire = null;
    w.mag = w.def.magSize;
    w.cycling = false;
    w.nextFire = 0;
    // Hip.
    w.adsT = 0;
    p.recoilPitch = p.recoilYaw = p.recoilVelPitch = p.recoilVelYaw = 0;
    const t0 = p.time;
    w.fire(p);
    const impulseHip = p.recoilVelPitch;
    const yawHip = Math.abs(p.recoilVelYaw);
    const peakHip = stepSpring(p, 180);
    const restHip = Math.abs(p.recoilPitch);
    // ADS.
    w.adsT = 1;
    p.recoilPitch = p.recoilYaw = p.recoilVelPitch = p.recoilVelYaw = 0;
    w.nextFire = 0;
    w.fire(p);
    const impulseAds = p.recoilVelPitch;
    stepSpring(p, 180);
    // Sustained auto burst: one shot per cycle, spring running the whole time.
    w.adsT = 0;
    p.recoilPitch = p.recoilYaw = p.recoilVelPitch = p.recoilVelYaw = 0;
    const interval = 60 / w.def.rpm;
    let burstPeak = 0;
    for (let shot = 0; shot < 10; shot++) {
      w.nextFire = 0;
      w.mag = w.def.magSize;
      w.fire(p);
      burstPeak = Math.max(burstPeak, stepSpring(p, Math.max(1, Math.round(interval * 60))));
    }
    p.recoilPitch = p.recoilYaw = p.recoilVelPitch = p.recoilVelYaw = 0;
    w.onFire = savedFire;
    w.adsT = 0;
    p.time = t0;
    out[id] = {
      impulseHip: +impulseHip.toFixed(5),
      impulseAds: +impulseAds.toFixed(5),
      defPitch: w.def.recoilPitch,
      yawCap: +(yawHip / Math.max(1e-6, w.def.recoilYaw)).toFixed(3),
      peakHip: +peakHip.toFixed(5),
      restHip: +restHip.toFixed(6),
      burstPeak: +burstPeak.toFixed(5),
    };
  }
  return out;
});
for (const [id, r] of Object.entries(recoil)) {
  assert(`${id}: recoil kick matches its profile`, Math.abs(r.impulseHip - r.defPitch) < 1e-6, r);
  assert(`${id}: yaw kick is within the profile`, r.yawCap <= 1.001, r.yawCap);
  assert(`${id}: ADS damps the kick`, r.impulseAds > 0 && r.impulseAds < r.impulseHip * 0.75, { hip: r.impulseHip, ads: r.impulseAds });
  assert(`${id}: spring recovers`, r.peakHip > 0 && r.restHip < r.peakHip * 0.02, { peak: r.peakHip, rest: r.restHip });
  assert(`${id}: a 10-shot burst is controllable`, r.burstPeak < 0.12, { burstPeak: r.burstPeak });
}

// Viewmodel kick: visible, damped by ADS and settles back.
const vmKick = await page.evaluate(() => {
  const g = window.game;
  const vm = g.viewmodel;
  const w = g.arsenal.current;
  const run = (adsT) => {
    vm.recoil = vm.recoilVel = vm.recoilYaw = vm.recoilYawVel = 0;
    vm.kick(w.def.recoilKick, adsT, w.def.recoilRecovery);
    const vel = vm.recoilVel;
    let peak = 0;
    for (let i = 0; i < 180; i++) {
      vm.update(1 / 60, w, g.player, g.camera, false);
      peak = Math.max(peak, Math.abs(vm.recoil));
    }
    return { vel: +vel.toFixed(4), peak: +peak.toFixed(4), rest: +Math.abs(vm.recoil).toFixed(6) };
  };
  const hip = run(0);
  const ads = run(1);
  vm.recoil = vm.recoilVel = vm.recoilYaw = vm.recoilYawVel = 0;
  return { hip, ads };
});
assert('viewmodel kick is visible and settles', vmKick.hip.peak > 0.01 && vmKick.hip.rest < vmKick.hip.peak * 0.02, vmKick.hip);
assert('viewmodel kick is damped by ADS', vmKick.ads.vel < vmKick.hip.vel * 0.75, { hip: vmKick.hip.vel, ads: vmKick.ads.vel });

// 4. A real shot through the game loop: fires, spends a round, kicks the model.
const live = await page.evaluate(() => {
  const g = window.game;
  g.equipWeapon('revolver', -1);
  const w = g.arsenal.current;
  w.raised = 1;
  w.switching = 0;
  w.reloading = false;
  w.nextFire = 0;
  w.mag = w.def.magSize;
  g.debug.aim(false);
  return { shots: g.stats.shots, mag: w.mag };
});
await page.evaluate(() => window.game.debug.fire(true));
await page.waitForFunction((n) => window.game.stats.shots > n, live.shots, { timeout: 30000 });
await page.evaluate(() => window.game.debug.fire(false));
await page.waitForTimeout(300);
const liveAfter = await page.evaluate(() => ({
  shots: window.game.stats.shots,
  mag: window.game.arsenal.current.mag,
  flashT: window.game.viewmodel.active?.flashT ?? -1,
}));
assert('a real shot fires and spends a round', liveAfter.shots === live.shots + 1 && liveAfter.mag === live.mag - 1, { live, liveAfter });

// 5. Headshot crunch: quiet, synthesized, and only for player headshots.
const head = await page.evaluate(() => {
  const g = window.game;
  const a = g.audio;
  if (!a.ctx) a.init();
  const rec = [];
  const burst = a.burst.bind(a);
  const tone = a.tone.bind(a);
  a.burst = (o) => { rec.push(o.gain); return burst(o); };
  a.tone = (o) => { rec.push(o.gain); return tone(o); };
  a.headshotCrunch();
  const crunch = rec.length ? Math.max(...rec) : 0;
  const nodes = rec.length;
  // A shotgun headshot can land several pellets in one frame: one crunch only.
  a.headshotCrunch();
  const repeated = rec.length - nodes;
  rec.length = 0;
  a.shot('rifle', 0, 0);
  const shotgun = Math.max(...rec);
  // Integration: a player headshot calls it, a body hit and a squad headshot do not.
  let calls = 0;
  const orig = a.headshotCrunch;
  a.headshotCrunch = () => { calls++; };
  const e = g.debug.spawnTarget(g.player.pos.x + 4, g.player.pos.z + 4);
  const point = e.pos.clone();
  const dir = point.clone().sub(g.player.pos).normalize();
  g.damageEnemy(e, 1, true, point, dir, 4, 'TEST');
  const afterHead = calls;
  g.damageEnemy(e, 1, false, point, dir, 4, 'TEST');
  const afterBody = calls;
  g.damageEnemy(e, 1, true, point, dir, 4, 'TEST', 'squad');
  const afterSquad = calls;
  a.headshotCrunch = orig;
  a.burst = burst;
  a.tone = tone;
  e.dispose(g.scene);
  return { crunch: +crunch.toFixed(4), shot: +shotgun.toFixed(4), repeated, afterHead, afterBody, afterSquad };
});
assert('headshot crunch is synthesized and audible', head.crunch >= 0.02 && head.crunch <= 0.08, head);
assert('headshot crunch is much quieter than gunfire', head.shot / head.crunch >= 5, head);
assert('headshot crunch does not stack on multi-pellet hits', head.repeated === 0, head);
assert('headshot crunch plays once per player headshot only', head.afterHead === 1 && head.afterBody === 1 && head.afterSquad === 1, head);

// 6. Perf budget: merged rig meshes, triangles and the whole viewmodel scene.
const perf = await page.evaluate(() => {
  const vm = window.game.viewmodel;
  const rows = {};
  let sceneTris = 0;
  let sceneMeshes = 0;
  vm.scene.traverse((o) => {
    if (!o.isMesh) return;
    sceneMeshes++;
    const geo = o.geometry;
    sceneTris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  });
  for (const [id, rig] of Object.entries(vm.rigs)) {
    let meshes = 0;
    let tris = 0;
    rig.group.traverse((o) => {
      if (!o.isMesh) return;
      meshes++;
      const geo = o.geometry;
      tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    });
    rows[id] = { meshes, tris: Math.round(tris) };
  }
  return { rows, sceneTris: Math.round(sceneTris), sceneMeshes };
});
for (const [id, r] of Object.entries(perf.rows)) {
  assert(`${id}: mesh count within budget`, r.meshes <= MESH_CAP[id], { got: r.meshes, cap: MESH_CAP[id] });
  assert(`${id}: triangle count within budget`, r.tris <= TRI_CAP[id], { got: r.tris, cap: TRI_CAP[id] });
}
assert('viewmodel scene triangle budget', perf.sceneTris <= SCENE_TRI_CAP, { got: perf.sceneTris, cap: SCENE_TRI_CAP });

assert('zero console errors', errors.length === 0, errors.slice(0, 5));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.error('FAILED: ' + failed.map((f) => f.name).join(' | '));
  process.exitCode = 1;
} else {
  console.log('ASSERT OK');
}
await browser.close();
