/**
 * Landmark footprints, part A: tide rig, crash site, salt mine, signal garden,
 * quarry fort.
 *
 * Everything is boxes and cylinders through the shared `LevelBuilder`, so each
 * landmark merges into a handful of meshes (one per material) and costs almost
 * nothing to draw when it is out of view.
 */
import type { LevelBuilder } from '../outpost';
import type { LandmarkBuilder } from './landmarks';
import { LANDMARK_COLORS as C, type LandmarkMaterial } from './landmark-style';

/** Four corner posts plus cross braces, the shared skeleton of tall props. */
function frame(
  b: LevelBuilder,
  x: number,
  z: number,
  r: number,
  h: number,
  mat: LandmarkMaterial,
  collide = true
) {
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const px = x + sx * r;
    const pz = z + sz * r;
    b.box(0.22, h, 0.22, px, b.groundY(px, pz), pz, mat, {
      collide,
      mat: 'metal',
      tag: 'frame',
    });
  }
}

/** A horizontal run of thin railing posts and a top rail. */
function railing(b: LevelBuilder, x1: number, z1: number, x2: number, z2: number, y: number, n = 5) {
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    b.box(0.07, 1.1, 0.07, x1 + (x2 - x1) * t, y, z1 + (z2 - z1) * t, C.steel, {
      collide: false,
    });
  }
  const len = Math.hypot(x2 - x1, z2 - z1);
  b.box(0.06, 0.06, len, (x1 + x2) / 2, y + 1.05, (z1 + z2) / 2, C.steel, {
    ry: Math.atan2(x2 - x1, z2 - z1),
    collide: false,
  });
}

/** Steps from ground level up to `top`, along +z. */
function stairs(b: LevelBuilder, x: number, z: number, top: number, w = 2.2, steps = 9) {
  const g = b.groundY(x, z);
  const rise = (top - g) / steps;
  for (let i = 0; i < steps; i++) {
    b.box(w, rise * (i + 1), 1.1, x, g, z + i * 1.0, C.steel, {
      collide: true,
      mat: 'metal',
      tag: 'stairs',
    });
  }
}

/* ------------------------------------------------------------------ */
/* 1. TIDE RIG - Rust oil rig x BF6 naval assault x Minecraft platform */
/* ------------------------------------------------------------------ */

