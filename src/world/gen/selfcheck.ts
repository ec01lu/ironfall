/**
 * Headless self-check for the generated world.
 *
 * Pure TypeScript (no three.js, no DOM) so scripts/world-regression.mjs can
 * compile just this file and run it in Node. It covers determinism, the
 * coastline, biome variety, monument sites, scatter regions, chunk streaming
 * and a rough generation budget.
 */
import { Heightfield, LOCATIONS, WORLD_HALF } from '../heightfield';
import { CHUNK_SIZE, VIEW_CHUNKS, WATER_LEVEL } from './config';
import { ChunkTracker } from './chunks';
import { buildScatterRegions, SCATTER_BIOMES } from './scatter';
import { createGenWorld } from './world';

export interface Check {
  name: string;
  ok: boolean;
  detail?: unknown;
}

function time(fn: () => void) {
  const t0 = Date.now();
  fn();
  return Date.now() - t0;
}

export function worldSummary() {
  const hf = new Heightfield();
  const half = WORLD_HALF;
  let n = 0, land = 0, water = 0, min = Infinity, max = -Infinity;
  const biomes: Record<string, number> = {};
  for (let x = -half; x <= half; x += 60) {
    for (let z = -half; z <= half; z += 60) {
      const h = hf.height(x, z);
      n++;
      if (h < WATER_LEVEL) water++;
      else land++;
      min = Math.min(min, h);
      max = Math.max(max, h);
      if (n % 7 === 0) {
        const b = hf.biomeId(x, z);
        biomes[b] = (biomes[b] ?? 0) + 1;
      }
    }
  }
  const world = createGenWorld(hf);
  const sites = world.sites();
  return {
    samples: n,
    landFraction: +(land / n).toFixed(3),
    waterFraction: +(water / n).toFixed(3),
    minHeight: +min.toFixed(1),
    maxHeight: +max.toFixed(1),
    biomes,
    spawnHeight: +hf.height(LOCATIONS.spawn.x, LOCATIONS.spawn.z).toFixed(1),
    spawnSlope: +hf.slope(LOCATIONS.spawn.x, LOCATIONS.spawn.z).toFixed(3),
    sites: sites.length,
    roadLength: +hf.road.length.toFixed(0),
  };
}

