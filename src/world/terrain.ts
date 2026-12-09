/**
 * Terrain entry point for the game.
 *
 * The old single-valley mesh is gone: the world streams in chunks through
 * TerrainStreamer, which also owns the ocean, the main road and the pooled
 * props. Keeping this thin wrapper means game.ts still just calls
 * buildTerrain(scene, heightfield, collision).
 */
import type * as THREE from 'three';
import type { CollisionWorld } from '../core/collision';
import type { Heightfield } from './heightfield';
import { buildStreamingTerrain, TerrainStreamer } from './gen/terrainStream';

export function buildTerrain(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld): TerrainStreamer {
  return buildStreamingTerrain(scene, hf, collision);
}

export type { TerrainStreamer };