const buildTideRig: LandmarkBuilder = (b, m) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);
  const deck = g + 7;
  const upper = deck + 4;

  // Pylons down to the ground, braced like a real rig.
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
    const px = x + sx * R * 0.42;
    const pz = z + sz * R * 0.36;
    const lg = b.groundY(px, pz);
    b.cyl(0.45, 0.65, deck - lg, 6, px, lg, pz, C.steel, {
      collide: true,
      mat: 'metal',
      tag: 'rig-leg',
    });
    b.cyl(0.9, 1.1, 0.6, 8, px, lg, pz, C.concrete, { collide: false });
  }
  for (const yy of [deck - 4.5, deck - 1.5]) {
    b.box(R * 0.9, 0.18, 0.18, x, yy, z - R * 0.36, C.rust, { collide: false });
    b.box(R * 0.9, 0.18, 0.18, x, yy, z + R * 0.36, C.rust, { collide: false });
    b.box(0.18, 0.18, R * 0.8, x - R * 0.42, yy, z, C.rust, { collide: false });
    b.box(0.18, 0.18, R * 0.8, x + R * 0.42, yy, z, C.rust, { collide: false });
  }

  // Main deck and the smaller upper deck.
  b.box(R * 1.15, 0.6, R * 1.0, x, deck, z, C.plate, {
    collide: true,
    mat: 'metal',
    tag: 'rig-deck',
  });
  b.box(R * 0.72, 0.5, R * 0.62, x - R * 0.1, upper, z + R * 0.12, C.steel, {
    collide: true,
    mat: 'metal',
    tag: 'rig-deck',
  });
  railing(b, x - R * 0.5, z - R * 0.44, x + R * 0.5, z - R * 0.44, deck + 0.6);
  railing(b, x + R * 0.5, z - R * 0.44, x + R * 0.5, z + R * 0.44, deck + 0.6);
  railing(b, x - R * 0.5, z + R * 0.44, x - R * 0.5, z - R * 0.44, deck + 0.6);

  // Derrick: a lattice over the wellhead.
  frame(b, x - R * 0.2, z - R * 0.15, 2.0, 13, C.steel);
  for (let i = 0; i < 4; i++) {
    const s = 2.0 - i * 0.4;
    b.box(s * 2, 0.14, 0.14, x - R * 0.2, deck + 3 + i * 2.6, z - R * 0.15 - s, C.steel, { collide: false });
    b.box(s * 2, 0.14, 0.14, x - R * 0.2, deck + 3 + i * 2.6, z - R * 0.15 + s, C.steel, { collide: false });
  }
  b.cyl(0.3, 0.3, 5, 8, x - R * 0.2, deck + 1, z - R * 0.15, C.rust, { collide: false });
  b.cyl(1.1, 1.1, 0.5, 8, x - R * 0.2, deck + 11.5, z - R * 0.15, C.hazard, { collide: false });

  // Helipad on the upper deck.
  b.cyl(4.0, 4.0, 0.35, 12, x + R * 0.15, upper, z + R * 0.2, C.steel, {
    collide: true,
    mat: 'metal',
    tag: 'helipad',
  });
  b.cyl(4.2, 4.2, 0.1, 12, x + R * 0.15, upper + 0.35, z + R * 0.2, C.paint, { collide: false });
  b.box(1.0, 0.1, 3.0, x + R * 0.15, upper + 0.45, z + R * 0.2, C.hazard, { collide: false });

  // Containers and pipe runs on the deck.
  b.box(6.0, 2.5, 2.4, x + R * 0.18, deck + 0.6, z - R * 0.25, C.military, { collide: true, mat: 'metal', tag: 'container' });
  b.box(6.0, 2.5, 2.4, x + R * 0.18, deck + 3.1, z - R * 0.25, C.rust, { collide: true, mat: 'metal', tag: 'container' });
  b.box(5.0, 2.4, 2.4, x - R * 0.3, deck + 0.6, z + R * 0.3, C.plate, { collide: true, mat: 'metal', tag: 'container' });
  for (const dz of [-1.2, 1.2]) {
    b.cyl(0.22, 0.22, R * 0.9, 8, x, deck + 1.0, z + dz, C.rust, { rz: Math.PI / 2, collide: false });
  }
  b.barrel(x + R * 0.3, z + R * 0.3, C.hazardHex, deck - b.groundY(x + R * 0.3, z + R * 0.3) + 0.6);
  b.barrel(x + R * 0.34, z + R * 0.36, C.amberHex, deck - b.groundY(x + R * 0.34, z + R * 0.36) + 0.6);

  // The one way up: a stair tower on the landward side.
  stairs(b, x + R * 0.62, z - R * 0.2, deck);
  railing(b, x + R * 0.4, z - R * 0.25, x + R * 0.4, z + R * 0.3, deck + 0.6, 3);
  b.sign(['TIDE RIG', 'NO TRESPASS'], x + R * 0.62, g + 2.6, z + 4, Math.PI, 2.6, 1.1, {
    bg: '#1b2a2e',
    fg: '#e0a24a',
  });
  b.crate(x - R * 0.15, z + R * 0.38, 1.0, 0.4);
};

/* ------------------------------------------------------------------ */
/* 2. CRASH SPIRAL - CoD crash site x Minecraft crater x Rust loot      */
/* ------------------------------------------------------------------ */

const buildCrashSite: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Crater rim: broken rock thrown outward.
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + rng() * 0.18;
    const r = R * (0.68 + rng() * 0.22);
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    const lg = b.groundY(px, pz);
    b.cyl(0.8 + rng() * 1.2, 1.4 + rng() * 1.4, 1.0 + rng() * 1.8, 5, px, lg - 0.3, pz, i % 3 ? C.concreteDark : C.rust, {
      collide: i % 2 === 0,
      mat: 'concrete',
      tag: 'crater',
      ry: rng() * 3,
    });
  }

  // The fuselage: a long tilted cylinder with a black doorway.
  b.cyl(2.0, 2.5, 13, 8, x, g + 0.7, z, C.plate, {
    rx: Math.PI / 2,
    collide: true,
    mat: 'metal',
    tag: 'fuselage',
  });
  b.box(2.4, 2.4, 0.3, x + 1.5, g + 0.9, z + 1.0, 'black', { collide: false });
  b.box(1.0, 1.8, 1.4, x - 1.6, g + 1.2, z - 2.0, 'black', { collide: false });
  // Tail fin and a snapped wing.
  b.box(0.4, 4.0, 2.6, x + 0.2, g + 1.4, z - 6.8, C.plate, { rz: 0.42, collide: true, mat: 'metal', tag: 'tail' });
  b.box(11, 0.28, 3.2, x - 4.2, g + 0.8, z + 3.2, C.plate, { rz: 0.14, ry: 0.35, collide: true, mat: 'metal', tag: 'wing' });
  b.box(3.0, 0.5, 1.8, x - 8.6, g + 1.4, z + 4.6, C.steel, { rx: 0.3, collide: false });
  // Engine nacelle half-buried.
  b.cyl(1.1, 1.2, 2.6, 8, x + 5.2, g - 0.2, z + 3.4, C.steel, { rx: Math.PI / 2, collide: true, mat: 'metal', tag: 'engine' });
  b.cyl(0.6, 0.6, 0.2, 8, x + 5.2, g + 0.0, z + 4.7, 'black', { rx: Math.PI / 2, collide: false });

  // Torn cargo: pallets, strapped crates and scattered debris.
  for (let i = 0; i < 4; i++) {
    const a = rng() * Math.PI * 2;
    const d = R * (0.25 + rng() * 0.4);
    b.crate(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.8 + rng() * 0.5, rng() * 3);
  }
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2;
    const d = R * (0.2 + rng() * 0.55);
    const px = x + Math.cos(a) * d;
    const pz = z + Math.sin(a) * d;
    b.box(0.6 + rng() * 1.4, 0.12, 0.4 + rng(), px, b.groundY(px, pz) + 0.1, pz, i % 3 ? C.rust : C.steel, {
      rx: rng() * 0.4,
      ry: rng() * 3,
      collide: false,
    });
  }
  b.sign(['CRASH SPIRAL', 'CARGO 9'], x + R * 0.45, g + 2.2, z + R * 0.55, Math.PI * 0.8, 2.4, 1.0, {
    bg: '#2a2118',
    fg: '#e8c07a',
  });
};