export function runSelfCheck(): Check[] {
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail?: unknown) => checks.push({ name, ok: !!ok, detail });
  const hf = new Heightfield();
  const hf2 = new Heightfield();

  // 1. Determinism.
  let same = true;
  for (let i = 0; i < 64; i++) {
    const x = (i * 137.5) % 2000 - 1000;
    const z = (i * 311.7) % 2000 - 1000;
    if (hf.height(x, z) !== hf2.height(x, z)) same = false;
  }
  add('same seed generates the same world', same);

  // 2. Spawn is dry, gentle and inside the world.
  const sh = hf.height(LOCATIONS.spawn.x, LOCATIONS.spawn.z);
  const ss = hf.slope(LOCATIONS.spawn.x, LOCATIONS.spawn.z);
  add('spawn is dry land', sh > 1 && sh < 80, { h: +sh.toFixed(1) });
  add('spawn is walkable', ss < 0.35, { slope: +ss.toFixed(3) });

  // 3. Island shape: there is a coastline and open sea.
  let water = 0, land = 0, n = 0, min = Infinity, max = -Infinity, finite = true, steep = 0;
  const biomes = new Set<string>();
  for (let x = -WORLD_HALF; x <= WORLD_HALF; x += 80) {
    for (let z = -WORLD_HALF; z <= WORLD_HALF; z += 80) {
      const h = hf.height(x, z);
      n++;
      if (!Number.isFinite(h)) finite = false;
      if (h < WATER_LEVEL) water++;
      else land++;
      min = Math.min(min, h);
      max = Math.max(max, h);
      if (n % 5 === 0) biomes.add(hf.biomeId(x, z));
      if (n % 11 === 0 && hf.slope(x, z) > 0.45) steep++;
    }
  }
  add('heights are finite', finite);
  add('height range is sane', min > -40 && max < 220, { min: +min.toFixed(1), max: +max.toFixed(1) });
  add('world has a coastline', water > n * 0.15 && land > n * 0.25, { land: +(land / n).toFixed(2), water: +(water / n).toFixed(2) });
  add('the world has cliffs', steep >= 3, { steepSamples: steep });
  add('every biome appears', SCATTER_BIOMES.every((b) => biomes.has(b)) && biomes.has('water'), [...biomes].sort());

  // 4. Water queries: the outer rim is mostly open sea.
  let deep = 0;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    if (hf.height(Math.cos(a) * (WORLD_HALF - 60), Math.sin(a) * (WORLD_HALF - 60)) < WATER_LEVEL) deep++;
  }
  add('open sea surrounds the island', deep >= 8, { deep, of: 12 });

  // 5. Monument sites: spread out, flat enough, dry.
  const world = createGenWorld(hf);
  const sites = world.sites();
  add('several monument sites', sites.length >= 12, sites.length);
  let minSpacing = Infinity;
  let dry = true;
  let flat = true;
  for (let i = 0; i < sites.length; i++) {
    if (sites[i].h < 1.5) dry = false;
    if (sites[i].flatness < 0.3) flat = false;
    for (let j = i + 1; j < sites.length; j++) {
      minSpacing = Math.min(minSpacing, Math.hypot(sites[i].x - sites[j].x, sites[i].z - sites[j].z));
    }
  }
  add('sites are spread out', minSpacing >= 280, +minSpacing.toFixed(0));
  add('sites are dry', dry);
  add('sites are flat', flat);
  const claimed = world.claimSite('test-monument', 16);
  add('a site can be claimed', !!claimed && world.siteFor('test-monument')?.id === claimed?.id, claimed?.id);
  add('claimed site leaves the pool', !world.sites().some((s) => s.id === claimed?.id));

  // 6. Scatter regions.
  const regions = buildScatterRegions();
  const kinds = new Set(regions.map((r) => r.kind));
  add('scatter covers every biome', SCATTER_BIOMES.every((b) => regions.some((r) => r.biome === b)));
  add('scatter covers every resource kind', kinds.size === 6, [...kinds].sort());

  // 7. Chunk streaming.
  const tracker = new ChunkTracker(CHUNK_SIZE, VIEW_CHUNKS);
  tracker.update(0, 0);
  const count = tracker.size;
  const expected = (VIEW_CHUNKS * 2 + 1) ** 2;
  add('resident chunk ring', count === expected, { count, expected });
  const res = tracker.resident();
  const nearest = res[0];
  const farthest = res[res.length - 1];
  add('chunks are nearest first', Math.hypot(nearest.x, nearest.z) <= Math.hypot(farthest.x, farthest.z));
  add('near chunks are full detail', nearest.lod === 0, nearest.lod);
  add('far chunks are low detail', farthest.lod === 3, farthest.lod);
  const stay = tracker.update(10, 10);
  add('walking inside a chunk streams nothing', !stay.changed);
  const cross = tracker.update(CHUNK_SIZE + 10, 10);
  add('crossing a chunk streams one row in and out', cross.loaded.length === VIEW_CHUNKS * 2 + 1 && cross.unloaded.length === VIEW_CHUNKS * 2 + 1);

  // 8. Budget: analytic sampling is cheap enough to build chunks every frame.
  const sampleMs = time(() => {
    for (let i = 0; i < 20000; i++) hf.height((i % 400) * 5 - 1000, Math.floor(i / 400) * 5 - 250);
  });
  add('height sampling budget', sampleMs < 500, { ms: +sampleMs.toFixed(1), perSampleUs: +((sampleMs / 20000) * 1000).toFixed(2) });

  const siteMs = time(() => createGenWorld(new Heightfield()).sites());
  add('site discovery budget', siteMs < 1500, +siteMs.toFixed(0));

  return checks;
}
