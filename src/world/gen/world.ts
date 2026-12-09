/**
 * The open-world implementation of the shared WorldApi contract.
 *
 * It wraps the analytic Heightfield with chunk streaming bookkeeping, monument
 * site discovery and resource scatter regions. The lead wires this in place of
 * the valley stub (`createWorldApi(hf) => createGenWorld(hf)`).
 */
import type {
  BiomeId,
  BiomeSample,
  ChunkConsumer,
  ChunkInfo,
  MonumentSite,
  ScatterRegion,
  Vec3Like,
  WorldApi,
  WorldConfig,
} from '../api';
import { ChunkTracker } from './chunks';
import { CHUNK_SIZE, VIEW_CHUNKS, WATER_LEVEL, WORLD_HALF, WORLD_SEED } from './config';
import { buildScatterRegions } from './scatter';
import { findMonumentSites } from './sites';
import { Heightfield, LOCATIONS, ROAD } from '../heightfield';

export const WORLD_CONFIG: WorldConfig = {
  seed: WORLD_SEED,
  extent: WORLD_HALF,
  chunkSize: CHUNK_SIZE,
  viewChunks: VIEW_CHUNKS,
  waterLevel: WATER_LEVEL,
};

/** One full day in seconds, for the optional internal clock. */
const DAY_LENGTH = 600;

export class GenWorld implements WorldApi {
  readonly config: WorldConfig;
  private tracker: ChunkTracker;
  private consumers = new Set<ChunkConsumer>();
  private claimed = new Map<string, MonumentSite>();
  private siteCache: MonumentSite[] | null = null;
  private regions: ScatterRegion[] | null = null;
  private clock = 0.5; // start at noon

  constructor(readonly hf: Heightfield, config: Partial<WorldConfig> = {}) {
    this.config = { ...WORLD_CONFIG, ...config };
    this.tracker = new ChunkTracker(this.config.chunkSize, this.config.viewChunks);
  }

  /* ---------------- terrain queries ---------------- */

  heightAt(x: number, z: number) {
    return this.hf.height(x, z);
  }

  normalAt(x: number, z: number): Vec3Like {
    return this.hf.normal(x, z);
  }

  slopeAt(x: number, z: number) {
    return this.hf.slope(x, z);
  }

  biomeAt(x: number, z: number): BiomeSample {
    const h = this.hf.height(x, z);
    const b = this.hf.biome(x, z, h, this.hf.slope(x, z));
    const id: BiomeId = h < this.config.waterLevel ? 'water' : b.id;
    return { id, grass: b.grass, rock: b.rock, moisture: h < 3 ? 1 : b.moisture };
  }

  isWater(x: number, z: number) {
    return this.hf.height(x, z) < this.config.waterLevel;
  }

  waterDepthAt(x: number, z: number) {
    return Math.max(0, this.config.waterLevel - this.hf.height(x, z));
  }

  /* ---------------- monument sites ---------------- */

  sites(): MonumentSite[] {
    if (!this.siteCache) {
      this.siteCache = findMonumentSites(this.hf, this.config.seed, {
        half: Math.min(1600, this.config.extent - 200),
        prefer: Object.values(LOCATIONS),
      });
    }
    return this.siteCache.filter((s) => !s.claimedBy);
  }

  claimSite(owner: string, radius: number): MonumentSite | null {
    const already = this.claimed.get(owner);
    if (already) return already;
    const free = this.sites()
      .filter((s) => s.radius >= radius)
      .sort((a, b) => b.flatness - a.flatness)[0];
    if (!free) return null;
    free.claimedBy = owner;
    this.claimed.set(owner, free);
    return free;
  }

  siteFor(owner: string) {
    return this.claimed.get(owner);
  }

  /* ---------------- roads and spawn ---------------- */

  spawn() {
    return { x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z };
  }

  roads(): [number, number][][] {
    return [ROAD];
  }

  /* ---------------- resources ---------------- */

  scatterRegions(): ScatterRegion[] {
    if (!this.regions) this.regions = buildScatterRegions();
    return this.regions;
  }

  /* ---------------- streaming ---------------- */

  registerChunkConsumer(consumer: ChunkConsumer) {
    this.consumers.add(consumer);
    for (const c of this.tracker.resident()) consumer.onChunkLoad(c);
    return () => {
      this.consumers.delete(consumer);
    };
  }

  residentChunks(): ChunkInfo[] {
    return this.tracker.resident();
  }

  /** Move the streaming centre and notify chunk consumers. */
  update(x: number, z: number) {
    const diff = this.tracker.update(x, z);
    if (!diff.changed) return diff;
    for (const c of diff.unloaded) for (const consumer of this.consumers) consumer.onChunkUnload(c);
    for (const c of diff.loaded) for (const consumer of this.consumers) consumer.onChunkLoad(c);
    return diff;
  }

  /* ---------------- time ---------------- */

  timeOfDay() {
    return this.clock;
  }

  /** Advance the internal clock; the sky owns the real cycle. */
  tick(dt: number) {
    this.clock = (this.clock + dt / DAY_LENGTH) % 1;
  }
}

export function createGenWorld(hf: Heightfield, config: Partial<WorldConfig> = {}) {
  return new GenWorld(hf, config);
}
