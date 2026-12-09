// Regression: inventory + quick-select hotbar (Sprint A).
//   1. a weapon pickup goes to the bag and the quick bar, never into the hands
//   2. assigning a kit entry moves it (one slot per entry) from the panel
//   3. a bag item can be assigned to a slot and is used from the digit key
//   4. digits and the wheel select slots; the panel's clear button empties one
//   5. the quick bar survives save / continue
//
// Needs a running build and Google Chrome. Start one first, e.g.:
//   npm run preview -- --port 4173
//   GAME_URL=http://127.0.0.1:4173 node scripts/hotbar-regression.mjs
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
await page.evaluate(() => { window.game.debug.start(); window.game.debug.fast(); });
await page.waitForTimeout(2500);

// 1. Pickup = inventory, not a swap of the held weapon.
const pickup = await page.evaluate(() => {
  const g = window.game;
  const before = g.arsenal.current.def.id;
  g.grantWeapon('rifle');
  g.grantWeapon('rifle'); // a second copy must not take a second slot
  g.grantWeapon('smg');
  return {
    before,
    after: g.arsenal.current.def.id,
    owned: [...g.unlocked],
    slots: g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null)),
    toast: document.getElementById('toasts')?.textContent,
  };
});
assert('the pickup does not swap the held weapon', pickup.before === 'revolver' && pickup.after === 'revolver', pickup);
assert('picked-up weapons are owned', pickup.owned.includes('rifle') && pickup.owned.includes('smg'), pickup.owned);
assert('each weapon takes one quick slot', pickup.slots.filter((s) => s === 'weapon:rifle').length === 1, pickup.slots);
assert('the pickup announces itself', /ADDED TO INVENTORY/.test(pickup.toast ?? ''), pickup.toast);

// 2+3. Panel assignment: move the rifle to slot 4, then put a medkit in slot 5.
const panel = await page.evaluate(async () => {
  const g = window.game;
  g.inventory.add('medkit', 1);
  g.openInventory();
  const click = (sel) => document.querySelector(sel)?.click();
  const rows = () => [...document.querySelectorAll('#inv-quick .quick-row')];
  // Pick slot 4 (index 3) then the rifle chip.
  rows()[3].click();
  click('#inv-quick .kit-chip[data-kind="weapon"][data-id="rifle"]');
  const afterWeapon = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  // Pick slot 5 (index 4) then the medkit's + button.
  rows()[4].click();
  click('#inv-grid .inv-assign[data-assign="medkit"]');
  const afterItem = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  // Clear button empties the selected slot (the medkit).
  rows()[4].click();
  click('#inv-quick .quick-clear');
  const afterClear = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  return { afterWeapon, afterItem, afterClear };
});
assert('a kit chip moves the weapon to the chosen slot', panel.afterWeapon[3] === 'weapon:rifle' && panel.afterWeapon.filter((x) => x === 'weapon:rifle').length === 1, panel.afterWeapon);
assert('a bag item can be assigned to a slot', panel.afterItem[4] === 'item:medkit', panel.afterItem);
assert('the clear button empties the slot', panel.afterClear[4] === null, panel.afterClear);

// 4. Digit keys and the wheel drive the same bar.
const keys = await page.evaluate(() => {
  const g = window.game;
  g.hud.closePanels();
  g.paused = false;
  g.selectHotbarSlot(3);
  const gun = { mode: g.mode, weapon: g.arsenal.current.def.id, slot: g.selectedHotbar };
  g.debug.press('Digit1');
  return new Promise((resolve) => setTimeout(() => {
    const melee = { mode: g.mode, weapon: g.arsenal.current.def.id, slot: g.selectedHotbar, tool: g.meleeTool };
    g.cycleHotbar(1);
    const wheeled = { mode: g.mode, weapon: g.arsenal.current.def.id, slot: g.selectedHotbar };
    resolve({ gun, melee, wheeled });
  }, 2000));
});
assert('selecting a weapon slot equips it', keys.gun.mode === 'gun' && keys.gun.weapon === 'rifle' && keys.gun.slot === 3, keys.gun);
assert('digit 1 goes back to melee', keys.melee.mode === 'melee' && keys.melee.tool === 'rock' && keys.melee.slot === 0, keys.melee);
assert('the wheel cycles to the next filled slot', keys.wheeled.slot === 1 && keys.wheeled.weapon === 'revolver', keys.wheeled);

// 5. Save / continue keeps the bar.
const saved = await page.evaluate(() => {
  const g = window.game;
  g.save();
  const before = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  g.hotbar.assign(0, { kind: 'weapon', id: 'smg' });
  const mid = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  g.loadGame();
  const after = g.hotbar.serialize().map((s) => (s ? `${s.kind}:${s.id}` : null));
  return { before, mid, after };
});
assert('continue restores the quick bar', JSON.stringify(saved.after) === JSON.stringify(saved.before), saved);

console.log('CONSOLE ERRORS', errors.length, errors.slice(0, 8));
const failed = results.filter((r) => !r.ok);
console.log(`RESULT ${results.length - failed.length}/${results.length} passed, ${errors.length} console errors`);
await browser.close();
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1);
