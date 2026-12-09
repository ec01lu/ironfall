import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(3000);
for (const seed of [12345, 777001, 20261204, 424242, 9001]) {
  await page.evaluate((seed) => {
    const g = window.game;
    g.initWorld(seed);
    g.beginPlaying();
    g.sky.setTime(0.42);
    g.player.yaw = 0.5; g.player.pitch = -0.02;
  }, seed);
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `/tmp/opencode/seed_${seed}.png` });
  console.log('seed', seed);
}
await browser.close();
