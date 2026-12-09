import { Simplex2 } from '../core/noise';
import { clamp01, lerp, smoothstep5 } from '../core/utils';

export const WORLD_HALF = 500;
export const PLAY_RADIUS = 430;

export interface FlatZone {
  x: number;
  z: number;
  r0: number;
  r1: number;
  h: number;
}

/** Key locations. The player deploys on the ridge in the south, facing north. */
export const LOCATIONS = {
  spawn: { x: 24, z: 30, h: 34 },
  checkpoint: { x: 68, z: -8, h: 20 },
  compound: { x: 0, z: -60, h: 12 },
  ridge: { x: -128, z: -250, h: 36 },
  village: { x: 150, z: -40, h: 17 },
  fob: { x: 20, z: 96 },
  console: { x: -12, z: -75 },
  relay: { x: -112, z: -268 },
  well: { x: 154, z: -32 },
  water: { x: 12, z: 32 },
};

export const FLATS: FlatZone[] = [
  { x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z, r0: 18, r1: 42, h: LOCATIONS.spawn.h },
  { x: LOCATIONS.checkpoint.x, z: LOCATIONS.checkpoint.z, r0: 16, r1: 38, h: LOCATIONS.checkpoint.h },
  { x: LOCATIONS.compound.x, z: LOCATIONS.compound.z, r0: 34, r1: 56, h: LOCATIONS.compound.h },
  { x: LOCATIONS.ridge.x, z: LOCATIONS.ridge.z, r0: 26, r1: 58, h: LOCATIONS.ridge.h },
  { x: LOCATIONS.village.x, z: LOCATIONS.village.z, r0: 24, r1: 50, h: LOCATIONS.village.h },
];

/** Dirt track from the FOB, past the checkpoint, into the compound. */
export const ROAD: [number, number][] = [
  [28, 38], [27, 24], [30, 10], [36, -4], [34, -18],
  [24, -28], [12, -33], [0, -34],
];

