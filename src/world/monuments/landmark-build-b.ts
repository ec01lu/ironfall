/**
 * Landmark footprints, part B: graveyard ferry, firewatch nest, sawmill,
 * submarine pen, dead eye observatory.
 */
import type { LevelBuilder } from '../outpost';
import type { LandmarkBuilder } from './landmarks';
import { LANDMARK_COLORS as C } from './landmark-style';

/* ------------------------------------------------------------------ */
/* 6. GRAVEYARD FERRY - Rust cargo x CoD shipwreck x BF breakthrough     */
/* ------------------------------------------------------------------ */

const buildGraveFerry: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Hull, beached and listing.
  b.box(20, 3.6, 7.5, x, g + 0.6, z - R * 0.1, C.plate, {
    rz: 0.07,
    collide: true,
    mat: 'metal',
    tag: 'hull',
  });
  b.box(16, 2.6, 6.4, x - 2, g + 4.0, z - R * 0.1, C.rust, { rz: 0.05, collide: true, mat: 'metal', tag: 'hull' });
  b.box(5.5, 3.4, 5.0, x + 6.5, g + 1.2, z - R * 0.1, C.plate, { ry: 0.18, collide: true, mat: 'metal', tag: 'bow' });
  b.cyl(3.9, 2.2, 5.0, 8, x + 9.2, g + 1.0, z - R * 0.1, C.plate, { rz: Math.PI / 2, collide: false });

  // Car deck: a stepped ramp up to the deck and a row of burnt cars.
  for (let i = 0; i < 6; i++) {
    b.box(12, 0.35, 2.4, x - 1, g + 0.9 + i * 0.55, z + 4.2 - i * 1.1, C.steel, { collide: true, mat: 'metal', tag: 'deck' });
  }
  for (let i = 0; i < 5; i++) {
    const px = x - 5 + i * 3.0;
    const pz = z + 3.4;
    b.box(1.6, 0.7, 3.2, px, g + 1.1, pz, i % 2 ? C.rust : C.steel, { ry: rng() * 0.4, collide: true, mat: 'metal', tag: 'car' });
    b.box(1.4, 0.5, 1.7, px, g + 1.8, pz, 'black', { collide: false });
  }

  // The bridge, above it all.
  const bg = g + 6.8;
  b.box(6.5, 3.0, 4.0, x - 5, bg, z - R * 0.1, C.paint, { collide: true, mat: 'metal', tag: 'bridge' });
  b.box(6.0, 1.0, 0.12, x - 5, bg + 1.8, z + 1.9, C.glass, { collide: false });
  b.box(0.12, 1.0, 3.6, x - 1.8, bg + 1.8, z - R * 0.1, C.glass, { collide: false });
  b.box(7.0, 0.3, 4.5, x - 5, bg + 3.0, z - R * 0.1, C.rust, { collide: false });
  b.cyl(0.8, 1.0, 2.2, 8, x - 5, bg + 3.2, z - R * 0.1, C.steel, { collide: false });
  for (let i = 0; i < 8; i++) b.box(0.12, 1.1, 0.12, x - 8 + i * 1.1, bg + 3.1, z + 1.4, C.steel, { collide: false });

  // Spilled containers on the sand and a pier stub.
  b.container(x + R * 0.55, z + R * 0.45, 0.7, 0, 'rust');
  b.container(x + R * 0.55, z + R * 0.45, 0.7, 1, 'tan');
  b.container(x - R * 0.6, z + R * 0.3, 1.4, 0, 'green');
  for (let i = 0; i < 7; i++) {
    b.box(2.4, 0.25, 1.6, x - 10, g + 0.2, z - 6 + i * 1.7, C.timber, { collide: true, mat: 'wood', tag: 'pier' });
  }
  for (let i = 0; i < 4; i++) {
    b.box(0.25, 2.4, 0.25, x - 10 + (i % 2 ? 1 : -1), g - 0.8, z - 6 + i * 3.4, C.timber, { collide: false });
  }
  b.wreck(x + R * 0.2, z + R * 0.6, 1.2);
  b.sign(['GRAVEYARD FERRY', 'M.V. HESPER'], x - 5, g + 3.2, z + R * 0.7, Math.PI, 3.0, 1.0, {
    bg: '#20262a',
    fg: '#cfd8d2',
  });
};

