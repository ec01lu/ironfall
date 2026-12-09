import { Simplex2 } from '../core/noise';
import { clamp01, lerp, smoothstep5 } from '../core/utils';

/** Half extent of the playable world, in metres. */
export const WORLD_HALF = 1600;
/** Where the player may still walk and drive; the coast sits inside this. */
export const PLAY_RADIUS = 1520;
/** Sea level. Ground below it is underwater. */
export const WATER_LEVEL = 2.6;

export interface FlatZone {
  x: number;
  z: number;
  r0: number;
  r1: number;
  h: number;
}

/**
 * Key locations, spread across the island. The player spawns near the middle
 * at the forward operating base and every monument is a walk or a drive away.
 */
export const LOCATIONS = {
  spawn: { x: 20, z: 140, h: 26 },
  checkpoint: { x: -520, z: -180, h: 22 },
  compound: { x: 420, z: -420, h: 18 },
  ridge: { x: 700, z: 520, h: 34 },
  village: { x: -260, z: 520, h: 20 },
  fob: { x: 20, z: 140 },
  console: { x: 420, z: -460 },
  relay: { x: 700, z: 520 },
  well: { x: -250, z: 500 },
  water: { x: 20, z: 130 },
};

export const FLATS: FlatZone[] = [
  { x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z, r0: 26, r1: 64, h: LOCATIONS.spawn.h },
  { x: LOCATIONS.checkpoint.x, z: LOCATIONS.checkpoint.z, r0: 24, r1: 56, h: LOCATIONS.checkpoint.h },
  { x: LOCATIONS.compound.x, z: LOCATIONS.compound.z, r0: 34, r1: 68, h: LOCATIONS.compound.h },
  { x: LOCATIONS.ridge.x, z: LOCATIONS.ridge.z, r0: 30, r1: 64, h: LOCATIONS.ridge.h },
  { x: LOCATIONS.village.x, z: LOCATIONS.village.z, r0: 28, r1: 60, h: LOCATIONS.village.h },
];

/* ------------------------------------------------------------------ */
/* Roads                                                               */
/* ------------------------------------------------------------------ */

const P = (x: number, z: number): [number, number] => [x, z];

/** Dirt tracks joining the FOB to every monument, with a bend or two each. */
export const ROADS: [number, number][][] = [
  // FOB -> Checkpoint (south-west)
  [P(20, 140), P(-40, 110), P(-140, 60), P(-260, 10), P(-380, -60), P(-470, -130), P(-520, -180)],
  // FOB -> Outpost Kilo (south-east)
  [P(20, 140), P(90, 60), P(150, -40), P(230, -150), P(320, -280), P(390, -370), P(420, -420)],
  // FOB -> Village depot (north-west)
  [P(20, 140), P(-60, 230), P(-140, 330), P(-200, 430), P(-260, 520)],
  // FOB -> Ridge relay (north-east)
  [P(20, 140), P(120, 210), P(260, 290), P(430, 360), P(580, 430), P(700, 520)],
  // Checkpoint -> Outpost: a loop around the island so the world reads connected.
  [P(-520, -180), P(-300, -380), P(-40, -470), P(220, -500), P(420, -420)],
  // Village -> Ridge along the north shore.
  [P(-260, 520), P(0, 640), P(260, 690), P(520, 640), P(700, 520)],
];

/** Legacy single track: the first road. */
export const ROAD: [number, number][] = ROADS[0];

interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  len2: number;
  len: number;
  acc: number;
  road: number;
  total: number;
}

const SEGS: RoadSeg[] = [];
for (let r = 0; r < ROADS.length; r++) {
  const pts = ROADS[r];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) total += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    SEGS.push({ ax, az, bx, bz, len2: dx * dx + dz * dz, len, acc, road: r, total });
    acc += len;
  }
}

// Broad phase: one bucket per cell, each holding the segments that pass near it.
const ROAD_CELL = 140;
const ROAD_REACH = 90;
const roadBuckets = new Map<string, number[]>();
const cellKey = (cx: number, cz: number) => `${cx},${cz}`;
SEGS.forEach((s, i) => {
  const x0 = Math.floor((Math.min(s.ax, s.bx) - ROAD_REACH) / ROAD_CELL);
  const x1 = Math.floor((Math.max(s.ax, s.bx) + ROAD_REACH) / ROAD_CELL);
  const z0 = Math.floor((Math.min(s.az, s.bz) - ROAD_REACH) / ROAD_CELL);
  const z1 = Math.floor((Math.max(s.az, s.bz) + ROAD_REACH) / ROAD_CELL);
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const k = cellKey(cx, cz);
      const list = roadBuckets.get(k);
      if (list) list.push(i);
      else roadBuckets.set(k, [i]);
    }
  }
});

/**
 * Distance to the nearest road plus progress along it. Uses a road grid so a
 * height sample only tests the handful of segments that could be near it.
 */
