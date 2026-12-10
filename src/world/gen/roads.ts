/**
 * Roads for the open world.
 *
 * The main road is a seeded, height-independent walk from the spawn area out
 * across the island. It is generated from the seed alone so the heightfield
 * can flatten a corridor along it before any terrain exists. Monument roads
 * (built by the site generator) are draped on the terrain at render time.
 */
import { clamp01, lerp, mulberry32, smoothstep5 } from '../../core/utils';

export type RoadPoint = [number, number];

export interface RoadHit {
  dist: number;
  /** 0..1 along the road. */
  t: number;
  /** Nearest sample index, or -1 when nothing is near. */
  index: number;
  px: number;
  pz: number;
}

function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return a + d * t;
}

/**
 * A seeded road polyline that wanders across the island and is gently pulled
 * back toward the centre whenever it strays too far out.
 */
export function generateMainRoad(seed: number, from: RoadPoint = [40, 120]): RoadPoint[] {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const pts: RoadPoint[] = [];
  let x = from[0], z = from[1];
  let heading = -Math.PI / 2; // start north (-z)
  const step = 32;
  const count = 96; // ~3 km of road
  for (let i = 0; i < count; i++) {
    pts.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
    heading += Math.sin(i * 0.13 + rng() * 0.7) * 0.14 + (rng() - 0.5) * 0.06;
    const r = Math.hypot(x, z);
    if (r > 1080) {
      const want = Math.atan2(-z, -x);
      heading = lerpAngle(heading, want, clamp01((r - 1080) / 260) * 0.35);
    }
    x += Math.cos(heading) * step;
    z += Math.sin(heading) * step;
  }
  return pts;
}

const CELL = 48;

/** A road polyline with a spatial hash for fast nearest-distance queries. */
export class RoadPath {
  readonly pts: RoadPoint[];
  /** Samples every few metres, with their arc-length fraction. */
  readonly samples: { x: number; z: number; t: number }[] = [];
  private grid = new Map<number, number[]>();
  readonly length: number;

  constructor(pts: RoadPoint[], spacing = 4) {
    this.pts = pts;
    let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    }
    this.length = total || 1;
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const seg = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.ceil(seg / spacing));
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const x = lerp(ax, bx, t);
        const z = lerp(az, bz, t);
        const index = this.samples.length;
        this.samples.push({ x, z, t: (acc + seg * t) / this.length });
        const key = this.key(Math.floor(x / CELL), Math.floor(z / CELL));
        let arr = this.grid.get(key);
        if (!arr) this.grid.set(key, (arr = []));
        arr.push(index);
      }
      acc += seg;
    }
  }

  private key(cx: number, cz: number) {
    return (cx + 1024) * 8192 + (cz + 1024);
  }

  /** Nearest road sample within `rings` cells (default 2 rings = 64 m). */
  nearest(x: number, z: number, rings = 2): RoadHit {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    // Compare squared distances: Math.hypot in the inner loop was most of the
    // cost of the whole height query.
    let best2 = Infinity;
    let bestIndex = -1;
    for (let r = 0; r <= rings; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          // Only the ring itself: inner cells were visited already.
          if (r > 0 && Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const arr = this.grid.get(this.key(cx + dx, cz + dz));
          if (!arr) continue;
          for (const i of arr) {
            const s = this.samples[i];
            const ddx = s.x - x;
            const ddz = s.z - z;
            const d2 = ddx * ddx + ddz * ddz;
            if (d2 < best2) {
              best2 = d2;
              bestIndex = i;
            }
          }
        }
      }
      // Anything in a further ring is at least r*CELL away.
      if (bestIndex >= 0 && best2 <= r * CELL * (r * CELL)) break;
    }
    const s = bestIndex >= 0 ? this.samples[bestIndex] : null;
    return { dist: bestIndex >= 0 ? Math.sqrt(best2) : Infinity, t: s ? s.t : 0, index: bestIndex, px: s ? s.x : x, pz: s ? s.z : z };
  }
}

/** Full-precision distance to a polyline (no acceleration). */
export function distanceToPolyline(x: number, z: number, pts: RoadPoint[]) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? clamp01(((x - ax) * dx + (z - az) * dz) / len2) : 0;
    const px = ax + dx * t - x;
    const pz = az + dz * t - z;
    best = Math.min(best, px * px + pz * pz);
  }
  return Math.sqrt(best);
}

/** Info about a point relative to a road polyline, as the old valley used. */
export function roadInfo(x: number, z: number, pts: RoadPoint[]) {
  let best = 1e9;
  let bestT = 0;
  let total = 0;
  const lengths: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    lengths.push(l);
    total += l;
  }
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
    t = clamp01(t);
    const px = ax + dx * t - x;
    const pz = az + dz * t - z;
    const d = Math.sqrt(px * px + pz * pz);
    if (d < best) {
      best = d;
      bestT = (acc + lengths[i] * t) / total;
    }
    acc += lengths[i];
  }
  return { dist: best, t: bestT };
}

/**
 * Road corridor blend, shared by the heightfield and the rendered road ribbon:
 * 1 on the road bed, easing to 0 at `edge`.
 */
export function roadMask(dist: number, bed = 8, edge = 44) {
  return 1 - smoothstep5(bed, edge, dist);
}