/* ------------------------------------------------------------------ */
/* 7. FIREWATCH NEST - Minecraft towers x CoD sniper nest x Rust light  */
/* ------------------------------------------------------------------ */

const buildFirewatch: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);
  const deck = g + 7;

  const towers = [
    [x - R * 0.5, z - R * 0.35, 7],
    [x + R * 0.5, z - R * 0.25, 9],
    [x + R * 0.05, z + R * 0.55, 8],
  ] as const;
  for (const [tx, tz, th] of towers) {
    b.tower(tx, tz, th);
    // Extra timber skirt around the steel legs.
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const px = tx + sx * 2.1;
      const pz = tz + sz * 2.1;
      b.box(0.18, th, 0.18, px, b.groundY(px, pz), pz, C.timber, { collide: false });
    }
    b.cyl(0.6, 0.6, 1.4, 8, tx - 1.6, deck + 0.2, tz - 1.6, C.rust, { collide: false });
  }

  // Plank bridges between the towers, with rails and a gap in the middle.
  const link = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const ry = Math.atan2(x2 - x1, z2 - z1);
    b.box(1.7, 0.22, len, (x1 + x2) / 2, deck, (z1 + z2) / 2, C.timber, {
      ry,
      collide: true,
      mat: 'wood',
      tag: 'bridge',
    });
    for (const side of [-1, 1]) {
      b.box(0.08, 0.9, len, (x1 + x2) / 2 + Math.cos(ry) * side * 0.8, deck + 0.22, (z1 + z2) / 2 - Math.sin(ry) * side * 0.8, C.timber, {
        ry,
        collide: false,
      });
    }
    for (let i = 1; i < 6; i++) {
      const t = i / 6;
      b.box(0.14, 1.0, 0.14, x1 + (x2 - x1) * t, deck + 0.2, z1 + (z2 - z1) * t, C.timber, { collide: false });
    }
  };
  link(towers[0][0], towers[0][1], towers[1][0], towers[1][1]);
  link(towers[1][0], towers[1][1], towers[2][0], towers[2][1]);
  link(towers[2][0], towers[2][1], towers[0][0], towers[0][1]);

  // Ranger cabin and water tank at the base.
  const cx = x - R * 0.5;
  const cz = z + R * 0.5;
  const cg = b.groundY(cx, cz);
  b.box(6.5, 3.0, 4.5, cx, cg, cz, C.timber, { collide: true, mat: 'wood', tag: 'cabin' });
  b.box(7.2, 0.25, 5.2, cx, cg + 3.0, cz, C.rust, { collide: false });
  b.box(1.3, 2.1, 0.1, cx, cg, cz + 2.25, 'black', { collide: false });
  b.cyl(1.6, 1.6, 2.8, 10, cx + 5, cg, cz - 2, C.steel, { collide: true, mat: 'metal', tag: 'tank' });
  b.cyl(0.1, 0.1, 4.5, 6, cx + 5, cg, cz - 2, C.rust, { collide: false });
  b.crate(cx + 2.5, cz + 3.0, 0.9, 0.5);

  // Rock foundation and a scatter of pines worth calling the nest.
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    const d = R * (0.7 + rng() * 0.25);
    const px = x + Math.cos(a) * d;
    const pz = z + Math.sin(a) * d;
    b.cyl(0.8 + rng(), 1.4 + rng(), 1.0 + rng() * 1.4, 6, px, b.groundY(px, pz), pz, C.concreteDark, { collide: true, mat: 'concrete', tag: 'rock' });
  }
  b.sign(['FIREWATCH', 'NEST 3'], x, g + 1.8, z + R * 0.8, Math.PI, 2.2, 0.8, { bg: '#1f2a1c', fg: '#d8c48a' });
};

/* ------------------------------------------------------------------ */
/* 8. SAWMILL - Rust lumber x Minecraft workshop x CoD zombies trap     */
/* ------------------------------------------------------------------ */

