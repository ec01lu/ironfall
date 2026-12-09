/**
 * World-scale constants for the seeded open world.
 *
 * The playable island is about 4.8 km across - roughly ten times the area of
 * the old single valley - but it streams in 128 m chunks so the cost stays
 * flat. Everything here is deterministic from WORLD_SEED.
 */

export const WORLD_SEED = 20261204;

/** Half extent of the world in metres (the terrain grid covers 2*WORLD_HALF). */
export const WORLD_HALF = 2400;

/** How far the player may walk from the centre before the world edge. */
export const PLAY_RADIUS = 2150;

/** Sea level. Anything below it is water. */
export const WATER_LEVEL = 0;

/** Nominal radius of the main island before noise pushes the coast around. */
export const ISLAND_RADIUS = 1680;

/** Edge length of one streaming chunk in metres. */
export const CHUNK_SIZE = 128;

/** How many chunks out from the player stay resident (Chebyshev rings). */
export const VIEW_CHUNKS = 5;

/** Triangle grid resolution per LOD level, near to far. */
export const LOD_SEGMENTS = [16, 8, 4, 2] as const;

/** Chebyshev ring (in chunks) at which each LOD level starts. */
export const LOD_RINGS = [2, 3, 4] as const;

/** Sea floor - nothing generated goes much below this. */
export const SEA_FLOOR = -26;

export function lodForRing(ring: number): number {
  if (ring <= LOD_RINGS[0]) return 0;
  if (ring <= LOD_RINGS[1]) return 1;
  if (ring <= LOD_RINGS[2]) return 2;
  return 3;
}
