import { chromium } from 'playwright';

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });

await page.goto('http://localhost:5174', { waitUntil: 'networkidle' });
await page.waitForTimeout(9000);

// Wait for boot to finish (the loading screen is hidden and the menu shows).
await page.waitForFunction(
  () => document.getElementById('loading')?.classList.contains('hidden'),
  { timeout: 25000 }
).catch(() => {});

// Hide the menu, show the HUD.
await page.evaluate(() => {
  document.getElementById('menu')?.classList.add('hidden');
  document.getElementById('hud')?.classList.remove('hidden');
});

// Red dot.
await page.evaluate(() => window.optic.set('reddot', 1));
await page.waitForTimeout(400);
await page.screenshot({ path: '/tmp/opencode/optic-reddot.png' });
const rd = await page.evaluate(() => {
  const el = document.getElementById('optic');
  return { exists: !!el, hidden: el?.classList.contains('hidden') ?? true };
});

// ACOG.
await page.evaluate(() => window.optic.set('acog', 1, { zoom: 4, zero: 200, range: 312 }));
await page.waitForTimeout(400);
await page.screenshot({ path: '/tmp/opencode/optic-acog.png' });
const acog = await page.evaluate(() => {
  const el = document.getElementById('optic');
  const mag = document.getElementById('optic-acog-mag')?.textContent;
  const zero = document.getElementById('optic-acog-zero')?.textContent;
  const range = document.getElementById('optic-acog-range')?.textContent;
  return { exists: !!el, hidden: el?.classList.contains('hidden') ?? true, mag, zero, range };
});

// Fade-out check.
await page.evaluate(() => window.optic.set('acog', 0));
await page.waitForTimeout(250);
const off = await page.evaluate(() => {
  const el = document.getElementById('optic');
  return { hidden: el?.classList.contains('hidden') ?? false, opacity: el?.style.opacity ?? '' };
});

console.log(JSON.stringify({ reddot: rd, acog, off, errors: errs.length, errList: errs.slice(0, 5) }));

const pass = rd.exists && !rd.hidden && acog.exists && !acog.hidden && off.hidden && errs.length === 0;
if (!pass) { console.error('ASSERT FAILED'); process.exitCode = 1; }
else console.log('ASSERT OK');

await browser.close();