const buildSawmill: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Open saw shed: posts, a pitched roof and a long bench.
  const sx = x - R * 0.2;
  const sz = z - R * 0.1;
  const sg = b.groundY(sx, sz);
  for (const [ox, oz] of [[-5, -4], [5, -4], [5, 4], [-5, 4]] as const) {
    b.box(0.3, 5.2, 0.3, sx + ox, sg, sz + oz, C.timber, { collide: true, mat: 'wood', tag: 'post' });
  }
  b.box(12, 0.3, 9.5, sx, sg + 5.2, sz, C.rust, { rx: 0.08, collide: false });
  b.box(10, 1.0, 1.2, sx, sg + 0.9, sz, C.timber, { collide: true, mat: 'wood', tag: 'bench' });

  // The blade: a vertical disc on an axle, teeth around the rim.
  b.cyl(2.5, 2.5, 0.16, 18, sx, sg + 1.9, sz, C.steel, { rx: Math.PI / 2, collide: true, mat: 'metal', tag: 'blade' });
  b.cyl(0.3, 0.3, 3.0, 8, sx, sg + 1.9, sz - 1.4, C.rust, { rx: Math.PI / 2, collide: false });
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    b.box(0.5, 0.28, 0.1, sx + Math.cos(a) * 2.62, sg + 1.9 + Math.sin(a) * 2.62, sz + 0.1, C.steel, {
      rz: a,
      collide: false,
    });
  }

  // Log piles and the chute running uphill.
  for (let pile = 0; pile < 2; pile++) {
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4 - row; i++) {
        const px = x + R * 0.35 + row * 0.9 + i * 1.9;
        const pz = z + R * 0.2 + pile * 4.2;
        b.cyl(0.55, 0.55, 7, 8, px, b.groundY(px, pz) + row * 1.0, pz, C.timber, {
          rx: Math.PI / 2,
          collide: true,
          mat: 'wood',
          tag: 'logs',
        });
      }
    }
  }
  b.box(2.2, 0.3, 14, x + R * 0.15, g + 1.2, z + R * 0.55, C.timber, { rx: -0.32, collide: true, mat: 'wood', tag: 'chute' });
  for (const side of [-1, 1]) {
    b.box(0.12, 0.8, 14, x + R * 0.15 + side * 1.0, g + 1.4, z + R * 0.55, C.timber, { rx: -0.32, collide: false });
  }

  // Mill pond and water wheel.
  b.cyl(4.0, 4.0, 0.5, 14, x - R * 0.6, g - 0.1, z + R * 0.45, C.glass, { open: true, collide: false });
  b.cyl(2.4, 2.4, 0.6, 12, x - R * 0.6, g + 1.4, z + R * 0.45, C.timber, { rz: Math.PI / 2, collide: false });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.box(0.12, 4.4, 0.12, x - R * 0.6, g + 1.4 + Math.sin(a) * 2.1, z + R * 0.45 + Math.cos(a) * 2.1, C.timber, { rz: a, collide: false });
  }

  // Lumber stack maze and the kiln.
  for (let i = 0; i < 5; i++) {
    b.box(4.0, 0.8 + (i % 3) * 0.5, 1.1, x + R * 0.5 - i * 2.2, g, z - R * 0.45 + (i % 2) * 1.6, C.timber, { collide: true, mat: 'wood', tag: 'lumber' });
  }
  b.cyl(2.2, 2.4, 4.4, 10, x + R * 0.55, g, z + R * 0.0, C.concrete, { collide: true, mat: 'concrete', tag: 'kiln' });
  b.box(1.2, 1.6, 0.2, x + R * 0.55, g, z + R * 0.0 + 2.4, 'black', { collide: false });
  b.crate(x - 2, z + R * 0.4, 1.1, rng() * 3);
  b.sign(['SAWMILL', 'MILL 7'], x, g + 2.0, z + R * 0.8, Math.PI, 2.4, 0.9, { bg: '#241d14', fg: '#e0c48a' });
};

/* ------------------------------------------------------------------ */
/* 9. SUB PEN - BF6 submarine base x CoD bunker x Minecraft stronghold  */
/* ------------------------------------------------------------------ */

