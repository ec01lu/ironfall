import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(3500);

const go = async (fn, wait = 1800, name = 'shot') => {
  await page.evaluate(fn);
  await page.waitForTimeout(wait);
  await page.screenshot({ path: `/tmp/opencode/g_${name}.png` });
  console.log('shot', name);
};

await page.screenshot({ path: '/tmp/opencode/g_menu.png' });

await go(() => {
  const g = window.game;
  g.newGame();
  g.sky.setTime(0.42);
  g.player.yaw = 0.4;
  g.player.pitch = -0.04;
}, 3500, 'world');

await go(() => {
  const g = window.game;
  const o = g.monument.origin;
  g.player.pos.set(o.x + 9, g.hf.height(o.x + 9, o.z + 38) + 1, o.z + 38);
  g.player.vel.set(0, 0, 0);
  g.player.yaw = 0.28;
  g.player.pitch = 0.03;
  g.sky.setTime(0.4);
}, 2500, 'outpost');

await go(() => {
  const g = window.game;
  const o = g.monument.origin;
  g.player.pos.set(o.x + 2, o.y + 0.6, o.z + 5);
  g.player.yaw = 0.2;
  g.player.pitch = 0;
  g.player.inventory.add('rifle', 1);
  g.player.inventory.add('ammo556', 90);
  const i = g.player.inventory.slots.findIndex((s) => s && s.id === 'rifle');
  g.player.inventory.selectSlot(i);
  g.mags.set('rifle', 24);
}, 2200, 'combat');

await go(() => {
  const g = window.game;
  const hf = g.hf, b = g.building;
  for (const [x, z] of [[0, -6], [4, -6], [0, -10], [4, -10]]) {
    const y = hf.height(x, z) + 0.62;
    b.place('foundation', { valid: true, x, y, z, rot: 0 });
  }
  const yTop = b.structures.find((s) => s.type === 'foundation' && s.x === 0 && s.z === -6).y;
  b.place('wall', { valid: true, x: 0, y: yTop, z: -12, rot: 0 });
  b.place('wall', { valid: true, x: 4, y: yTop, z: -12, rot: 0 });
  b.place('wall', { valid: true, x: -2, y: yTop, z: -10, rot: 1 });
  b.place('wall', { valid: true, x: -2, y: yTop, z: -6, rot: 1 });
  b.place('wall', { valid: true, x: 6, y: yTop, z: -10, rot: 1 });
  b.place('wall', { valid: true, x: 6, y: yTop, z: -6, rot: 1 });
  b.place('wall', { valid: true, x: 0, y: yTop, z: -4, rot: 0 });
  b.place('doorway', { valid: true, x: 4, y: yTop, z: -4, rot: 0 });
  b.place('door', { valid: true, x: 4, y: yTop, z: -4, rot: 0 });
  b.place('campfire', { valid: true, x: 1, y: hf.height(1, -8), z: -8, rot: 0 });
  g.player.pos.set(2, hf.height(2, 5), 5);
  g.player.vel.set(0, 0, 0);
  g.player.yaw = 0;
  g.player.pitch = -0.02;
  g.sky.setTime(0.72);
  g.terrain.update(g.player.pos, g.time);
  g.resources.update(g.player.pos);
}, 3000, 'base');

await go(() => {
  const g = window.game;
  g.sky.setTime(0.9);
  g.player.inventory.add('flashlight', 1);
  g.player.flashlight = true;
}, 2200, 'night');

await browser.close();
