import { BiomeId, ChunkInfo, mainRoad, ResourceKind, ScatterRegion, WorldApi } from '../world/api';
import { mulberry32 } from '../core/utils';

/**
 * Deterministic resource placement for the streamed open world.
 *
 * The WorldApi says which resource kinds belong to which biome (scatter
 * regions). This planner turns one streaming chunk into a stable list of node
 * seeds: same chunk + same world seed always gives the same nodes, so a chunk
 * that streams out and back in looks identical and save state can key on the
 * node key.
 */

export interface ScatterSeed {
  /** Stable identity across chunk reloads and sessions. */
  key: string;
  kind: ResourceKind;
  x: number;
  z: number;
  scale: number;
  rot: number;
}

/** A road-side container: the Rust barrel-and-crate loop. */
export interface RoadLootSeed {
  key: string;
  type: 'barrel' | 'crate';
  x: number;
  z: number;
  scale: number;
  rot: number;
}

export interface ScatterOptions {
  /** Attempted nodes per 1000 m² of chunk area. */
  density?: number;
  /** Hard cap per chunk, so a huge stub chunk cannot flood the pools. */
  maxPerChunk?: number;
  /** Skip ground steeper than this (0 flat .. 1 cliff). */
  maxSlope?: number;
}

/**
 * If the world hands us no region for a biome, keep it harvestable anyway:
 * a biome with nothing to gather reads as dead space.
 */
const FALLBACK_BIOME: Partial<Record<BiomeId, ResourceKind[]>> = {
  forest: ['tree', 'tree', 'hemp', 'berry'],
  scrub: ['hemp', 'berry', 'tree'],
  rock: ['boulder', 'metal', 'sulfur'],
  sand: ['boulder', 'hemp'],
  coast: ['hemp', 'berry', 'boulder'],
  // The late biomes: every one stays harvestable even without a region.
  tundra: ['boulder', 'metal', 'hemp'],
  badlands: ['boulder', 'sulfur', 'metal'],
  marsh: ['hemp', 'berry', 'tree'],
  ash: ['sulfur', 'metal', 'boulder'],
  autumn: ['tree', 'berry', 'hemp'],
  water: [],
};

const DEFAULTS: Required<ScatterOptions> = {
  density: 1.2,
  maxPerChunk: 320,
  maxSlope: 0.55,
};

/** Small integer hash for a chunk coordinate and salt. */
function chunkSeed(seed: number, cx: number, cz: number, salt: number) {
  let h = (seed ^ 0x9e3779b9) | 0;
  h = Math.imul(h ^ (cx + 0x7ed55d16), 0x85ebca6b);
  h = Math.imul(h ^ (cz + 0x165667b1), 0xc2b2ae35);
  h = Math.imul(h ^ salt, 0x27d4eb2f);
  h ^= h >>> 15;
  return h >>> 0;
}

export class ScatterPlanner {
  private opts: Required<ScatterOptions>;

  constructor(private world: WorldApi, opts: ScatterOptions = {}) {
    this.opts = { ...DEFAULTS, ...opts };
  }

  /** How many nodes this chunk is allowed to place. */
  budgetFor(chunk: ChunkInfo) {
    const area = chunk.size * chunk.size;
    // Far LOD chunks are only a backdrop: scatter less there.
    const lodScale = chunk.lod <= 0 ? 1 : chunk.lod === 1 ? 0.6 : 0.25;
    return Math.min(this.opts.maxPerChunk, Math.round((area * this.opts.density * lodScale) / 1000));
  }

