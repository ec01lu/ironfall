/**
 * Monument site discovery.
 *
 * Spreads flat, dry, buildable patches across the world instead of the old
 * five hand-placed valley landmarks: a jittered grid is scored for flatness,
 * slope, biome and spread, then picked greedily with a minimum spacing so
 * monuments never crowd each other.
 */
import type { BiomeId, MonumentSite } from '../api';
import { mulberry32 } from '../../core/utils';

/** The slice of the world the site finder needs (Heightfield satisfies it). */
export interface SiteProbe {
  height(x: number, z: number): number;
  slopeAt(x: number, z: number): number;
  biomeId(x: number, z: number): BiomeId;
}

const BIOME_BONUS: Record<BiomeId, number> = {
  scrub: 16,
  forest: 12,
  sand: 10,
  rock: 6,
  coast: 4,
  tundra: 8,
  badlands: 8,
  marsh: 9,
  ash: 6,
  autumn: 14,
  water: -100,
};

export interface SiteOptions {
  half?: number;
  step?: number;
  maxSites?: number;
  minSpacing?: number;
  /** Points the world wants a site near (spawn, landmarks). */
  prefer?: { x: number; z: number }[];
}

interface Candidate {
  x: number;
  z: number;
  h: number;
  flatness: number;
  radius: number;
  biome: BiomeId;
  score: number;
}

function sampleFlatness(probe: SiteProbe, x: number, z: number, r: number) {
  let min = Infinity;
  let max = -Infinity;
  let wet = false;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const h = probe.height(x + Math.cos(a) * r, z + Math.sin(a) * r);
    if (h < 0.6) wet = true;
    if (h < min) min = h;
    if (h > max) max = h;
  }
  const c = probe.height(x, z);
  if (c < 0.6) wet = true;
  min = Math.min(min, c);
  max = Math.max(max, c);
  return { span: max - min, wet, h: c };
}

export function findMonumentSites(probe: SiteProbe, seed: number, opts: SiteOptions = {}): MonumentSite[] {
  const half = opts.half ?? 1600;
  const step = opts.step ?? 140;
  const maxSites = opts.maxSites ?? 26;
  const minSpacing = opts.minSpacing ?? 300;
  const prefer = opts.prefer ?? [];
  const rng = mulberry32(seed ^ 0x51ed270b);

  const cands: Candidate[] = [];
  for (let gx = -half; gx <= half; gx += step) {
    for (let gz = -half; gz <= half; gz += step) {
      const x = gx + (rng() - 0.5) * step * 0.55;
      const z = gz + (rng() - 0.5) * step * 0.55;
      if (Math.hypot(x, z) > half + step * 0.5) continue;
      const slope = probe.slopeAt(x, z);
      if (slope > 0.24) continue;
      const flat = sampleFlatness(probe, x, z, 13);
      if (flat.wet || flat.h < 1.8) continue;
      const flatness = Math.max(0, 1 - flat.span / 9);
      if (flatness < 0.3) continue;
      const biome = probe.biomeId(x, z);
      const radius = 13 + flatness * 11;
      let score = flatness * 60 + (1 - slope) * 26 + BIOME_BONUS[biome];
      for (const p of prefer) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < 220) score += (1 - d / 220) * 40;
      }
      cands.push({ x, z, h: flat.h, flatness, radius, biome, score });
    }
  }
  cands.sort((a, b) => b.score - a.score);

  const picked: Candidate[] = [];
  const biomeCount = new Map<BiomeId, number>();
  const taken = new Set<number>();
  while (picked.length < maxSites) {
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < cands.length; i++) {
      if (taken.has(i)) continue;
      const c = cands[i];
      let ok = true;
      for (const p of picked) {
        if (Math.hypot(c.x - p.x, c.z - p.z) < minSpacing) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const s = c.score - (biomeCount.get(c.biome) ?? 0) * 12;
      if (s > bestScore) {
        bestScore = s;
        best = i;
      }
    }
    if (best < 0) break;
    taken.add(best);
    const c = cands[best];
    picked.push(c);
    biomeCount.set(c.biome, (biomeCount.get(c.biome) ?? 0) + 1);
  }

  // Stable ordering: north to south, west to east, so ids survive small edits.
  picked.sort((a, b) => (a.z === b.z ? a.x - b.x : a.z - b.z));
  return picked.map((c, i) => ({
    id: `site-${String(i + 1).padStart(2, '0')}`,
    x: Math.round(c.x),
    z: Math.round(c.z),
    h: Math.round(c.h * 10) / 10,
    radius: Math.round(c.radius * 10) / 10,
    flatness: Math.round(c.flatness * 100) / 100,
    biome: c.biome,
  }));
}
