#!/usr/bin/env node
// Regression: Ironfall's visual identity (the STYLE lane).
//
// Static checks (always):
//   - theme.css mirrors src/style/palette.ts token for token
//   - no old font family (Barlow) survives anywhere that ships
//   - every @font-face points at a self-hosted woff2 that exists, and every
//     shipped woff2 is declared (no dead font payload)
//   - style.css carries no raw hex colours: everything routes through theme.css
//
// Browser checks (when a build is available, i.e. GAME_URL or ./dist):
//   - the four new families actually load
//   - the theme tokens are applied to the document
//   - the game boots with zero console errors
//
// Usage:
//   node scripts/style-regression.mjs                 # static + serves ./dist
//   GAME_URL=http://127.0.0.1:4173 node scripts/style-regression.mjs
// Exit code 0 means every check passed.
import { existsSync, readFileSync, readdirSync, createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`);
};

/* ------------------------------ palette source ------------------------------ */

const bundle = await rolldown({ input: join(root, 'src/style/palette.ts') });
const { output } = await bundle.generate({ format: 'cjs' });
await bundle.close();
const outDir = join(process.env.TMPDIR || '/tmp', `ironfall-style-${process.pid}`);
const { mkdirSync, rmSync, writeFileSync } = await import('node:fs');
mkdirSync(outDir, { recursive: true });
const bundled = join(outDir, 'palette.cjs');
writeFileSync(bundled, output[0].code);
const require = createRequire(join(outDir, 'runner.cjs'));
const { PALETTE } = require(bundled);
rmSync(outDir, { recursive: true, force: true });

/* -------------------------------- static checks ----------------------------- */

const themeCss = readFileSync(join(root, 'src/style/theme.css'), 'utf8');
const styleCss = readFileSync(join(root, 'src/style.css'), 'utf8');
const fontsCss = readFileSync(join(root, 'public/fonts/fonts.css'), 'utf8');

// Palette key -> CSS custom property. Every brand colour must be mirrored so
// the DOM and the 3D world stay the same identity.
const MIRROR = {
  ink: '--ink',
  ink2: '--ink-2',
  ink3: '--ink-3',
  panel: '--panel',
  panelSolid: '--panel-solid',
  line: '--line',
  lineStrong: '--line-strong',
  text: '--text',
  dim: '--dim',
  dim2: '--dim-2',
  accent: '--accent',
  accent2: '--accent-2',
  signal: '--signal',
  warn: '--warn',
  warn2: '--warn-2',
  danger: '--danger',
  dangerDeep: '--danger-deep',
  green: '--green',
  blue: '--blue',
  health: '--health',
  health2: '--health-2',
  stamina: '--stamina',
  stamina2: '--stamina-2',
  hunger: '--hunger',
  hunger2: '--hunger-2',
  thirst: '--thirst',
  thirst2: '--thirst-2',
  blood: '--blood',
};
const cssVars = new Map();
for (const m of themeCss.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) cssVars.set(`--${m[1]}`, m[2].trim());
const sameColor = (a, b) => {
  const parse = (c) => {
    const hex = c.match(/^#([0-9a-f]{6})$/i);
    if (hex) { const n = parseInt(hex[1], 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]; }
    const rgba = c.match(/rgba?\(([^)]+)\)/);
    if (rgba) return rgba[1].split(',').map((v) => parseFloat(v)).concat(1).slice(0, 4);
    return null;
  };
  const pa = parse(a), pb = parse(b);
  return !!pa && !!pb && pa.every((v, i) => Math.abs(v - pb[i]) < 0.02);
};
const drift = [];
for (const [key, cssVar] of Object.entries(MIRROR)) {
  const want = PALETTE[key];
  const got = cssVars.get(cssVar);
  if (!got || !sameColor(got, want)) drift.push({ key, cssVar, want, got });
}
check('theme.css mirrors palette.ts', drift.length === 0, drift.length ? drift : undefined);

// rgb triples must match their palette colour, so alpha tints stay on-brand.
const triples = { '--ink-rgb': 'ink', '--text-rgb': 'text', '--accent-rgb': 'accent', '--signal-rgb': 'signal', '--danger-rgb': 'danger', '--warn-rgb': 'warn', '--green-rgb': 'green', '--blood-rgb': 'blood' };
const badTriples = [];
for (const [cssVar, key] of Object.entries(triples)) {
  const n = parseInt(PALETTE[key].slice(1), 16);
  const want = [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ');
  const got = (cssVars.get(cssVar) || '').replace(/\s+/g, ' ');
  if (got !== want) badTriples.push({ cssVar, want, got });
}
check('rgb triple tokens match the palette', badTriples.length === 0, badTriples.length ? badTriples : undefined);

// Old identity is gone everywhere that ships.
const shipped = [
  ...readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|css|mjs)$/.test(e.name))
    .map((e) => join(e.parentPath || e.path, e.name)),
  join(root, 'index.html'),
  join(root, 'public/fonts/fonts.css'),
];
const oldFontHits = shipped.filter((f) => /Barlow/i.test(readFileSync(f, 'utf8')));
check('no Barlow references remain', oldFontHits.length === 0, oldFontHits.length ? oldFontHits : undefined);

// Fonts: declared == shipped, and the modern stacks are in use.
const declared = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]).sort();
const shippedFonts = readdirSync(join(root, 'public/fonts')).filter((f) => f.endsWith('.woff2')).sort();
check('every shipped woff2 is declared and vice versa', JSON.stringify(declared) === JSON.stringify(shippedFonts), { declared, shippedFonts });
check('the new stacks are configured', /--font: 'Saira'/.test(themeCss) && /--cond: 'Saira Condensed'/.test(themeCss) && /--display: 'Saira Stencil One'/.test(themeCss) && /--mono: 'Chivo Mono'/.test(themeCss));
check('theme is imported first in style.css', styleCss.startsWith("@import './style/theme.css';"));
const rawHex = [...styleCss.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
check('style.css has no raw hex colours', rawHex.length === 0, rawHex.length ? [...new Set(rawHex)] : undefined);

/* ------------------------------- browser checks ----------------------------- */

let base = process.env.GAME_URL || null;
let server = null;
if (!base && existsSync(join(root, 'dist/index.html'))) {
  const dist = join(root, 'dist');
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
  server = createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    let file = join(dist, url === '/' ? 'index.html' : url);
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${server.address().port}`;
}