const buildSubPen: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);
  const back = z - R * 0.55;

  // Concrete pen: back wall, two thick side walls and a stepped arch roof.
  b.box(24, 9.0, 1.6, x, g, back, C.concrete, { collide: true, mat: 'concrete', tag: 'pen' });
  for (const side of [-1, 1]) {
    b.box(1.6, 9.0, 18, x + side * 11.2, g, back + 9, C.concrete, { collide: true, mat: 'concrete', tag: 'pen' });
  }
  const arch: [number, number, number][] = [
    [24, 6.0, 0.5],
    [20, 6.7, 0.5],
    [15, 7.4, 0.5],
    [9, 8.1, 0.5],
    [3, 8.8, 0.5],
  ];
  for (const [w, y, t] of arch) {
    b.box(w, t, 18, x, g + y, back + 9, C.concrete, { collide: true, mat: 'concrete', tag: 'roof' });
  }
  b.box(26, 0.6, 20, x, g + 9.2, back + 9, C.concreteDark, { collide: true, mat: 'concrete', tag: 'roof' });

  // The submarine on blocks.
  b.cyl(2.2, 2.6, 15, 10, x, g + 1.8, back + 9, C.steel, {
    rx: Math.PI / 2,
    collide: true,
    mat: 'metal',
    tag: 'sub',
  });
  b.box(2.4, 2.0, 4.0, x, g + 3.6, back + 8, C.steel, { collide: true, mat: 'metal', tag: 'sub' });
  b.cyl(0.18, 0.22, 4.0, 6, x, g + 5.4, back + 8, C.steel, { collide: false });
  b.cyl(0.9, 0.9, 0.3, 8, x, g + 4.4, back + 12.4, C.rubber, { rx: Math.PI / 2, collide: false });
  for (const [sx, sz] of [[-1, -4], [1, -4], [-1, 3], [1, 3]] as const) {
    b.box(1.2, 1.2, 1.6, x + sx * 2.2, g, back + 9 + sz, C.concreteDark, { collide: false });
  }

  // Torpedo racks and a gantry crane.
  for (const side of [-1, 1]) {
    b.box(0.8, 1.0, 8, x + side * 8.6, g, back + 12, C.rust, { collide: true, mat: 'metal', tag: 'rack' });
    for (let i = 0; i < 3; i++) {
      b.cyl(0.35, 0.35, 3.4, 8, x + side * 8.6, g + 1.0 + i * 0.7, back + 10 + i * 1.2, C.military, {
        rx: Math.PI / 2,
        collide: false,
      });
    }
  }
  frameCrane(b, x, back + 6, g);

  // Control room above the arch, and the office at the mouth.
  b.box(8, 3.2, 5, x - 5, g + 9.8, back + 9, C.concrete, { collide: true, mat: 'concrete', tag: 'control' });
  b.box(8.6, 0.3, 5.6, x - 5, g + 13.0, back + 9, C.rust, { collide: false });
  b.box(3.0, 0.9, 0.1, x - 5, g + 11.2, back + 11.6, C.glass, { collide: false });
  b.box(6, 3.0, 4, x + 8, g, back + 17, C.concreteDark, { collide: true, mat: 'concrete', tag: 'office' });
  b.box(1.4, 2.1, 0.1, x + 8, g, back + 19, 'black', { collide: false });
  for (let i = 0; i < 4; i++) b.barrel(x + 6 + i * 0.9, back + 15.5, i % 2 ? C.hazardHex : C.amberHex);
  b.container(x - R * 0.7, z + R * 0.6, 1.3, 0, 'green');
  b.sign(['SUB PEN', 'D-7'], x + 8, g + 3.4, back + 19.1, 0, 2.4, 0.9, { bg: '#1c2224', fg: '#c9d4cc' });
  b.crate(x - 3, back + 4, 1.2, rng() * 3);
};

/** Small gantry crane over the submarine. */
function frameCrane(b: LevelBuilder, x: number, z: number, g: number) {
  for (const side of [-1, 1]) {
    for (const dz of [-3, 3]) {
      b.box(0.25, 7, 0.25, x + side * 6, g, z + dz, C.steel, { collide: true, mat: 'metal', tag: 'gantry' });
    }
  }
  b.box(12.4, 0.4, 0.5, x, g + 7, z - 3, C.hazard, { collide: false });
  b.box(12.4, 0.4, 0.5, x, g + 7, z + 3, C.hazard, { collide: false });
  b.box(1.0, 0.6, 6.6, x, g + 7.2, z, C.rust, { collide: false });
  b.box(0.1, 4, 0.1, x, g + 3.3, z, 'black', { collide: false });
}