/* ------------------------------------------------------------------ */
/* 3. SALT MINE - Minecraft mineshaft x Rust mining x CoD bunker        */
/* ------------------------------------------------------------------ */

const buildSaltMine: LandmarkBuilder = (b, m) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);
  const mouthZ = z + R * 0.55;

  // Rock face the adit is cut into.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 0.9 + Math.PI * 0.05;
    const px = x + Math.cos(a) * R * 0.55;
    const pz = z - Math.sin(a) * R * 0.25;
    b.cyl(2.0, 3.0, 5 + (i % 3) * 2, 6, px, b.groundY(px, pz) - 0.6, pz, C.concreteDark, {
      collide: true,
      mat: 'concrete',
      tag: 'rock',
    });
  }

  // Portal: two frame posts, a lintel and a black throat.
  b.box(1.2, 4.2, 1.4, x - 2.6, g, mouthZ, C.concrete, { collide: true, mat: 'concrete', tag: 'portal' });
  b.box(1.2, 4.2, 1.4, x + 2.6, g, mouthZ, C.concrete, { collide: true, mat: 'concrete', tag: 'portal' });
  b.box(6.4, 1.0, 1.6, x, g + 4.2, mouthZ, C.concrete, { collide: false });
  b.box(4.0, 3.6, 0.3, x, g, mouthZ - 0.2, 'black', { collide: false });
  b.sign(['SALT MINE', 'KEEP OUT'], x, g + 4.8, mouthZ + 0.8, 0, 2.6, 0.9, { bg: '#2b2419', fg: '#e9d9a8' });

  // The gallery: walls and a roof you can walk under.
  const len = R * 1.25;
  for (let i = 0; i < 7; i++) {
    const pz = mouthZ - 1.5 - i * 2.8;
    b.box(0.5, 3.2, 3.0, x - 2.2, g, pz, C.timber, { collide: true, mat: 'wood', tag: 'gallery' });
    b.box(0.5, 3.2, 3.0, x + 2.2, g, pz, C.timber, { collide: true, mat: 'wood', tag: 'gallery' });
    b.box(5.0, 0.4, 3.0, x, g + 3.2, pz, C.timber, { collide: false });
    b.box(0.3, 3.4, 0.3, x - 1.8, g, pz + 1.4, C.timber, { collide: false, ry: 0.1 });
    b.box(0.3, 3.4, 0.3, x + 1.8, g, pz + 1.4, C.timber, { collide: false, ry: -0.1 });
    if (i % 2 === 0) b.box(4.4, 0.16, 0.16, x, g + 2.9, pz + 0.6, C.rust, { collide: false });
  }
  b.box(5.4, 0.5, len, x, g + 3.4, mouthZ - len / 2 - 1.5, C.concreteDark, { collide: false });

  // Ore cart on rails, winch house and the ore store at the dark end.
  b.box(1.6, 1.0, 2.4, x + 0.8, g + 0.4, mouthZ - 5.5, C.rust, { collide: true, mat: 'metal', tag: 'cart' });
  for (const dzz of [-0.8, 0.8]) {
    b.cyl(0.4, 0.4, 0.2, 8, x + 0.0, g + 0.2, mouthZ - 5.5 + dzz, 'black', { rz: Math.PI / 2, collide: false });
    b.cyl(0.4, 0.4, 0.2, 8, x + 1.6, g + 0.2, mouthZ - 5.5 + dzz, 'black', { rz: Math.PI / 2, collide: false });
  }
  for (let i = 0; i < 2; i++) b.box(0.2, 0.16, len * 0.5, x + 0.5 + i * 0.9, g + 0.05, mouthZ - 5.5, C.steel, { collide: false });

  b.box(6, 3.2, 5, x - R * 0.55, g, z + R * 0.1, C.concrete, { collide: true, mat: 'concrete', tag: 'winch' });
  b.box(6.6, 0.3, 5.6, x - R * 0.55, g + 3.2, z + R * 0.1, C.rust, { collide: false });
  b.cyl(0.5, 0.5, 4.5, 8, x - R * 0.55, g + 0.5, z + R * 0.1, C.steel, { rz: Math.PI / 2, collide: false });
  b.box(2.4, 1.6, 1.4, x - R * 0.2, g, z - R * 0.45, C.steel, { collide: true, mat: 'metal', tag: 'generator' });
  b.crate(x - 1.5, mouthZ - len + 2.5, 1.2, 0.3);
  b.crate(x + 1.4, mouthZ - len + 3.2, 1.0, 1.1);
  b.barrel(x - 2.2, mouthZ - len + 1.8, C.hazardHex);
};