/** Distance to the nearest point of the road plus progress 0..1 along it. */
export function roadInfo(x: number, z: number) {
  let best = 1e9;
  let bestT = 0;
  let total = 0;
  const lengths: number[] = [];
  for (let i = 0; i < ROAD.length - 1; i++) {
    const l = Math.hypot(ROAD[i + 1][0] - ROAD[i][0], ROAD[i + 1][1] - ROAD[i][1]);
    lengths.push(l);
    total += l;
  }
  let acc = 0;
  for (let i = 0; i < ROAD.length - 1; i++) {
    const [ax, az] = ROAD[i];
    const [bx, bz] = ROAD[i + 1];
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

export function distanceToPolyline(x: number, z: number, pts: [number, number][]) {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0;
    t = clamp01(t);
    const px = ax + dx * t - x;
    const pz = az + dz * t - z;
    best = Math.min(best, px * px + pz * pz);
  }
  return Math.sqrt(best);
}

export class Heightfield {
  n1: Simplex2;
  n2: Simplex2;
  n3: Simplex2;
  n4: Simplex2;
  seed: number;

  constructor(seed = 20261204) {
    this.seed = seed;
    this.n1 = new Simplex2(seed);
    this.n2 = new Simplex2(seed + 71);
    this.n3 = new Simplex2(seed + 133);
    this.n4 = new Simplex2(seed + 911);
  }

  raw(x: number, z: number) {
    const base = this.n1.fbm(x * 0.0024, z * 0.0024, 4, 2.1, 0.52);
    const roll = this.n2.fbm(x * 0.0086, z * 0.0086, 3, 2.0, 0.5);
    const detail = this.n3.fbm(x * 0.052, z * 0.052, 2);
    const d = Math.hypot(x, z);

    let h = 21 + base * 16 + roll * 4.5 + detail * 0.45;

    // Valley gets deeper toward the middle of the play space.
    h -= smoothstep5(60, 300, d) * 3.5;

    // Mountain ring, with ridged detail so the horizon is not a smooth bowl.
    const outer = smoothstep5(300, 500, d);
    if (outer > 0.001) {
      const ridge = this.n4.ridged(x * 0.0032 + 3.1, z * 0.0032 - 7.4, 4);
      h += outer * (26 + ridge * 88);
    }

    // Two long ridges for interesting sightlines and cover.
    const westRidge = Math.exp(-Math.pow((x + 245) / 60, 2)) * smoothstep5(-230, -60, z) * (1 - smoothstep5(60, 190, z));
    h += westRidge * 24;
    const eastMesa = smoothstep5(0, 1.6, this.n2.fbm((x - 360) * 0.006, (z + 120) * 0.006, 3));
    h += eastMesa * 18;

    // Shallow dry wash snaking across the west side.
    const wash = Math.exp(-Math.pow((x + 110 + Math.sin(z * 0.012) * 34) / 26, 2));
    h -= wash * 3.2 * (1 - smoothstep5(180, 420, Math.abs(z)));

    // Long dunes, kept clear of the road corridor.
    const road = roadInfo(x, z);
    const duneMask = smoothstep5(22, 70, road.dist);
    const dunes = this.n2.ridged(x * 0.0052 + 9.2, z * 0.0038 - 4.1, 3);
    h += (dunes - 0.36) * 11 * duneMask;

    // Flatten gameplay areas.
    for (const f of FLATS) {
      const dist = Math.hypot(x - f.x, z - f.z);
      if (dist < f.r1) {
        const t = 1 - smoothstep5(f.r0, f.r1, dist);
        h = lerp(h, f.h, t);
      }
    }

    // A winding valley along the road: clear sightlines, gentle descent.
    if (road.dist < 48) {
      const profile =
        lerp(LOCATIONS.spawn.h, LOCATIONS.compound.h, road.t) -
        Math.sin(road.t * Math.PI) * 2.6 +
        this.n3.fbm(x * 0.02, z * 0.02, 2) * 1.2;
      const blend = 1 - smoothstep5(12, 46, road.dist);
      h = lerp(h, profile, blend);
    }

    // Broad overlook corridor straight down the valley toward Outpost Kilo,
    // so the player's first view of the objective is unobstructed.
    {
      const ax = 26, az = 60, bx = 0, bz = -36;
      const dx = bx - ax, dz = bz - az;
      const len2 = dx * dx + dz * dz;
      let t = ((x - ax) * dx + (z - az) * dz) / len2;
      t = clamp01(t);
      const px = ax + dx * t - x;
      const pz = az + dz * t - z;
      const dist = Math.sqrt(px * px + pz * pz);
      if (dist < 62) {
        const profile =
          lerp(LOCATIONS.spawn.h, LOCATIONS.compound.h, t) -
          Math.sin(t * Math.PI) * 3.2 +
          this.n3.fbm(x * 0.014 + 5, z * 0.014, 2) * 1.4;
        const blend = 1 - smoothstep5(14, 58, dist);
        h = lerp(h, profile, blend);
      }
    }
    return h;
  }

  height(x: number, z: number) {
    return this.raw(x, z);
  }

  normal(x: number, z: number, out = { x: 0, y: 1, z: 0 }) {
    const e = 0.8;
    const hl = this.raw(x - e, z), hr = this.raw(x + e, z);
    const hd = this.raw(x, z - e), hu = this.raw(x, z + e);
    let nx = hl - hr, ny = 2 * e, nz = hd - hu;
    const len = Math.hypot(nx, ny, nz);
    out.x = nx / len;
    out.y = ny / len;
    out.z = nz / len;
    return out;
  }

  slope(x: number, z: number) {
    const n = this.normal(x, z);
    return 1 - n.y;
  }

  /** March a ray against the heightfield. Returns distance or Infinity. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
    let t = 0;
    let prev = oy - this.raw(ox, oz);
    const step = 1.2;
    while (t < maxDist) {
      t += step;
      if (t > maxDist) return Infinity;
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      const diff = y - this.raw(x, z);
      if (diff < 0) {
        // Binary refine between the last two samples.
        let a = t - step, b = t;
        for (let i = 0; i < 6; i++) {
          const m = (a + b) * 0.5;
          const mm = oy + dy * m - this.raw(ox + dx * m, oz + dz * m);
          if (mm < 0) b = m; else a = m;
        }
        return (a + b) * 0.5;
      }
      prev = diff;
    }
    return Infinity;
  }

  biome(x: number, z: number) {
    const slope = this.slope(x, z);
    const patch = this.n2.fbm(x * 0.013 + 11, z * 0.013 - 5, 3);
    const scrub = this.n3.fbm(x * 0.03, z * 0.03, 2);
    return {
      slope,
      // 0 = open sand, 1 = dry grass / scrub
      grass: clamp01((patch * 0.85 + 0.42 - Math.abs(x) * 0.0002) * (1 - smoothstep5(0.3, 0.7, slope))),
      rock: clamp01(smoothstep5(0.16, 0.42, slope)),
      scrub,
    };
  }
}