export function roadInfo(x: number, z: number) {
  const list = roadBuckets.get(cellKey(Math.floor(x / ROAD_CELL), Math.floor(z / ROAD_CELL)));
  let best = 1e9;
  let bestT = 0;
  if (list) {
    for (const i of list) {
      const s = SEGS[i];
      let t = s.len2 > 0 ? ((x - s.ax) * (s.bx - s.ax) + (z - s.az) * (s.bz - s.az)) / s.len2 : 0;
      t = clamp01(t);
      const px = s.ax + (s.bx - s.ax) * t - x;
      const pz = s.az + (s.bz - s.az) * t - z;
      const d = Math.sqrt(px * px + pz * pz);
      if (d < best) {
        best = d;
        bestT = s.total > 0 ? (s.acc + s.len * t) / s.total : 0;
      }
    }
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

/* ------------------------------------------------------------------ */
/* Heightfield                                                         */
/* ------------------------------------------------------------------ */

export class Heightfield {
  n1: Simplex2;
  n2: Simplex2;
  n3: Simplex2;
  n4: Simplex2;
  n5: Simplex2;
  seed: number;

  constructor(seed = 20261204) {
    this.seed = seed;
    this.n1 = new Simplex2(seed);
    this.n2 = new Simplex2(seed + 71);
    this.n3 = new Simplex2(seed + 133);
    this.n4 = new Simplex2(seed + 911);
    this.n5 = new Simplex2(seed + 313);
  }

  /** Noisy coastline radius for this direction: GRIT-style island, not a bowl. */
  coastRadius(x: number, z: number) {
    const a = Math.atan2(z, x);
    // Sample the coast noise on the unit circle so it is continuous all round.
    const wobble = this.n5.fbm(Math.cos(a) * 1.7 + 20, Math.sin(a) * 1.7 - 20, 4, 2.0, 0.5);
    return 1330 + wobble * 220;
  }

  raw(x: number, z: number) {
    const base = this.n1.fbm(x * 0.0024, z * 0.0024, 4, 2.1, 0.52);
    const roll = this.n2.fbm(x * 0.0086, z * 0.0086, 3, 2.0, 0.5);
    const detail = this.n3.fbm(x * 0.052, z * 0.052, 2);
    const d = Math.hypot(x, z);

    let h = 21 + base * 16 + roll * 4.5 + detail * 0.45;

    // Deepen the middle of the play space.
    h -= smoothstep5(60, 700, d) * 3.5;

    // Mountain spine, ridged detail so the horizon is not a smooth bowl.
    const inland = smoothstep5(120, 900, d) * (1 - smoothstep5(1050, 1380, d));
    if (inland > 0.001) {
      const ridge = this.n4.ridged(x * 0.0032 + 3.1, z * 0.0032 - 7.4, 4);
      h += inland * (10 + ridge * 52);
    }

    // Long ridges and mesas.
    const westRidge = Math.exp(-Math.pow((x + 700) / 180, 2)) * smoothstep5(-700, -200, z) * (1 - smoothstep5(200, 700, z));
    h += westRidge * 26;
    const eastMesa = smoothstep5(0, 1.6, this.n2.fbm((x - 900) * 0.006, (z + 300) * 0.006, 3));
    h += eastMesa * 20;

    // A dry wash snaking across the west side.
    const wash = Math.exp(-Math.pow((x + 350 + Math.sin(z * 0.012) * 90) / 60, 2));
    h -= wash * 3.2 * (1 - smoothstep5(350, 1100, Math.abs(z)));

    // Dunes, kept clear of the roads.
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

    // Valleys along every road: clear sightlines between monuments.
    if (road.dist < 48) {
      const profile =
        24 - Math.sin(road.t * Math.PI) * 2.6 + this.n3.fbm(x * 0.02, z * 0.02, 2) * 1.2;
      const blend = 1 - smoothstep5(12, 46, road.dist);
      h = lerp(h, profile, blend);
    }

    // Island coast: land inside the noisy coastline, sea floor outside it.
    const coast = this.coastRadius(x, z);
    const inlandF = 1 - smoothstep5(coast - 260, coast + 30, d);
    if (inlandF < 1) {
      const sea = WATER_LEVEL - 8 + this.n3.fbm(x * 0.006, z * 0.006, 3) * 3.2;
      h = lerp(sea, h, inlandF);
    }

    // A soft beach shelf just above the waterline, so the shore reads clean.
    const beach = 1 - smoothstep5(0, 90, Math.abs(h - WATER_LEVEL - 1.1));
    if (h > WATER_LEVEL - 2) h = lerp(h, WATER_LEVEL + 1.1, beach * 0.35);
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

  /** Metres of water above the ground: 0 on dry land. */
  waterDepth(x: number, z: number) {
    return Math.max(0, WATER_LEVEL - this.raw(x, z));
  }

  isWater(x: number, z: number) {
    return this.raw(x, z) < WATER_LEVEL;
  }

  /** March a ray against the heightfield. Returns distance or Infinity. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
    let t = 0;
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
    }
    return Infinity;
  }

  biome(x: number, z: number) {
    const slope = this.slope(x, z);
    const patch = this.n2.fbm(x * 0.013 + 11, z * 0.013 - 5, 3);
    const scrub = this.n3.fbm(x * 0.03, z * 0.03, 2);
    const moisture = clamp01(0.5 - this.waterDepth(x, z) * 0 + (WATER_LEVEL - this.raw(x, z)) * 0.02 + patch * 0.25);
    return {
      slope,
      // 0 = open sand, 1 = dry grass / scrub
      grass: clamp01((patch * 0.85 + 0.42 - Math.abs(x) * 0.0002) * (1 - smoothstep5(0.3, 0.7, slope))),
      rock: clamp01(smoothstep5(0.16, 0.42, slope)),
      scrub,
      moisture,
    };
  }
}
