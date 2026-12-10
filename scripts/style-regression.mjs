#!/usr/bin/env node
// Regression: Ironfall's visual identity (the STYLE lane).
//
// Static checks (always):
//   - every @font-face points at a self-hosted woff2 that exists, and every
//     shipped woff2 is declared (no dead font payload)
//
// Browser checks (when a build is available, i.e. GAME_URL or ./dist):
//   - the four new families actually load, and no Barlow face is registered
//   - every theme token resolves in the page to its src/style/palette.ts colour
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
// rgb triples feed alpha tints; each must resolve to its palette colour.
const TRIPLES = { '--ink-rgb': 'ink', '--text-rgb': 'text', '--accent-rgb': 'accent', '--signal-rgb': 'signal', '--danger-rgb': 'danger', '--warn-rgb': 'warn', '--green-rgb': 'green', '--blood-rgb': 'blood' };

// Fonts: declared == shipped.
const declared = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]).sort();
const shippedFonts = readdirSync(join(root, 'public/fonts')).filter((f) => f.endsWith('.woff2')).sort();
check('every shipped woff2 is declared and vice versa', JSON.stringify(declared) === JSON.stringify(shippedFonts), { declared, shippedFonts });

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

    // Resolve every mirrored token through the cascade and compare it with
    // the palette colour as the browser normalises it.
    const tokens = await page.evaluate(({ mirror, triples, palette }) => {
      const probe = document.createElement('div');
      document.body.appendChild(probe);
      const resolve = (value) => {
        probe.style.color = '';
        probe.style.color = value;
        return getComputedStyle(probe).color;
      };
      const drift = [];
      for (const [key, cssVar] of Object.entries(mirror)) {
        const got = resolve(`var(${cssVar})`);
        const want = resolve(palette[key]);
        if (got !== want) drift.push({ key, cssVar, want, got });
      }
      for (const [cssVar, key] of Object.entries(triples)) {
        const got = resolve(`rgb(var(${cssVar}))`);
        const want = resolve(palette[key]);
        if (got !== want) drift.push({ key, cssVar, want, got });
      }
      const stacks = {};
      for (const v of ['--font', '--cond', '--display', '--mono']) {
        probe.style.fontFamily = `var(${v})`;
        stacks[v] = getComputedStyle(probe).fontFamily;
      }
      probe.remove();
      const barlow = [...document.fonts].filter((f) => /Barlow/i.test(f.family)).map((f) => f.family);
      return { drift, stacks, barlow };
    }, { mirror: MIRROR, triples: TRIPLES, palette: PALETTE });
    check('computed theme tokens match palette.ts', tokens.drift.length === 0, tokens.drift.length ? tokens.drift : undefined);
    const s = tokens.stacks;
    check(
      'the new stacks resolve',
      /^"?Saira"?,/.test(s['--font']) && /^"?Saira Condensed"?/.test(s['--cond']) && /^"?Saira Stencil One"?/.test(s['--display']) && /^"?Chivo Mono"?/.test(s['--mono']),
      s
    );
    check('no Barlow font face is registered', tokens.barlow.length === 0, tokens.barlow.length ? tokens.barlow : undefined);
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