  nodesForChunk(chunk: ChunkInfo): ScatterSeed[] {
    const regions = this.world.scatterRegions();
    if (regions.length === 0) return [];
    const byBiome = new Map<string, ScatterRegion[]>();
    let totalWeight = 0;
    for (const r of regions) {
      if (r.weight <= 0) continue;
      let list = byBiome.get(r.biome);
      if (!list) byBiome.set(r.biome, (list = []));
      list.push(r);
      totalWeight += r.weight;
    }
    if (totalWeight === 0) return [];

    const rng = mulberry32(chunkSeed(this.world.config.seed, chunk.cx, chunk.cz, 0x51ed));
    const budget = this.budgetFor(chunk);
    const half = chunk.size / 2;
    const x0 = chunk.x - half;
    const z0 = chunk.z - half;
    const sites = this.world.sites();
    const out: ScatterSeed[] = [];
    const counts: Partial<Record<ResourceKind, number>> = {};

    // Attempt more than the budget: water, cliffs and monument clearances
    // reject a share of candidates.
    const attempts = budget * 3;
    for (let i = 0; i < attempts && out.length < budget; i++) {
      const x = x0 + rng() * chunk.size;
      const z = z0 + rng() * chunk.size;
      if (this.world.isWater(x, z)) continue;
      if (this.world.slopeAt(x, z) > this.opts.maxSlope) continue;
      const biome = this.world.biomeAt(x, z).id;
      let candidates = byBiome.get(biome);
      if (!candidates || candidates.length === 0) {
        const fallback = FALLBACK_BIOME[biome];
        if (!fallback) continue;
        candidates = fallback.map((kind, i) => ({ id: `${biome}-fallback-${kind}-${i}`, kind, weight: 1, biome, monumentClearance: 25 }));
        byBiome.set(biome, candidates);
      }
      // Weighted pick inside the biome's regions.
      let total = 0;
      for (const r of candidates) total += r.weight;
      let pick = rng() * total;
      let region = candidates[candidates.length - 1];
      for (const r of candidates) {
        pick -= r.weight;
        if (pick <= 0) { region = r; break; }
      }
      // Monument clearance: no harvestables inside a monument's ring.
      let clear = true;
      if (region.monumentClearance > 0) {
        for (const s of sites) {
          const dx = x - s.x, dz = z - s.z;
          const rad = s.radius + region.monumentClearance;
          if (dx * dx + dz * dz < rad * rad) { clear = false; break; }
        }
      }
      if (!clear) continue;
      const n = counts[region.kind] ?? 0;
      counts[region.kind] = n + 1;
      out.push({
        key: `${chunk.cx}:${chunk.cz}:${region.kind}:${n}`,
        kind: region.kind,
        x,
        z,
        scale: this.scaleFor(region.kind, rng),
        rot: rng() * Math.PI * 2,
      });
    }
    return out;
  }

  /**
   * Loot containers along the main road. Seeded per chunk like the resources,
   * so a barrel you already opened stays the same barrel after a reload.
   */
  roadLootForChunk(chunk: ChunkInfo): RoadLootSeed[] {
    const road = mainRoad();
    if (!road || road.length < 2) return [];
    const rng = mulberry32(chunkSeed(this.world.config.seed, chunk.cx, chunk.cz, 0x0ad1));
    const half = chunk.size / 2;
    const x0 = chunk.x - half - 4;
    const x1 = chunk.x + half + 4;
    const z0 = chunk.z - half - 4;
    const z1 = chunk.z + half + 4;
    const out: RoadLootSeed[] = [];
    let idx = 0;
    for (let i = 0; i < road.length - 1; i++) {
      const [ax, az] = road[i];
      const [bx, bz] = road[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const step = 15;
      for (let d = 0; d < len; d += step) {
        const x = ax + ((bx - ax) * d) / len;
        const z = az + ((bz - az) * d) / len;
        if (x < x0 || x > x1 || z < z0 || z > z1) continue;
        if (rng() < 0.42) continue;
        const side = rng() < 0.5 ? -1 : 1;
        const off = 2.8 + rng() * 6;
        const nx = -(bz - az) / len;
        const nz = (bx - ax) / len;
        const px = x + nx * off * side;
        const pz = z + nz * off * side;
        if (this.world.isWater(px, pz) || this.world.slopeAt(px, pz) > 0.5) continue;
        const type = rng() < 0.22 ? 'crate' : 'barrel';
        out.push({ key: `road:${chunk.cx}:${chunk.cz}:${idx++}`, type, x: px, z: pz, scale: 0.9 + rng() * 0.25, rot: rng() * Math.PI * 2 });
        if (out.length >= 8) return out;
      }
    }
    return out;
  }

  private scaleFor(kind: ResourceKind, rng: () => number) {
    switch (kind) {
      case 'tree': return 0.8 + rng() * 0.7;
      case 'boulder': return 0.65 + rng() * 1.1;
      case 'metal': case 'sulfur': return 0.8 + rng() * 0.6;
      case 'hemp': return 0.9 + rng() * 0.5;
      case 'berry': return 0.9 + rng() * 0.45;
      default: return 1;
    }
  }
}
