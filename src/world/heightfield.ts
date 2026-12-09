import { Simplex2 } from '../core/noise';
import { clamp01, lerp, smoothstep5 } from '../core/utils';
import {
  ISLAND_RADIUS,
  PLAY_RADIUS as GEN_PLAY_RADIUS,
  SEA_FLOOR,
  WATER_LEVEL,
  WORLD_HALF as GEN_WORLD_HALF,
  WORLD_SEED,
} from './gen/config';
import {
  distanceToPolyline as distanceToPolylineImpl,
  generateMainRoad,
  RoadPath,
  roadInfo as roadInfoImpl,
  roadMask,
} from './gen/roads';

export const WORLD_HALF = GEN_WORLD_HALF;
export const PLAY_RADIUS = GEN_PLAY_RADIUS;

export interface FlatZone {
  x: number;
  z: number;
  r0: number;
  r1: number;
  h: number;
}

/**
 * Landmarks. Kept as stable named anchors for the systems that still speak in
 * them (monuments, the old mission hooks, the map); the world no longer bends
 * around a single valley, so they are spread across the whole island.
 */
export const LOCATIONS = {
  spawn: { x: 40, z: 120, h: 8 },
  checkpoint: { x: 520, z: -40, h: 14 },
  compound: { x: -460, z: -300, h: 22 },
  ridge: { x: -820, z: 620, h: 34 },
  village: { x: 760, z: 520, h: 12 },
  fob: { x: 36, z: 186 },
  console: { x: -472, z: -315 },
  relay: { x: -804, z: 602 },
  well: { x: 764, z: 528 },
  water: { x: 52, z: 122 },
};

/** Flat gameplay pads. Their target height is resolved from the terrain. */
export const FLATS: FlatZone[] = [
  { x: LOCATIONS.spawn.x, z: LOCATIONS.spawn.z, r0: 20, r1: 48, h: 0 },
  { x: LOCATIONS.checkpoint.x, z: LOCATIONS.checkpoint.z, r0: 16, r1: 40, h: 0 },
  { x: LOCATIONS.compound.x, z: LOCATIONS.compound.z, r0: 30, r1: 58, h: 0 },
  { x: LOCATIONS.ridge.x, z: LOCATIONS.ridge.z, r0: 24, r1: 56, h: 0 },
  { x: LOCATIONS.village.x, z: LOCATIONS.village.z, r0: 22, r1: 50, h: 0 },
];

/** The main road, seeded from the world seed so every run matches. */
export const ROAD: [number, number][] = generateMainRoad(WORLD_SEED, [LOCATIONS.spawn.x, LOCATIONS.spawn.z]);

export function distanceToPolyline(x: number, z: number, pts: [number, number][]) {
  return distanceToPolylineImpl(x, z, pts);
}

export function roadInfo(x: number, z: number) {
  return roadInfoImpl(x, z, ROAD);
}

/**
 * The heightfield: an island roughly 4.8 km across with a coastline, inland
 * lakes, mountain highlands, forests, dunes and a road corridor cut through
 * it. Everything is analytic and deterministic from the seed, so it streams
 * in chunks without ever needing to be stored.
 */
export class Heightfield {
  n1: Simplex2;
  n2: Simplex2;
  n3: Simplex2;
  n4: Simplex2;
  seed: number;
  readonly road: RoadPath;
  /** Terrain height on the road centreline, so the corridor stays smooth. */
  private roadProfile: Float32Array;
  private flatTargets: number[];

  constructor(seed = WORLD_SEED) {
    this.seed = seed;
    this.n1 = new Simplex2(seed);
    this.n2 = new Simplex2(seed + 71);
    this.n3 = new Simplex2(seed + 133);
    this.n4 = new Simplex2(seed + 911);
    this.road = new RoadPath(ROAD, 4);

    // Flatten pads settle onto the terrain they sit on.
    this.flatTargets = FLATS.map((f) => this.shapeOnly(f.x, f.z));
    // The road follows the ground it crosses, sampled before the road exists.
    this.roadProfile = new Float32Array(this.road.samples.length);
    for (let i = 0; i < this.road.samples.length; i++) {
      const s = this.road.samples[i];
      this.roadProfile[i] = this.base(s.x, s.z);
    }
  }

