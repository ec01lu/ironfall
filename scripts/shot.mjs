import { chromium } from 'playwright';

const url = process.env.URL || 'http://localhost:5174';
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader', '--disable-gpu-sandbox'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text().slice(0, 500));
});
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.log('PAGEERROR', e.message, e.stack?.split('\n').slice(0, 3).join(' | '));
});
await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(Number(process.env.BOOTWAIT || 9000));

const mode = process.env.MODE || 'menu';
const shots = [];
if (mode === 'game') {
  await page.evaluate(() => { window.game.debug.start(); window.game.debug.fast(); });
  await page.waitForTimeout(3500);
  if (process.env.CODE) await page.evaluate(process.env.CODE);
  await page.waitForTimeout(Number(process.env.WAIT || 8000));
  await page.screenshot({ path: process.env.OUT || '/tmp/opencode/game.png' });
  shots.push(process.env.OUT || '/tmp/opencode/game.png');
} else if (mode === 'custom') {
  await page.evaluate(() => { window.game.debug.start(); window.game.debug.fast(); });
  await page.waitForTimeout(2500);
  if (process.env.CODE) await page.evaluate(process.env.CODE);
  await page.waitForTimeout(Number(process.env.WAIT || 8000));
  await page.screenshot({ path: process.env.OUT || '/tmp/opencode/custom.png' });
} else {
  await page.screenshot({ path: '/tmp/opencode/menu.png' });
  shots.push('/tmp/opencode/menu.png');
}

const info = await page.evaluate(() => (window.game ? window.game.debug.state() : null));
console.log('INFO', JSON.stringify(info));
console.log('ERRORS', errors.length, errors.slice(0, 3));
await browser.close();
