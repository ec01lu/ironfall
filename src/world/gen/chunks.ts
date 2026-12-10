/**
 * Chunk bookkeeping for streaming: which chunks are resident around a point,
 * what LOD each one wants, and which ones just streamed in or out.
 *
 * Pure maths - no three.js - so the headless world regression can drive it.
 */
import type { ChunkInfo } from '../api';
import { lodForRing } from './config';

export interface ChunkDiff {
  changed: boolean;
  loaded: ChunkInfo[];
  unloaded: ChunkInfo[];
  /** Resident chunks whose LOD changed; each entry carries the new LOD. */
  relod: ChunkInfo[];
}

export class ChunkTracker {
  private map = new Map<string, ChunkInfo>();
  centerX = 0;
  centerZ = 0;
  /** Increments whenever the resident set changes. */
  version = 0;

  constructor(readonly chunkSize: number, readonly viewChunks: number) {}

  private key(cx: number, cz: number) {
    return `${cx},${cz}`;
  }

  private make(cx: number, cz: number, lod: number): ChunkInfo {
    return {
      cx,
      cz,
      x: (cx + 0.5) * this.chunkSize,
      z: (cz + 0.5) * this.chunkSize,
      size: this.chunkSize,
      lod,
    };
  }

  /** Move the streaming centre; returns what streamed in and out. */
  update(x: number, z: number): ChunkDiff {
    this.centerX = x;
    this.centerZ = z;
    const ccx = Math.floor(x / this.chunkSize);
    const ccz = Math.floor(z / this.chunkSize);
    const want = new Map<string, ChunkInfo>();
    for (let dx = -this.viewChunks; dx <= this.viewChunks; dx++) {
      for (let dz = -this.viewChunks; dz <= this.viewChunks; dz++) {
        const cx = ccx + dx;
        const cz = ccz + dz;
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        want.set(this.key(cx, cz), this.make(cx, cz, lodForRing(ring)));
      }
    }
    const loaded: ChunkInfo[] = [];
    const unloaded: ChunkInfo[] = [];
    const relod: ChunkInfo[] = [];
    for (const [key, c] of this.map) {
      if (!want.has(key)) {
        unloaded.push(c);
        this.map.delete(key);
      }
    }
    for (const [key, c] of want) {
      const old = this.map.get(key);
      if (!old) {
        this.map.set(key, c);
        loaded.push(c);
      } else if (old.lod !== c.lod) {
        this.map.set(key, c);
        relod.push(c);
      }
    }
    const changed = loaded.length > 0 || unloaded.length > 0 || relod.length > 0;
    if (changed) this.version++;
    return { changed, loaded, unloaded, relod };
  }

  /** Resident chunks, nearest first. */
  resident(): ChunkInfo[] {
    const out = [...this.map.values()];
    const cx = this.centerX, cz = this.centerZ;
    out.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    return out;
  }

  get size() {
    return this.map.size;
  }
}
