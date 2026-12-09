/**
 * Shared open-world contract.
 *
 * Every specialist builds against these types and the WorldApi implementation
 * instead of reaching into heightfield/terrain directly. The world specialist
 * owns the real implementation (streaming, biomes, water, sites); the initial
 * implementation here is a thin stub over today's single valley so the rest of
 * the game compiles and runs while the new world is built.
 *
 * Changes to this file go through the lead.
 */
import { Heightfield, LOCATIONS, ROADS, WATER_LEVEL, WORLD_HALF } from './heightfield';

/* ------------------------------------------------------------------ */
/* World shape                                                         */
/* ------------------------------------------------------------------ */

export interface WorldConfig {
  seed: number;
  /** Half extent of the playable world in metres. Today's valley is 500. */
  extent: number;
  /** Edge length of one streaming chunk in metres. */
  chunkSize: number;
  /** How many chunks out from the player stay resident. */
  viewChunks: number;
  /** Sea level. Today's valley is dry, so it sits below the lowest ground. */
  waterLevel: number;
}

export const DEFAULT_WORLD_CONFIG: WorldConfig = {
  seed: 20261204,
  extent: WORLD_HALF,
  chunkSize: 100,
  viewChunks: 8,
  waterLevel: WATER_LEVEL,
};

export type BiomeId = 'sand' | 'scrub' | 'forest' | 'rock' | 'coast' | 'water';

export interface BiomeSample {
  id: BiomeId;
  /** 0..1 dry grass / scrub cover. */
  grass: number;
  /** 0..1 exposed rock. */
  rock: number;
  /** 0..1 ground moisture, 1 next to water. */
  moisture: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/* ------------------------------------------------------------------ */
/* Chunks and streaming                                                */
/* ------------------------------------------------------------------ */

export interface ChunkInfo {
  cx: number;
  cz: number;
  /** World-space centre of the chunk. */
  x: number;
  z: number;
  size: number;
  /** 0 = full detail near the player, rising with distance. */
  lod: number;
}

/** A system that wants to know when chunks stream in and out (props, nodes, enemies). */
export interface ChunkConsumer {
  id: string;
  onChunkLoad(chunk: ChunkInfo): void;
  onChunkUnload(chunk: ChunkInfo): void;
}

/* ------------------------------------------------------------------ */
/* Monument sites                                                      */
/* ------------------------------------------------------------------ */

/**
 * A flat, buildable patch of ground the world offers up. Monuments claim one
 * by id; the claimed site is then stable for that id across the session and
 * the save.
 */
export interface MonumentSite {
  id: string;
  x: number;
  z: number;
  /** Ground height at the centre. */
  h: number;
  /** Usable radius in metres. */
  radius: number;
  /** 0..1, 1 = perfectly flat. */
  flatness: number;
  biome: BiomeId;
  claimedBy?: string;
}

/* ------------------------------------------------------------------ */
/* Resource scatter                                                    */
/* ------------------------------------------------------------------ */

export type ResourceKind = 'tree' | 'boulder' | 'metal' | 'sulfur' | 'hemp' | 'berry';

/** Where a resource kind may spawn, so the survival field can follow the world. */
export interface ScatterRegion {
  id: string;
  kind: ResourceKind;
  /** Relative weight among regions for the same kind. */
  weight: number;
  biome: BiomeId;
  /** Minimum distance from a monument centre, in metres. */
  monumentClearance: number;
}

/* ------------------------------------------------------------------ */
/* The API                                                             */
/* ------------------------------------------------------------------ */

export interface WorldApi {
  readonly config: WorldConfig;

  /** Terrain height at a world position. */
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number): Vec3Like;
  /** 0 (flat) .. 1 (cliff). */
  slopeAt(x: number, z: number): number;

  biomeAt(x: number, z: number): BiomeSample;
  isWater(x: number, z: number): boolean;
  /** Metres of water above the ground; 0 on dry land. */
  waterDepthAt(x: number, z: number): number;

  /** Every candidate monument site the world currently offers. */
  sites(): MonumentSite[];
  /** Claim a site for a monument. Returns null when no free site fits. */
  claimSite(owner: string, radius: number): MonumentSite | null;
  siteFor(owner: string): MonumentSite | undefined;

  /** Scatter regions for resource kinds, derived from the world's biomes. */
  scatterRegions(): ScatterRegion[];

  /** Where a fresh run starts. */
  spawn(): { x: number; z: number };
  /** Dirt tracks and roads, as polylines, for the map and for props. */
  roads(): [number, number][][];