/* ------------------------------------------------------------------ */
/* 4. SIGNAL GARDEN - CoD zombies antennas x Rust dish x Minecraft hut  */
/* ------------------------------------------------------------------ */

const buildSignalGarden: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // A field of leaning masts of different heights.
  const masts = [
    [-0.55, 0.2, 15],
    [-0.1, -0.55, 11],
    [0.5, -0.2, 17],
    [0.35, 0.5, 9],
    [-0.4, -0.35, 13],
  ] as const;
  for (const [ox, oz, h] of masts) {
    const px = x + ox * R;
    const pz = z + oz * R;
    const lg = b.groundY(px, pz);
    b.cyl(0.14, 0.26, h, 6, px, lg, pz, C.steel, {
      rz: (rng() - 0.5) * 0.16,
      rx: (rng() - 0.5) * 0.16,
      collide: true,
      mat: 'metal',
      tag: 'mast',
    });
    for (let i = 1; i <= 3; i++) {
      b.box(2.2 - i * 0.4, 0.1, 0.1, px, lg + i * (h / 4), pz, C.steel, { collide: false });
    }
    b.box(0.08, 0.08, 6, px, lg + h * 0.8, pz, 'black', {
      ry: rng() * Math.PI,
      collide: false,
    });
  }

  // The dish on its pedestal.
  b.cyl(1.0, 1.4, 2.2, 8, x + R * 0.1, g, z + R * 0.1, C.steel, { collide: true, mat: 'metal', tag: 'pedestal' });
  b.cyl(4.2, 0.6, 1.8, 14, x + R * 0.1, g + 2.2, z + R * 0.1, C.paint, { open: true, rz: 0.65, collide: false });
  b.cyl(0.12, 0.12, 2.6, 6, x + R * 0.1, g + 3.0, z + R * 0.1, C.steel, { rz: 0.65, collide: false });

  // Equipment hut with a roof you can stand on.
  const hx = x - R * 0.4;
  const hz = z + R * 0.4;
  const hg = b.groundY(hx, hz);
  b.box(6, 2.8, 4.5, hx, hg, hz, C.concrete, { collide: true, mat: 'concrete', tag: 'hut' });
  b.box(6.6, 0.25, 5.1, hx, hg + 2.8, hz, C.plate, { collide: true, mat: 'metal', tag: 'hut-roof' });
  b.box(1.2, 2.1, 0.1, hx, hg, hz + 2.25, 'black', { collide: false });
  b.box(1.4, 0.9, 0.08, hx + 1.6, hg + 1.4, hz + 2.26, C.glass, { collide: false });

  // Cable trench and the buried hatch bunker.
  for (let i = 0; i < 8; i++) {
    b.box(0.5, 0.25, 2.4, x - R * 0.5 + i * 2.6, g + 0.05, z - R * 0.25, C.rubber, { collide: false });
  }
  b.box(4.2, 0.5, 3.4, x + R * 0.35, g, z - R * 0.45, C.concreteDark, { collide: true, mat: 'concrete', tag: 'hatch' });
  b.box(2.2, 0.2, 1.8, x + R * 0.35, g + 0.5, z - R * 0.45, C.steel, { collide: false });
  b.box(1.8, 1.4, 0.2, x + R * 0.35, g + 0.5, z - R * 0.45 + 1.5, 'black', { collide: false });

  // Perimeter fence posts and wire.
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    b.box(0.1, 1.6, 0.1, x + Math.cos(a) * R * 0.92, b.groundY(x + Math.cos(a) * R * 0.92, z + Math.sin(a) * R * 0.92), z + Math.sin(a) * R * 0.92, C.steel, { collide: false });
  }
  b.sign(['SIGNAL GARDEN', 'ARRAY 4'], x + R * 0.35, g + 1.6, z + R * 0.55, Math.PI, 2.4, 0.9, { bg: '#14201c', fg: '#9fd8b0' });
};

