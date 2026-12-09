#!/usr/bin/env node
// Regression: the generated open world (world specialist).
//
// Bundles the pure-TypeScript self-check (src/world/gen/selfcheck.ts) with the
// project's own rolldown and runs it in Node. Covers determinism, coastline,
// biome variety, monument sites, scatter regions, chunk streaming and budgets.
//
// Usage:
//   node scripts/world-regression.mjs            # run every check
//   node scripts/world-regression.mjs --summary  # also print world statistics
//
// Exit code 0 means every check passed.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(process.env.TMPDIR || '/tmp', `ironfall-world-regression-${process.pid}`);

try {
  const bundle = await rolldown({ input: join(root, 'src/world/gen/selfcheck.ts') });
  const { output } = await bundle.generate({ format: 'cjs' });
  await bundle.close();
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, 'selfcheck.cjs');
  writeFileSync(file, output[0].code);
  const require = createRequire(join(outDir, 'runner.cjs'));
  const mod = require(file);

  if (process.argv.includes('--summary')) {
    console.log(JSON.stringify(mod.worldSummary(), null, 2));
  }

  const checks = mod.runSelfCheck();
  let failed = 0;
  for (const c of checks) {
    if (!c.ok) failed++;
    console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail !== undefined ? ' :: ' + JSON.stringify(c.detail) : ''}`);
  }
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
