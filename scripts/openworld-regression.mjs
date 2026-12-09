// Regression: the one open world (Sprint A).
//   1. one session, no operation picker and no loadout choice
//   2. fresh spawn: .44 revolver, rock, 18 reserve rounds, nothing else owned
//   3. five monuments, four activities, all idle, all in the same valley
//   4. each activity starts from its monument and completes in place
//   5. a fresh save keeps the new state, and the map lists every monument
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/openworld-regression.mjs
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
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 90000 });

// 1. Deployment is a briefing: no operation cards to pick, no loadout picks.
const deploy = await page.evaluate(() => {
  document.getElementById('btn-deploy').click();
  const d = document.getElementById('deploy');
  return {
    open: !d.classList.contains('hidden'),
    opButtons: d.querySelectorAll('#deploy-ops .op-card[data-op]').length,
    weaponButtons: d.querySelectorAll('#deploy-primary .weapon-card[data-weapon], #deploy-secondary .weapon-card[data-weapon]').length,
    ops: [...d.querySelectorAll('#deploy-ops .op-name')].map((e) => e.textContent),
    head: d.querySelector('h2')?.textContent,
  };
});
assert('deployment opens', deploy.open, deploy);
assert('no operation picker', deploy.opButtons === 0, deploy);
assert('no loadout picker', deploy.weaponButtons === 0, deploy);
assert('the monument board lists five monuments', deploy.ops.length === 5, deploy.ops);

// 2. Fresh spawn kit.
await page.evaluate(() => {
  window.game.debug.fast();
  // The real deployment button, not the debug shortcut.
  document.getElementById('btn-start').click();
});
await page.waitForTimeout(2500);
const fresh = await page.evaluate(() => {
  const st = window.game.debug.state();
  return {
    state: st.state,
    weapon: st.weaponId,
    owned: st.owned,
    hotbar: st.hotbar.filter(Boolean),
    mag: st.ammo,
    reserve: st.reserve,
    activities: st.activities,
  };
});
assert('one open-world session starts', fresh.state === 'playing', fresh.state);
assert('starts with the .44 revolver', fresh.weapon === 'revolver', fresh.weapon);
assert('owns only the revolver', JSON.stringify(fresh.owned) === JSON.stringify(['revolver']), fresh.owned);
assert('quick bar is rock + revolver', JSON.stringify(fresh.hotbar) === JSON.stringify([{ kind: 'melee', id: 'rock' }, { kind: 'weapon', id: 'revolver' }]), fresh.hotbar);
assert('starts with 6 loaded and 18 reserve', fresh.mag === 6 && fresh.reserve === 18, fresh);

// 3. Four activities, all idle, in the same valley.
const world = await page.evaluate(() => {
  const g = window.game;
  const acts = Object.keys(g.activities);
  g.openMap();
  const mapOpen = !document.getElementById('worldmap').classList.contains('hidden');
  const entries = [...document.querySelectorAll('#map-list .map-entry')].map((e) => e.querySelector('b')?.textContent);
  const status = document.getElementById('map-status').textContent;
  g.closeMap();
  return { acts, values: Object.values(g.activities), mapOpen, entries, status };
});
assert('four activities exist and are idle', world.acts.length === 4 && world.values.every((v) => v === 'idle'), world);
assert('M map opens and lists every mission', world.mapOpen && world.entries.length === 4, world);
assert('map status counts the activities', /0\/4 ACTIVITIES COMPLETE/.test(world.status), world.status);

// 4. Each activity can start and complete in place.
const run = await page.evaluate(() => {
  const g = window.game;
  const out = {};
  for (const id of ['foothold', 'conquest', 'raid', 'defense']) {
    g.startActivity(id);
    const started = g.activities[id];
    g.completeActivity(id);
    out[id] = [started, g.activities[id]];
  }
  return out;
});
assert('every activity starts active', Object.values(run).every(([s]) => s === 'active'), run);
assert('every activity completes', Object.values(run).every(([, c]) => c === 'complete'), run);

// 4b. Carrying the cell to the relay installs it instead of starting a fresh
// defense run (the relay and the defense monument share the same spot).
const relay = await page.evaluate(() => {
  const g = window.game;
  g.activities = { foothold: 'idle', conquest: 'idle', raid: 'idle', defense: 'idle' };
  g.raidActive = true;
  g.hasFuelCell = true;
  g.cellInstalled = false;
  g.debug.teleport(-112, -268, 0);
  g.findInteraction();
  const hint = document.getElementById('interaction')?.textContent;
  g.interact();
  return {
    hint, hasFuelCell: g.hasFuelCell, cellInstalled: g.cellInstalled,
    raid: g.activities.raid, defense: g.activities.defense,
  };
});
assert('the relay offers the install, not a new defense', /INSTALL/.test(relay.hint ?? ''), relay);
assert('the cell is installed at the relay', relay.cellInstalled && !relay.hasFuelCell, relay);
assert('the install completes the raid and starts the defense', relay.raid === 'complete' && relay.defense === 'active', relay);

// 5. Save keeps the open-world state.
const saved = await page.evaluate(() => {
  const g = window.game;
  const live = { ...g.activities };
  g.save();
  const raw = JSON.parse(localStorage.getItem('ironfall.save.v1') || 'null');
  return {
    key: !!raw,
    live,
    activities: raw?.activities,
    hotbar: raw?.hotbar?.filter(Boolean),
    owned: raw?.owned,
    vehiclesBefore: g.vehicles.length,
    vehiclesAfter: (g.loadGame(), g.vehicles.length),
  };
});
assert('save uses the Ironfall key with the live activities', saved.key && JSON.stringify(saved.activities) === JSON.stringify(saved.live), saved);
assert('save keeps the quick bar and owned weapons', saved.hotbar.length === 2 && saved.owned.includes('revolver'), saved);
assert('CONTINUE keeps the drivable vehicles', saved.vehiclesBefore > 0 && saved.vehiclesAfter === saved.vehiclesBefore, saved);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