/* ------------------------------------------------------------------ */
/* 5. QUARRY FORT - Rust quarry x BF6 fortification x Minecraft terraces*/
/* ------------------------------------------------------------------ */

const buildQuarryFort: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Three terraced retaining rings with ramp gaps, so the bowl is walkable.
  for (let ring = 0; ring < 3; ring++) {
    const r = R * (0.86 - ring * 0.23);
    const h = 2.0;
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      if (i % 5 === 0) continue; // ramp gap
      const a = (i / segs) * Math.PI * 2;
      const segLen = ((2 * Math.PI * r) / segs) * 0.92;
      b.box(1.3, h, segLen, x + Math.cos(a) * r, g + ring * 1.2, z + Math.sin(a) * r, ring % 2 ? C.concrete : C.concreteDark, {
        ry: -a,
        collide: true,
        mat: 'concrete',
        tag: 'terrace',
      });
      b.box(1.5, 0.18, segLen, x + Math.cos(a) * r, g + ring * 1.2 + h, z + Math.sin(a) * r, C.rust, { ry: -a, collide: false });
    }
  }
  // Ramps down the terraces.
  for (let ring = 0; ring < 4; ring++) {
    b.box(3.4, 0.5, 8, x + R * 0.86, g + ring * 1.0, z - 2, C.hazard, { rx: -0.2, collide: true, mat: 'metal', tag: 'ramp' });
  }

  // Crane over the pit.
  const cx = x + R * 0.55;
  const cz = z + R * 0.45;
  const cg = b.groundY(cx, cz);
  frame(b, cx, cz, 1.6, 11, C.steel);
  b.box(0.3, 0.3, 14, cx, cg + 10.5, cz, C.hazard, { ry: -0.6, collide: false });
  b.box(0.14, 7, 0.14, cx + 5, cg + 4, cz - 3, 'black', { collide: false });
  b.box(1.2, 1.0, 1.2, cx + 5, cg + 3.1, cz - 3, C.rust, { collide: false });

  // Hopper and conveyor.
  b.cyl(3.0, 0.7, 3.4, 10, x - R * 0.5, g + 1.2, z - R * 0.3, C.rust, { open: true, collide: false });
  b.box(1.6, 0.35, 12, x - R * 0.45, g + 1.8, z - R * 0.5, C.steel, { rx: -0.22, collide: true, mat: 'metal', tag: 'conveyor' });
  for (let i = -2; i <= 2; i++) b.box(0.18, 2.4, 0.18, x - R * 0.45, g, z - R * 0.5 + i * 2.2, C.steel, { collide: false });

  // Guard tower, barriers and the ore piles.
  b.tower(x - R * 0.6, z + R * 0.5, 5.6);
  for (let i = 0; i < 4; i++) b.jerseyBarrier(x - 6 + i * 4.5, z + R * 0.9, 0.1);
  for (let i = 0; i < 6; i++) {
    const a = rng() * Math.PI * 2;
    const d = rng() * R * 0.5;
    const px = x + Math.cos(a) * d;
    const pz = z + Math.sin(a) * d;
    b.cyl(1.4, 2.0, 1.2 + rng() * 1.6, 6, px, b.groundY(px, pz), pz, i % 2 ? C.concreteDark : C.rust, { collide: false, ry: rng() * 3 });
  }
  b.container(x + R * 0.35, z - R * 0.6, 0.4, 0, 'rust');
  b.sign(['QUARRY FORT', 'NO ENTRY'], x, g + 2.4, z + R * 0.8, Math.PI, 2.8, 1.0, { bg: '#241f18', fg: '#d9a45a' });
};

export const BUILDERS_A: Partial<Record<string, LandmarkBuilder>> = {
  'tide-rig': buildTideRig,
  'crash-site': buildCrashSite,
  'salt-mine': buildSaltMine,
  'signal-garden': buildSignalGarden,
  'quarry-fort': buildQuarryFort,
};
