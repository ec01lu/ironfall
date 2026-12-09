import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message + ' @ ' + (e.stack || '').split('\n')[1]));
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);
await page.evaluate(() => window.game.newGame());
for (let i = 0; i < 10; i++) {
  await page.evaluate((i) => {
    const g = window.game;
    const a = i * 0.7;
    g.player.pos.set(Math.cos(a) * (200 + i * 40), 0, Math.sin(a) * (200 + i * 40));
    g.player.pos.y = g.hf.height(g.player.pos.x, g.player.pos.z) + 2;
    g.player.vel.set(0, 0, 0);
    g.terrain.update(g.player.pos, g.time);
    g.grass.update(g.player.pos);
    g.resources.update(g.player.pos);
  }, i);
  await page.waitForTimeout(900);
}
const stats = await page.evaluate(() => {
  const g = window.game;
  return { chunks: g.terrain.group.children.length, res: g.resources.chunks.size, calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, geos: g.renderer.info.memory.geometries, playerY: g.player.pos.y };
});
console.log('STRESS', JSON.stringify(stats));
console.log('ERRORS', errors.slice(0, 4));
await browser.close();
