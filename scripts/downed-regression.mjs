// Regression: round-8 downed + revive. Covers, in order:
//   1. a lethal hit with a squad alive downs you instead of killing you
//   2. hits while downed shorten the bleed-out clock, they do not kill
//   3. the nearest squadmate runs over and revives you (45 hp)
//   4. revive and death leave no stale bars or text behind
//   5. returning to the main menu hides the down overlay
//   6. only one down per life: the next lethal hit is a real death
//   7. respawning resets the down
//   8. holding E with a bandage patches you up when nobody can reach you
//      (and the hint shows the bandage count)
//   9. bleeding out with no help ends in the normal death screen
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/downed-regression.mjs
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
page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
await page.goto(URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 });

const start = async (op) => {
  await page.evaluate(async (id) => {
    const g = window.game;
    g.debug.startLevel(id);
    for (let i = 0; i < 400 && (g.state === 'loading' || g.state === 'menu'); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }, op);
  await page.waitForTimeout(1200);
};

// Night raid spawns with the two-bot squad.
await start('blackout');

// 1. Lethal hit -> downed, not dead.
const down = await page.evaluate(() => {
  const g = window.game;
  g.player.damage(500);
  return {
    downed: g.downed,
    used: g.downedUsed,
    hp: g.player.health,
    state: g.state,
    overlay: !document.getElementById('downed').classList.contains('hidden'),
    status: document.getElementById('downed-status').textContent,
    t: g.downedT,
  };
});
assert('a lethal hit with a squad alive downs you', down.downed && down.state === 'playing' && down.hp > 0, down);
assert('the down overlay explains the state', down.overlay && /MOVING TO YOU|REVIVING/.test(down.status), down);

// 2. Another hit cuts the clock, it does not kill.
const extra = await page.evaluate(() => {
  const g = window.game;
  const before = g.downedT;
  g.player.damage(40);
  return { before, after: g.downedT, downed: g.downed, state: g.state };
});
assert('hits while downed shorten the bleed-out', extra.after <= extra.before - 4.9 && extra.downed, extra);

// 3. The squad revives you.
const revived = await page.evaluate(async () => {
  const g = window.game;
  let waited = 0;
  while (g.downed && waited < 120000) {
    await new Promise((r) => setTimeout(r, 250));
    waited += 250;
  }
  return { downed: g.downed, hp: g.player.health, overlay: !document.getElementById('downed').classList.contains('hidden'), waited };
});
assert('a squadmate revives you to 45 hp', !revived.downed && revived.hp === 45, revived);
assert('the down overlay clears after the revive', !revived.overlay, revived);

// 4. No stale bars or text after the down ends.
const stale = await page.evaluate(() => {
  const w = (id) => document.getElementById(id).style.width;
  return {
    bleed: w('downed-bleed'),
    revive: w('downed-revive'),
    status: document.getElementById('downed-status').textContent,
    hidden: document.getElementById('downed').classList.contains('hidden'),
  };
});
assert('revive resets the down bars and status', stale.hidden && stale.bleed === '0%' && stale.revive === '0%' && stale.status === '', stale);

// 5. The menu hides the down overlay too.
await start('blackout');
const menu = await page.evaluate(async () => {
  const g = window.game;
  g.player.damage(500);
  await new Promise((r) => setTimeout(r, 200));
  const downed = g.downed;
  const shown = !document.getElementById('downed').classList.contains('hidden');
  g.toMenu(false);
  await new Promise((r) => setTimeout(r, 200));
  return { downed, shown, hiddenInMenu: document.getElementById('downed').classList.contains('hidden') };
});
assert('returning to the menu hides the down overlay', menu.downed && menu.shown && menu.hiddenInMenu, menu);

// 6. One down per life: after the revive, the next lethal hit really kills.
await start('blackout');
const second = await page.evaluate(async () => {
  const g = window.game;
  g.player.damage(500);
  await new Promise((r) => setTimeout(r, 200));
  const firstDown = g.downed;
  g.debug.reviveNow();
  g.player.damage(500);
  for (let i = 0; i < 100 && g.state !== 'dead'; i++) await new Promise((r) => setTimeout(r, 50));
  return { firstDown, downed: g.downed, state: g.state, dead: g.player.dead };
});
assert('one down per life: the next lethal hit kills', second.firstDown && second.state === 'dead' && second.dead && !second.downed, second);

// 7. Respawn resets the down.
const respawn = await page.evaluate(() => {
  const g = window.game;
  g.respawnPlayer();
  return { downed: g.downed, used: g.downedUsed, hp: g.player.health, state: g.state };
});
assert('respawn resets the down', !respawn.downed && !respawn.used && respawn.state === 'playing', respawn);

// 8. Self patch-up: no squad in reach, bandage in the bag, hold E.
await start('blackout');
const selfPatch = await page.evaluate(async () => {
  const g = window.game;
  g.inventory.add('bandage', 2);
  const bandages = g.inventory.count('bandage');
  g.player.damage(500);
  await new Promise((r) => setTimeout(r, 200));
  const hint = document.getElementById('downed-hint').textContent;
  for (const m of g.squad) m.dispose(g.scene);
  g.squad = [];
  g.input.keys.add('KeyE');
  let waited = 0;
  while (g.downed && waited < 90000) {
    await new Promise((r) => setTimeout(r, 250));
    waited += 250;
  }
  g.input.keys.delete('KeyE');
  return { downed: g.downed, hp: g.player.health, bandages, left: g.inventory.count('bandage'), waited, hint };
});
assert('the down hint shows the bandage count', selfPatch.hint.includes(`(${selfPatch.bandages})`), selfPatch);
assert('holding E with a bandage patches you up', !selfPatch.downed && selfPatch.hp === 45, selfPatch);
assert('the self patch-up spends one bandage', selfPatch.left === selfPatch.bandages - 1, selfPatch);

// 9. No help: bleed out into the normal death screen.
await start('blackout');
const bleedOut = await page.evaluate(async () => {
  const g = window.game;
  g.player.damage(500);
  await new Promise((r) => setTimeout(r, 200));
  const downed = g.downed;
  // Nobody can reach you any more.
  for (const m of g.squad) m.dispose(g.scene);
  g.squad = [];
  g.downedT = 0.4;
  let waited = 0;
  while (g.state !== 'dead' && waited < 30000) {
    await new Promise((r) => setTimeout(r, 100));
    waited += 100;
  }
  return {
    downed,
    state: g.state,
    overlay: !document.getElementById('downed').classList.contains('hidden'),
    waited,
  };
});
assert('bleeding out with no help ends in the death screen', bleedOut.downed && bleedOut.state === 'dead', bleedOut);
assert('the down overlay clears on the real death', !bleedOut.overlay, bleedOut);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
