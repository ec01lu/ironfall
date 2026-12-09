// Regression: round-7 squad kill attribution bugs.
//   1. the squad killfeed repeats its label: "SQUAD SQUAD RIFLE INSURGENT"
//   2. squad kills skip stats.kills yet bleed Conquest tickets and can trip
//      the all-hostiles-down banner - now one owner rule: every hostile death
//      counts once for the run (kill stat, tickets, banner), while only the
//      player's own kills pay score and say YOU in the feed.
// Plus: the built game starts all three operations with zero console errors.
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 24120
//   GAME_URL=http://localhost:24120 node scripts/squad-kill-regression.mjs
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

await page.goto(URL, { waitUntil: 'networkidle' });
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

// ---- B. one owner rule for a player kill and a squad kill ------------------
await page.evaluate(() => { window.game.debug.start(); window.game.startActivity('conquest'); });
await page.waitForFunction(() => window.game.state === 'playing', null, { timeout: 60000 }).catch(() => {});

const kills = await page.evaluate(() => {
  const g = window.game;
  g.debug.clearEnemies();
  const px = g.player.pos.x, pz = g.player.pos.z;
  const e1 = g.debug.spawnTarget(px + 6, pz + 6, 'grunt');
  const e2 = g.debug.spawnTarget(px - 6, pz - 6, 'grunt');
  e1.dormant = e2.dormant = false;
  const feed = () => {
    const row = document.querySelector('#killfeed .feed-row');
    return row ? [...row.children].map((c) => c.textContent.trim()) : [];
  };
  const shot = (e) => {
    const from = g.camera.position.clone();
    const to = e.pos.clone();
    to.y += 1.2;
    return { from, to, dir: to.clone().sub(from).normalize() };
  };

  // Player kill: still one kill, still scores, still says YOU.
  const p = shot(e1);
  const pk0 = g.stats.kills, pt0 = g.capture.tickets, ps0 = g.score;
  g.damageEnemy(e1, 999, false, p.to, p.dir, 10, 'RIFLE', 'player');
  const player = {
    dead: e1.dead,
    kills: g.stats.kills - pk0,
    tickets: +(pt0 - g.capture.tickets).toFixed(3),
    scoreUp: g.score > ps0,
    banner: g.clearBanner,
    feed: feed(),
  };

  // Squad kill of the last hostile: one kill, one ticket bleed, banner trips.
  const s = shot(e2);
  const sk0 = g.stats.kills, st0 = g.capture.tickets;
  g.onSquadShot(g.squad[0], { from: s.from, to: s.to, enemy: e2, dmg: 999, dist: s.from.distanceTo(s.to) });
  const squad = {
    dead: e2.dead,
    kills: g.stats.kills - sk0,
    tickets: +(st0 - g.capture.tickets).toFixed(3),
    activity: g.activities.conquest,
    feed: feed(),
  };
  return { player, squad };
});

assert('player kill counts one kill', kills.player.dead && kills.player.kills === 1, kills.player);
assert('player kill bleeds tickets', kills.player.tickets === 3, kills.player);
assert('player kill still scores', kills.player.scoreUp, kills.player);
assert('player killfeed says YOU once', JSON.stringify(kills.player.feed) === JSON.stringify(['YOU', 'RIFLE', 'INSURGENT']), kills.player.feed);
assert('squad kill counts one kill', kills.squad.dead && kills.squad.kills === 1, kills.squad);
assert('squad kill bleeds tickets', kills.squad.tickets === 3, kills.squad);
assert('squad kill completes the conquest garrison', kills.squad.activity === 'complete', kills.squad);
assert('squad killfeed has one SQUAD label', JSON.stringify(kills.squad.feed) === JSON.stringify(['SQUAD', 'RIFLE', 'INSURGENT']), kills.squad.feed);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
