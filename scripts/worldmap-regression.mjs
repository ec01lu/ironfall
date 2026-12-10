// Regression: monument map + HUD threat picture (Sprint B).
//   1. M opens the map and freezes the world under it; M closes it
//   2. the map lists every mission with its state, and the status line
//      tracks completed activities and live hostiles
//   3. the map draws every monument, flag and hostile, and flags appear only
//      while Conquest runs
//   4. Escape from the map closes it and pauses the game; the map never
//      opens while paused or dead
//   5. the HUD radar and compass notches show hostiles inside 60 m, clamp
//      off-screen bearings to the edge, and ignore far or dormant enemies
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/worldmap-regression.mjs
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
// Before anything draws, the radar signature is unset: the first (possibly
// empty) contact list must still paint the rings.
const radarInit = await page.evaluate(() => window.game.hud.radarSig);
assert('the radar starts with an undrawn canvas', radarInit === null, { radarInit });

await page.evaluate(() => { window.game.debug.start(); window.game.debug.fast(); });
await page.waitForTimeout(2500);

// 1. M opens and freezes, M closes.
const open = await page.evaluate(() => {
  const g = window.game;
  const before = { x: g.player.pos.x, z: g.player.pos.z, e: g.enemies[0] ? [g.enemies[0].pos.x, g.enemies[0].pos.z] : null };
  g.debug.press('KeyM');
  return before;
});
await page.waitForTimeout(1600);
const frozen = await page.evaluate((before) => {
  const g = window.game;
  const open = !document.getElementById('worldmap').classList.contains('hidden');
  const now = { x: g.player.pos.x, z: g.player.pos.z, e: g.enemies[0] ? [g.enemies[0].pos.x, g.enemies[0].pos.z] : null };
  const still = now.x === before.x && now.z === before.z && JSON.stringify(now.e) === JSON.stringify(before.e);
  g.debug.press('KeyM');
  return { open, still, mapOpen: g.mapOpen };
}, open);
assert('M opens the monument map', frozen.open && frozen.mapOpen, frozen);
assert('the world is frozen under the map', frozen.still, frozen);
// Poll: one software-rendered frame can take seconds.
await page.waitForFunction(() => !window.game.mapOpen, null, { timeout: 30000 }).catch(() => {});
const closed = await page.evaluate(() => ({
  open: !document.getElementById('worldmap').classList.contains('hidden'),
  mapOpen: window.game.mapOpen,
}));
assert('M closes the map again', !closed.open && !closed.mapOpen, closed);

// 2+3. Mission states, hostiles and flags on the map.
const map = await page.evaluate(() => {
  const g = window.game;
  g.openMap();
  const read = () => [...document.querySelectorAll('#map-list .map-entry')].map((e) => ({
    name: e.querySelector('b')?.textContent,
    state: e.querySelector('em')?.textContent,
  }));
  const idle = read();
  const status0 = document.getElementById('map-status').textContent;
  const boxes0 = g.worldMap.boxes.length;
  const flags0 = g.worldMap.data?.flags.length;
  g.closeMap();
  g.startActivity('conquest');
  g.openMap();
  const active = read();
  const flags1 = g.worldMap.data?.flags.length;
  g.closeMap();
  g.completeActivity('conquest');
  g.openMap();
  const done = read();
  const status1 = document.getElementById('map-status').textContent;
  const hostiles = g.enemies.filter((e) => !e.dead).length;
  g.closeMap();
  return { idle, active, done, status0, status1, boxes0, flags0, flags1, hostiles };
});
assert('every mission starts AVAILABLE', map.idle.length === 4 && map.idle.every((m) => m.state === 'AVAILABLE'), map.idle);
assert('a running activity reads IN PROGRESS', map.active.find((m) => m.name === 'CONQUEST')?.state === 'IN PROGRESS', map.active);
assert('a finished activity reads COMPLETE', map.done.find((m) => m.name === 'CONQUEST')?.state === 'COMPLETE', map.done);
assert('the status line counts completions and hostiles', /1\/4 ACTIVITIES COMPLETE/.test(map.status1) && map.status1.includes(`${map.hostiles} HOSTILES`), { status: map.status1, hostiles: map.hostiles });
assert('the map draws all five monuments', map.boxes0 === 5, map.boxes0);
assert('flags appear only while Conquest runs', map.flags0 === 0 && map.flags1 === 3, { idle: map.flags0, active: map.flags1 });

// 4. Escape closes and pauses; no map while paused or dead.
const guards = await page.evaluate(() => {
  const g = window.game;
  g.openMap();
  g.debug.press('Escape');
  return null;
});
// Escape is handled on the next frame; poll for it.
await page.waitForFunction(() => !window.game.mapOpen, null, { timeout: 30000 }).catch(() => {});
const esc = await page.evaluate(() => {
  const g = window.game;
  const out = { state: g.state, paused: g.paused, mapOpen: g.mapOpen, hidden: document.getElementById('worldmap').classList.contains('hidden') };
  g.openMap();
  out.whilePaused = g.mapOpen;
  g.paused = false; g.state = 'playing';
  g.debug.press('KeyM');
  return out;
});
void guards;
await page.waitForTimeout(1600);
const dead = await page.evaluate(() => {
  const g = window.game;
  g.closeMap();
  g.state = 'dead';
  g.openMap();
  const out = { dead: g.mapOpen };
  g.state = 'playing';
  return out;
});
assert('Escape closes the map and pauses', esc.state === 'paused' && esc.paused && !esc.mapOpen && esc.hidden, esc);
assert('the map refuses to open while paused', esc.whilePaused === false, esc);
assert('the map refuses to open while dead', dead.dead === false, dead);