  /** Subscribe a chunk consumer; returns an unsubscribe function. */
  registerChunkConsumer(consumer: ChunkConsumer): () => void;
  /** Chunks currently resident, nearest first. */
  residentChunks(): ChunkInfo[];

  /** 0..1 through the day, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  timeOfDay(): number;
}

/* ------------------------------------------------------------------ */
/* Stub implementation over the current valley                         */
/* ------------------------------------------------------------------ */

const SITE_SEEDS: { id: string; x: number; z: number; radius: number }[] = [
  { id: 'spawn', x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z, radius: 26 },
  { id: 'checkpoint', x: LOCATIONS.checkpoint.x, z: LOCATIONS.checkpoint.z, radius: 20 },
  { id: 'compound', x: LOCATIONS.compound.x, z: LOCATIONS.compound.z, radius: 24 },
  { id: 'ridge', x: LOCATIONS.ridge.x, z: LOCATIONS.ridge.z, radius: 22 },
  { id: 'village', x: LOCATIONS.village.x, z: LOCATIONS.village.z, radius: 20 },
];

class ValleyWorldApi implements WorldApi {
  readonly config = DEFAULT_WORLD_CONFIG;
  private consumers = new Set<ChunkConsumer>();
  private claimed = new Map<string, MonumentSite>();
  private siteList: MonumentSite[];
  private chunks: ChunkInfo[] = [];

  constructor(private hf: Heightfield) {
    // Today's valley is one small world: a handful of flat sites around the
    // known landmarks, and one resident chunk covering the play space.
    this.siteList = SITE_SEEDS.map((s) => ({
      id: s.id,
      x: s.x,
      z: s.z,
      h: hf.height(s.x, s.z),
      radius: s.radius,
      flatness: 0.9,
      biome: 'sand' as BiomeId,
    }));
    this.chunks = [{ cx: 0, cz: 0, x: 0, z: 0, size: this.config.extent * 2, lod: 0 }];
  }

  heightAt(x: number, z: number) {
    return this.hf.height(x, z);
  }

  normalAt(x: number, z: number) {
    return this.hf.normal(x, z);
  }

  slopeAt(x: number, z: number) {
    return this.hf.slope(x, z);
  }

  biomeAt(x: number, z: number): BiomeSample {
    const b = this.hf.biome(x, z);
    const moisture = 0.25 - b.slope * 0.2;
    let id: BiomeId = 'sand';
    if (b.rock > 0.5) id = 'rock';
    else if (b.grass > 0.35) id = 'scrub';
    return { id, grass: b.grass, rock: b.rock, moisture: Math.max(0, moisture) };
  }

  isWater(x: number, z: number) {
    return this.hf.isWater(x, z);
  }

  waterDepthAt(x: number, z: number) {
    return this.hf.waterDepth(x, z);
  }

  sites() {
    return this.siteList.filter((s) => !s.claimedBy);
  }

  claimSite(owner: string, radius: number): MonumentSite | null {
    const already = this.claimed.get(owner);
    if (already) return already;
    const free = this.siteList.find((s) => !s.claimedBy && s.radius >= radius * 0.5);
    if (!free) return null;
    free.claimedBy = owner;
    this.claimed.set(owner, free);
    return free;
  }

  siteFor(owner: string) {
    return this.claimed.get(owner);
  }

  scatterRegions(): ScatterRegion[] {
    const kinds: ResourceKind[] = ['tree', 'boulder', 'metal', 'sulfur', 'hemp', 'berry'];
    const biomes: BiomeId[] = ['sand', 'scrub', 'rock'];
    const out: ScatterRegion[] = [];
    for (const kind of kinds) {
      for (const biome of biomes) {
        out.push({
          id: `${biome}-${kind}`,
          kind,
          weight: biome === 'scrub' ? 2 : 1,
          biome,
          monumentClearance: 40,
        });
      }
    }
    return out;
  }

  spawn() {
    return { x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z };
  }

  roads(): [number, number][][] {
    return ROADS;
  }

  registerChunkConsumer(consumer: ChunkConsumer) {
    this.consumers.add(consumer);
    for (const c of this.chunks) consumer.onChunkLoad(c);
    return () => {
      this.consumers.delete(consumer);
    };
  }

  residentChunks() {
    return this.chunks;
  }

  timeOfDay() {
    // Fixed daylight until the survival specialist turns the cycle on.
    return 0.5;
  }
}

export function createWorldApi(hf: Heightfield): WorldApi {
  return new ValleyWorldApi(hf);
}