/* ------------------------------------------------------------------ */
/* 10. DEAD EYE - Rust telescope x CoD observatory x Minecraft dome     */
/* ------------------------------------------------------------------ */

const buildDeadEye: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Concrete drum and the stepped white dome with a slit.
  b.cyl(5.4, 6.0, 3.2, 16, x, g, z, C.concrete, { collide: true, mat: 'concrete', tag: 'drum' });
  b.cyl(5.6, 5.6, 0.5, 16, x, g + 3.2, z, C.concreteDark, { collide: true, mat: 'concrete', tag: 'drum' });
  const dome: [number, number][] = [
    [5.2, 0.9],
    [4.7, 0.9],
    [4.0, 0.8],
    [3.1, 0.7],
    [2.0, 0.6],
    [0.9, 0.5],
  ];
  let y = g + 3.7;
  for (const [r, h] of dome) {
    b.cyl(r, r, h, 16, x, y, z, C.paint, { open: true, collide: false });
    y += h;
  }
  // Slit: a dark opening on the seaward side of the dome.
  b.box(1.6, 4.6, 0.5, x, g + 4.0, z + 4.6, 'black', { collide: false });
  b.box(1.9, 0.25, 1.2, x, g + 8.4, z + 3.8, C.steel, { collide: false });

  // Telescope on its pier, tilted through the slit.
  b.cyl(1.1, 1.4, 2.2, 10, x, g + 3.7, z + 0.6, C.concrete, { collide: true, mat: 'concrete', tag: 'pier' });
  b.cyl(0.42, 0.55, 5.2, 10, x, g + 5.6, z + 1.0, C.steel, { rx: 0.85, collide: false });
  b.cyl(0.7, 0.7, 0.35, 10, x, g + 6.9, z + 3.2, C.hazard, { rx: 0.85, collide: false });

  // Control room, solar field and fence posts.
  const cx = x - R * 0.55;
  const cz = z + R * 0.45;
  const cg = b.groundY(cx, cz);
  b.box(7, 3.2, 5, cx, cg, cz, C.concrete, { collide: true, mat: 'concrete', tag: 'control' });
  b.box(7.6, 0.3, 5.6, cx, cg + 3.2, cz, C.rust, { collide: false });
  b.box(1.3, 2.2, 0.1, cx, cg, cz + 2.55, 'black', { collide: false });
  b.box(2.2, 0.1, 4, cx + 4.5, cg + 2.4, cz, C.glass, { rx: 0.25, collide: false });
  b.box(2.2, 0.1, 4, cx + 4.5, cg + 3.1, cz, C.glass, { rx: 0.25, collide: false });
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const px = x + Math.cos(a) * R * 0.92;
    const pz = z + Math.sin(a) * R * 0.92;
    b.box(0.1, 1.5, 0.1, px, b.groundY(px, pz), pz, C.steel, { collide: false });
  }
  for (let i = 0; i < 4; i++) {
    const px = x + R * 0.4 + (i % 2) * 2.2;
    const pz = z - R * 0.4 - Math.floor(i / 2) * 2.2;
    b.cyl(1.2, 1.6, 0.8, 6, px, b.groundY(px, pz), pz, C.concreteDark, { collide: true, mat: 'concrete', tag: 'rock' });
  }
  b.sign(['DEAD EYE', 'OBSERVATORY'], x, g + 1.8, z + R * 0.9, Math.PI, 3.0, 1.0, { bg: '#1d2328', fg: '#dbe4e6' });
  b.crate(x + 3.5, z + 6.0, 1.0, rng() * 3);
};

export const BUILDERS_B: Partial<Record<string, LandmarkBuilder>> = {
  'grave-ferry': buildGraveFerry,
  firewatch: buildFirewatch,
  sawmill: buildSawmill,
  'sub-pen': buildSubPen,
  'dead-eye': buildDeadEye,
};