if (base) {
  const { chromium } = await import('playwright');
  const errors = [];
  const browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
    page.on('requestfailed', (r) => errors.push('requestfailed: ' + r.url()));
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.game && window.game.state !== 'loading', null, { timeout: 120000 });

    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      const families = ['Saira', 'Saira Condensed', 'Saira Stencil One', 'Chivo Mono'];
      await Promise.all(families.map((f) => document.fonts.load(`16px "${f}"`)));
      return Object.fromEntries(families.map((f) => [f, document.fonts.check(`16px "${f}"`)]));
    });
    check('all four families load', Object.values(fonts).every(Boolean), fonts);

    const applied = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      return {
        body: getComputedStyle(document.body).fontFamily,
        title: getComputedStyle(document.querySelector('.title')).fontFamily,
        accent: root.getPropertyValue('--accent').trim(),
        mono: getComputedStyle(document.querySelector('#ammo-mag')).fontFamily,
      };
    });
    check('body uses Saira', /Saira/.test(applied.body) && !/Barlow/.test(applied.body), applied.body);
    check('titles use the display face', /Saira Stencil One/.test(applied.title), applied.title);
    check('numerals use the mono face', /Chivo Mono/.test(applied.mono), applied.mono);
    check('theme token reaches the DOM', applied.accent.toLowerCase() === PALETTE.accent.toLowerCase(), { got: applied.accent, want: PALETTE.accent });
    check('boots with zero console errors', errors.length === 0, errors.length ? errors : undefined);
  } finally {
    await browser.close();
  }
} else {
  console.log('SKIP browser checks (no GAME_URL and no dist build)');
}

if (server) server.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed ? 1 : 0;
