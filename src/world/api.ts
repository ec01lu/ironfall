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
import { Heightfield, ROAD } from './heightfield';
import { CHUNK_SIZE, VIEW_CHUNKS, WATER_LEVEL, WORLD_HALF, WORLD_SEED } from './gen/config';
import { createGenWorld } from './gen/world';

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
  seed: WORLD_SEED,
  extent: WORLD_HALF,
  chunkSize: CHUNK_SIZE,
  viewChunks: VIEW_CHUNKS,
  waterLevel: WATER_LEVEL,
};

export type BiomeId =
  | 'sand'
  | 'scrub'
  | 'forest'
  | 'rock'
  | 'coast'
  | 'water'
  // Sprint 4 world biomes (additive).
  | 'tundra'
  | 'badlands'
  | 'marsh'
  | 'ash'
  | 'autumn';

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

  /**
   * Move the streaming centre. The game calls this with the player position
   * every frame; a world may also track the camera itself and leave it out.
   */
  update?(x: number, z: number): void;

  /** Subscribe a chunk consumer; returns an unsubscribe function. */
  registerChunkConsumer(consumer: ChunkConsumer): () => void;
  /** Chunks currently resident, nearest first. */
  residentChunks(): ChunkInfo[];

  /** 0..1 through the day, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  timeOfDay(): number;
}

/**
 * The game's one entry point to the world. The world lane owns the
 * implementation in ./gen/world; everything else only sees the contract.
 */
export function createWorldApi(hf: Heightfield) {
  return createGenWorld(hf);
}

/** The main dirt road, for the map and for anything that follows it. */
export function mainRoad(): [number, number][] {
  return ROAD;
}