  /** Raw terrain shape: island, biomes at large scale, cliffs and lakes. */
  private shapeOnly(x: number, z: number) {
    const d = Math.hypot(x, z);

    // Irregular coastline at two scales.
    const coast = this.n2.fbm(x * 0.0011 + 3.2, z * 0.0011 - 7.1, 3);
    const coast2 = this.n3.fbm(x * 0.0042 - 2.4, z * 0.0042 + 5.6, 2);
    const islandR = ISLAND_RADIUS + coast * 300 + coast2 * 70;

    // Region fields: highlands, wet lowlands.
    const region = this.n4.fbm(x * 0.00062 - 5.3, z * 0.00062 + 2.7, 3);
    const highland = smoothstep5(0, 0.5, region);
    const wet = smoothstep5(-0.15, 0.4, this.n1.fbm(x * 0.0009 + 9.3, z * 0.0009 - 4.1, 3));

    // Some coasts are long beaches, others are sheer rock walls dropping
    // straight into the sea. The cliff mask narrows the shore transition.
    const cliffy =
      smoothstep5(0.12, 0.55, this.n3.fbm(x * 0.0026 - 17.4, z * 0.0026 + 8.2, 3)) *
      (0.45 + 0.55 * highland);
    const shoreIn = islandR - 420 + 360 * cliffy;
    const shoreOut = Math.max(shoreIn + 55, islandR + 160 - 230 * cliffy);
    const inland = 1 - smoothstep5(shoreIn, shoreOut, d);

    // Local relief.
    const hills = this.n1.fbm(x * 0.0022, z * 0.0022, 4, 2.05, 0.52);
    const roll = this.n2.fbm(x * 0.0072, z * 0.0072, 3);
    const detail = this.n3.fbm(x * 0.045, z * 0.045, 2);
    const mountain = this.n4.ridged(x * 0.0021 + 3.1, z * 0.0021 - 7.4, 4);

    const shore = smoothstep5(0.45, 0.95, inland);
    const mtn = smoothstep5(0.3, 0.9, inland) * (0.18 + highland * 0.82);

    let land = 4 + hills * 6 * (0.45 + 0.55 * shore) + roll * 2.2 + detail * 0.4;
    land += mtn * (10 + mountain * 108);
    land -= wet * smoothstep5(0.6, 0.95, inland) * 4;

    let h = lerp(SEA_FLOOR, land, smoothstep5(0, 1, inland));

    // Inland lakes: basins in the wet lowlands drop below sea level.
    const basin = smoothstep5(0.55, 0.8, this.n3.fbm(x * 0.0016 - 11.2, z * 0.0016 + 6.4, 3));
    h -= basin * smoothstep5(0.55, 0.9, inland) * (10 + wet * 18);

    // Cliff terraces: quantised height bands in the highlands give hard
    // low-poly walls and plateaus instead of smooth slopes.
    const terrace =
      smoothstep5(0.5, 0.78, highland) *
      smoothstep5(0.25, 0.55, inland) *
      (0.35 + 0.65 * smoothstep5(0.3, 0.7, mountain));
    if (terrace > 0.01) {
      const band = 13;
      const q = Math.round(h / band) * band;
      h = lerp(h, q, terrace * 0.72);
    }

    // Dunes on the dry coast.
    const dune = smoothstep5(0.15, 0.55, this.n2.billow(x * 0.006 + 4.2, z * 0.006 - 8.8, 3)) * (1 - wet) * shore;
    h += dune * 5;

    // Far offshore: flatten the sea floor, then raise a few islets.
    const seaMask = smoothstep5(0.35, 0, inland);
    h = lerp(h, Math.min(h, SEA_FLOOR + 4 + roll * 2), seaMask * 0.7);
    const islet = smoothstep5(0.44, 0.62, this.n1.fbm(x * 0.0035 + 21, z * 0.0035 - 13, 3)) * smoothstep5(0.05, 0, inland);
    h += islet * 24;

    return h;
  }

  /** Terrain shape plus the flat gameplay pads. */
  private base(x: number, z: number) {
    let h = this.shapeOnly(x, z);
    for (let i = 0; i < FLATS.length; i++) {
      const f = FLATS[i];
      const dist = Math.hypot(x - f.x, z - f.z);
      if (dist < f.r1) {
        const t = 1 - smoothstep5(f.r0, f.r1, dist);
        h = lerp(h, this.flatTargets[i], t);
      }
    }
    return h;
  }

  /** Full terrain height, including the flattened road corridor. */
  raw(x: number, z: number) {
    let h = this.base(x, z);
    const hit = this.road.nearest(x, z);
    if (hit.index >= 0 && hit.dist < 46) {
      const profile = this.roadProfile[hit.index] + Math.sin(hit.t * 40) * 0.25;
      h = lerp(h, profile, roadMask(hit.dist) * 0.92);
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
    const nx = hl - hr, ny = 2 * e, nz = hd - hu;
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

  /** Alias used by the monument site finder's probe interface. */
  slopeAt(x: number, z: number) {
    return this.slope(x, z);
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

  /**
   * Ground cover at a point. `h` and `slope` may be passed when the caller has
   * already sampled them (chunk building samples each vertex once).
   */
  biome(x: number, z: number, h = this.raw(x, z), slope = this.slope(x, z)) {
    const alt = smoothstep5(2, 80, h);
    const moisture = clamp01(
      0.42 + this.n1.fbm(x * 0.0022 + 11, z * 0.0022 - 5, 3) * 0.6 + (h < 3 ? 0.25 : 0) - alt * 0.22
    );
    const patch = this.n2.fbm(x * 0.013 + 11, z * 0.013 - 5, 3);
    const scrub = this.n3.fbm(x * 0.03, z * 0.03, 2);
    const rock = clamp01(
      smoothstep5(0.16, 0.42, slope) +
        smoothstep5(66, 120, h) * 0.55 +
        smoothstep5(0.45, 0.8, this.n4.fbm(x * 0.004 + 3, z * 0.004 - 9, 2)) * 0.25
    );
    const forest = clamp01(
      smoothstep5(0.18, 0.62, moisture - rock * 0.35) * (1 - smoothstep5(0.35, 0.7, slope)) * (1 - alt * 0.4)
    );
    const grass = clamp01(
      (patch * 0.7 + 0.5) * (1 - smoothstep5(0.22, 0.55, slope)) * (0.3 + moisture * 0.9) * (1 - rock * 0.5)
    );

    let id: 'sand' | 'scrub' | 'forest' | 'rock' | 'coast' | 'water' = 'scrub';
    if (h < WATER_LEVEL) id = 'water';
    else if (h < 4) id = 'coast';
    else if (rock > 0.55) id = 'rock';
    else if (forest > 0.5) id = 'forest';
    else if (moisture < 0.34) id = 'sand';
    return { id, slope, grass, rock, scrub, moisture, forest };
  }

  /** Convenience for the site finder, which only needs the biome id. */
  biomeId(x: number, z: number) {
    return this.biome(x, z).id;
  }
}
