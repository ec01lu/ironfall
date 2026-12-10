/**
 * Resource scatter regions, derived from the world's biomes.
 *
 * The survival field follows these regions instead of the old fixed valley, so
 * forests get trees and hemp, the highlands get boulders and ore, the beaches
 * get driftwood, and nothing spawns on a monument.
 */
import type { BiomeId, ResourceKind, ScatterRegion } from '../api';

interface Rule {
  kind: ResourceKind;
  weight: number;
  clearance?: number;
}

/** What grows where. Water is deliberately empty. */
const RULES: Record<BiomeId, Rule[]> = {
  forest: [
    { kind: 'tree', weight: 3 },
    { kind: 'hemp', weight: 2 },
    { kind: 'berry', weight: 2 },
    { kind: 'boulder', weight: 1 },
  ],
  scrub: [
    { kind: 'berry', weight: 2 },
    { kind: 'hemp', weight: 1.2 },
    { kind: 'boulder', weight: 1 },
    { kind: 'metal', weight: 0.6, clearance: 60 },
    { kind: 'sulfur', weight: 0.3, clearance: 60 },
  ],
  sand: [
    { kind: 'boulder', weight: 1 },
    { kind: 'metal', weight: 0.5, clearance: 60 },
    { kind: 'sulfur', weight: 1, clearance: 60 },
    { kind: 'tree', weight: 0.25 },
  ],
  rock: [
    { kind: 'boulder', weight: 3 },
    { kind: 'metal', weight: 2, clearance: 55 },
    { kind: 'sulfur', weight: 2, clearance: 55 },
    { kind: 'tree', weight: 0.4 },
  ],
  coast: [
    { kind: 'boulder', weight: 0.8 },
    { kind: 'tree', weight: 0.5 },
    { kind: 'berry', weight: 0.5 },
    { kind: 'hemp', weight: 0.3 },
  ],
  // Sprint 4 biomes: each has a different gather identity.
  tundra: [
    { kind: 'boulder', weight: 2 },
    { kind: 'metal', weight: 1.2, clearance: 55 },
    { kind: 'sulfur', weight: 0.5, clearance: 55 },
    { kind: 'tree', weight: 1 },
    { kind: 'berry', weight: 0.5 },
    { kind: 'hemp', weight: 0.3 },
  ],
  badlands: [
    { kind: 'boulder', weight: 3 },
    { kind: 'sulfur', weight: 2, clearance: 50 },
    { kind: 'metal', weight: 1.5, clearance: 50 },
    { kind: 'tree', weight: 0.3 },
    { kind: 'hemp', weight: 0.2 },
  ],
  marsh: [
    { kind: 'hemp', weight: 3 },
    { kind: 'berry', weight: 2 },
    { kind: 'tree', weight: 1 },
    { kind: 'boulder', weight: 0.5 },
  ],
  ash: [
    { kind: 'sulfur', weight: 3, clearance: 50 },
    { kind: 'metal', weight: 2, clearance: 50 },
    { kind: 'boulder', weight: 2 },
    { kind: 'tree', weight: 0.3 },
  ],
  autumn: [
    { kind: 'tree', weight: 3 },
    { kind: 'berry', weight: 3 },
    { kind: 'hemp', weight: 2 },
    { kind: 'boulder', weight: 1 },
  ],
  water: [],
};

export const SCATTER_BIOMES: BiomeId[] = ['sand', 'scrub', 'forest', 'rock', 'coast', 'tundra', 'badlands', 'marsh', 'ash', 'autumn'];

export function buildScatterRegions(): ScatterRegion[] {
  const out: ScatterRegion[] = [];
  for (const biome of SCATTER_BIOMES) {
    for (const rule of RULES[biome]) {
      out.push({
        id: `${biome}-${rule.kind}`,
        kind: rule.kind,
        weight: rule.weight,
        biome,
        monumentClearance: rule.clearance ?? 44,
      });
    }
  }
  return out;
}

/** Weight of one resource kind in one biome, 0 when it does not grow there. */
export function scatterWeight(regions: ScatterRegion[], biome: BiomeId, kind: ResourceKind) {
  let w = 0;
  for (const r of regions) if (r.biome === biome && r.kind === kind) w += r.weight;
  return w;
}