// 5. Threat picture: only live, awake hostiles inside 60 m.
await page.evaluate(() => {
  const g = window.game;
  g.debug.teleport(0, 0, 0);
  g.debug.clearEnemies();
  g.debug.spawnTarget(0, -10, 'grunt');   // dead ahead
  g.debug.spawnTarget(10, 0, 'marksman'); // hard right
  g.debug.spawnTarget(-6, 8, 'heavy');    // behind-left
  g.debug.spawnTarget(0, -80, 'grunt');   // outside the 60 m ring
});
// Poll for a frame: software rendering can take seconds per frame.
await page.waitForFunction(() => document.querySelectorAll('#compass-contacts .comp-contact').length >= 3, null, { timeout: 30000 }).catch(() => {});
const radar = await page.evaluate(() => {
  const notches = [...document.querySelectorAll('#compass-contacts .comp-contact')].map((e) => ({
    left: e.style.left, edge: e.classList.contains('edge'), elite: e.classList.contains('elite'),
  }));
  const canvas = document.getElementById('radar-canvas');
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let red = 0;
  for (let i = 0; i < img.length; i += 4) {
    if (img[i] > 150 && img[i + 1] < 110 && img[i + 2] < 110 && img[i + 3] > 60) red++;
  }
  return { notches, count: document.getElementById('radar-count').textContent, red };
});
assert('only hostiles inside 60 m are shown', radar.notches.length === 3, radar.notches);
assert('a hostile dead ahead sits at the compass centre', radar.notches[0]?.left === 'calc(50% + 0px)', radar.notches[0]);
assert('off-screen bearings clamp to the compass edge', radar.notches.filter((n) => n.edge).length === 2 && radar.notches.some((n) => n.left === 'calc(50% + 228px)') && radar.notches.some((n) => n.left === 'calc(50% - 228px)'), radar.notches);
assert('the radar reports the hostile count', radar.count === '3 HOSTILES', radar.count);
assert('the radar canvas really draws red dots', radar.red > 10, radar.red);

const dormant = await page.evaluate(() => {
  const g = window.game;
  g.debug.clearEnemies();
  g.debug.spawnTarget(0, -12, 'grunt');
  const far = g.enemies.find((e) => !e.dead);
  far.dormant = true;
  far.pos.set(500, far.pos.y, 500);
  far.group.position.copy(far.pos);
  return { dormant: far.dormant };
});
await page.waitForTimeout(1800);
const afterDormant = await page.evaluate(() => ({
  notches: document.querySelectorAll('#compass-contacts .comp-contact').length,
  count: document.getElementById('radar-count').textContent,
}));
assert('a dormant garrison is not a contact', dormant.dormant && afterDormant.notches === 0 && afterDormant.count === 'CLEAR', { dormant, afterDormant });

// A hostile that reached combat shows even before its dormant flag clears.
await page.evaluate(() => {
  const g = window.game;
  g.debug.clearEnemies();
  const e = g.debug.spawnTarget(0, -7, 'grunt');
  e.dormant = true;
  e.alertTo(g.player.pos.clone(), true);
});
// Poll for the HUD to catch up with the next frame.
await page.waitForFunction(() => document.querySelectorAll('#compass-contacts .comp-contact').length === 1, null, { timeout: 30000 }).catch(() => {});
const combatDormant = await page.evaluate(() => {
  const g = window.game;
  const e = g.enemies.find((x) => !x.dead);
  return {
    dormant: e.dormant, state: e.state,
    notches: document.querySelectorAll('#compass-contacts .comp-contact').length,
    count: document.getElementById('radar-count').textContent,
  };
});
assert('a combat hostile shows even while flagged dormant', combatDormant.notches === 1 && combatDormant.count === '1 HOSTILE', combatDormant);

// An empty threat picture still paints the radar rings on a fresh canvas.
const emptyRadar = await page.evaluate(() => {
  const g = window.game;
  g.debug.clearEnemies();
  const canvas = document.getElementById('radar-canvas');
  canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
  g.hud.radarSig = null; // the fresh-canvas value the fix initialises
  g.hud.setContacts([], 60);
  const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let painted = 0;
  let red = 0;
  for (let i = 0; i < img.length; i += 4) {
    if (img[i + 3] > 0) painted++;
    if (img[i] > 150 && img[i + 1] < 110 && img[i + 2] < 110 && img[i + 3] > 60) red++;
  }
  return { painted, red };
});
assert('the radar draws its rings with no contacts', emptyRadar.painted > 100 && emptyRadar.red === 0, emptyRadar);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
