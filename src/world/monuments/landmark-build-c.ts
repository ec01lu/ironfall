/**
 * Landmark footprints, part C: the second wave - amber temple, wind orchard,
 * prison block, stilt village, ammo dump.
 */
import type { LevelBuilder } from '../outpost';
import type { LandmarkBuilder } from './landmarks';
import { LANDMARK_COLORS as C } from './landmark-style';

/* ------------------------------------------------------------------ */
/* 11. AMBER TEMPLE - Minecraft pyramid x CoD ritual chamber            */
/* ------------------------------------------------------------------ */

const buildAmberTemple: LandmarkBuilder = (b, m) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Base tier is a hollow ring so the chamber inside is real.
  const w = 26;
  const t = 1.4;
  const h = 3.4;
  b.box(w, h, t, x, g, z - w / 2, C.concrete as never, { collide: true, mat: 'concrete', tag: 'temple' });
  b.box(w, h, t, x, g, z + w / 2, C.concrete as never, { collide: true, mat: 'concrete', tag: 'temple' });
  b.box(t, h, 8.6, x - w / 2, g, z, C.concrete as never, { collide: true, mat: 'concrete', tag: 'temple' });
  b.box(t, h, 8.6, x + w / 2, g, z, C.concrete as never, { collide: true, mat: 'concrete', tag: 'temple' });
  b.box(10, h, t, x, g, z + w / 2, C.concrete as never, { collide: true, mat: 'concrete', tag: 'temple' });
  b.box(w + 1, 0.5, w + 1, x, g + h, z, C.concreteDark as never, { collide: true, mat: 'concrete', tag: 'temple' });

  // Upper tiers, stepped and shrinking.
  for (let i = 1; i <= 4; i++) {
    const s = w - i * 4.4;
    b.box(s, 2.2, s, x, g + h + (i - 1) * 2.2, z, i % 2 ? C.concrete as never : C.concreteDark as never, {
      collide: true,
      mat: 'concrete',
      tag: 'temple',
    });
  }
  // Stairs up all four faces.
  for (let i = 0; i < 6; i++) {
    for (const side of [0, 1, 2, 3]) {
      const a = (side / 4) * Math.PI * 2;
      const px = x + Math.cos(a) * (w / 2 + 1 - i * 0.9);
      const pz = z + Math.sin(a) * (w / 2 + 1 - i * 0.9);
      b.box(3.0, 0.55 * (i + 1), 1.2, px, g, pz, C.concrete as never, { ry: -a, collide: true, mat: 'concrete', tag: 'stairs' });
    }
  }

  // False entrance (south): a real corridor that dead-ends.
  b.box(4.0, 2.6, 0.4, x, g, z + w / 2 + 0.1, 'black' as never, { collide: false });
  b.box(1.0, 2.6, 4.0, x - 1.5, g, z + w / 2 - 1.6, C.concrete as never, { collide: true, mat: 'concrete', tag: 'false' });
  b.box(1.0, 2.6, 4.0, x + 1.5, g, z + w / 2 - 1.6, C.concrete as never, { collide: true, mat: 'concrete', tag: 'false' });
  b.box(4.0, 0.4, 4.0, x, g + 2.6, z + w / 2 - 1.6, C.concrete as never, { collide: false });
  b.box(4.4, 2.6, 0.6, x, g, z + w / 2 - 3.8, C.concreteDark as never, { collide: true, mat: 'concrete', tag: 'false' });

  // The real way in: a side stair down the east face into the chamber.
  b.box(2.6, 2.8, 0.4, x + w / 2 + 0.1, g, z + 1.4, 'black' as never, { collide: false });
  b.box(5.0, 0.4, 3.0, x + w / 2 - 2.4, g + 2.8, z + 1.4, C.concreteDark as never, { collide: false });

  // Chamber: pillars, amber, central altar.
  for (const [ox, oz] of [[-6, -6], [6, -6], [6, 6], [-6, 6]] as const) {
    b.box(1.0, 3.4, 1.0, x + ox, g, z + oz, C.concreteDark as never, { collide: true, mat: 'concrete', tag: 'pillar' });
    b.cyl(0.45, 0.45, 1.2, 6, x + ox, g + 3.4, z + oz, C.glow as never, { collide: false });
  }
  b.box(3.0, 1.0, 2.0, x, g, z, C.concrete as never, { collide: true, mat: 'concrete', tag: 'altar' });
  b.box(1.2, 1.4, 1.2, x, g + 1.0, z, C.rust, { collide: false });
  b.cyl(0.5, 0.5, 0.8, 6, x, g + 2.4, z, C.glow as never, { collide: false });
  b.crate(x - 8, z - 8, 1.1, 0.4);
  b.crate(x + 8.5, z - 7.5, 0.9, 1.2);
  b.sign(['AMBER TEMPLE', 'NO WAY BACK'], x, g + 2.0, z + w / 2 + 0.6, 0, 3.0, 1.0, { bg: '#2a1f12', fg: '#e8b04a' });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    b.cyl(0.8, 1.2, 1.0 + (i % 3), 5, x + Math.cos(a) * R * 0.9, b.groundY(x + Math.cos(a) * R * 0.9, z + Math.sin(a) * R * 0.9), z + Math.sin(a) * R * 0.9, C.concreteDark as never, { collide: true, mat: 'concrete', tag: 'rock' });
  }
};

/* ------------------------------------------------------------------ */
/* 12. WIND ORCHARD - Rust turbines x BF6 energy objective              */
/* ------------------------------------------------------------------ */

const buildWindOrchard: LandmarkBuilder = (b, m) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  const turbine = (tx: number, tz: number, h: number, phase: number) => {
    const tg = b.groundY(tx, tz);
    b.cyl(0.5, 1.1, h, 8, tx, tg, tz, C.paint as never, { collide: true, mat: 'metal', tag: 'tower' });
    b.cyl(1.4, 1.6, 0.5, 8, tx, tg, tz, C.concrete as never, { collide: false });
    b.box(1.2, 1.1, 2.6, tx, tg + h, tz, C.paint as never, { collide: false });
    b.cyl(0.55, 0.55, 0.8, 8, tx, tg + h + 0.2, tz + 1.6, C.steel as never, { rx: Math.PI / 2, collide: false });
    for (let i = 0; i < 3; i++) {
      const a = phase + (i / 3) * Math.PI * 2;
      b.box(0.35, 7.0, 0.14, tx + Math.cos(a) * 3.5, tg + h + 0.2 + Math.sin(a) * 3.5, tz + 1.6, C.paint as never, {
        rz: a,
        collide: false,
      });
    }
  };
  turbine(x - R * 0.5, z - R * 0.3, 17, 0.4);
  turbine(x + R * 0.55, z + R * 0.1, 20, 1.8);
  turbine(x - R * 0.1, z + R * 0.55, 14, 3.1);

  // Transformer yard and the service shed.
  for (const [ox, oz] of [[0, 0], [3, 0], [0, 3], [3, 3]] as const) {
    b.box(0.2, 4.0, 0.2, x + R * 0.1 + ox, g, z - R * 0.45 + oz, C.steel as never, { collide: true, mat: 'metal', tag: 'pylon' });
  }
  b.box(4.4, 0.3, 0.3, x + R * 0.1 + 1.5, g + 3.6, z - R * 0.45 + 1.5, C.steel as never, { collide: false });
  b.box(2.2, 1.6, 1.6, x + R * 0.1, g, z - R * 0.45, C.rust as never, { collide: true, mat: 'metal', tag: 'transformer' });
  b.box(6, 2.8, 4, x - R * 0.55, g, z + R * 0.05, C.concrete as never, { collide: true, mat: 'concrete', tag: 'shed' });
  b.box(6.6, 0.25, 4.6, x - R * 0.55, g + 2.8, z + R * 0.05, C.rust as never, { collide: false });
  b.box(1.2, 2.1, 0.1, x - R * 0.55, g, z + R * 0.05 + 2.05, 'black' as never, { collide: false });

  // Cable runs and fence.
  for (let i = 0; i < 8; i++) {
    b.cyl(0.12, 0.12, 3.0, 6, x - R * 0.5 + i * 3.0, g + 0.2, z - R * 0.2, C.rubber as never, { rz: Math.PI / 2, collide: false });
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const px = x + Math.cos(a) * R * 0.9;
    const pz = z + Math.sin(a) * R * 0.9;
    b.box(0.1, 1.4, 0.1, px, b.groundY(px, pz), pz, C.steel as never, { collide: false });
  }
  b.sign(['WIND ORCHARD', 'GRID 2'], x, g + 1.7, z + R * 0.8, Math.PI, 2.6, 0.9, { bg: '#1d2420', fg: '#c9e0d0' });
};

/* ------------------------------------------------------------------ */
/* 13. PRISON BLOCK - Rust prison x CoD cell block x BF metro           */
/* ------------------------------------------------------------------ */

const buildPrisonBlock: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Two cell wings: an outer shell and a row of cells down each side.
  for (const side of [-1, 1]) {
    const wx = x + side * R * 0.4;
    b.box(10, 4.6, 5.5, wx, g, z - R * 0.25, C.concrete as never, { collide: true, mat: 'concrete', tag: 'wing' });
    b.box(10.6, 0.3, 6.1, wx, g + 4.6, z - R * 0.25, C.concreteDark as never, { collide: false });
    for (let i = 0; i < 4; i++) {
      b.box(0.15, 2.2, 1.2, wx - 4 + i * 2.0, g, z - R * 0.25 + 2.8, 'black' as never, { collide: false });
      b.box(0.2, 3.0, 1.0, wx - 4 + i * 2.0, g, z - R * 0.25 - 2.8, C.steel as never, { collide: false });
    }
    b.box(4.0, 0.35, 1.3, wx, g + 1.2, z - R * 0.25, C.steel as never, { collide: true, mat: 'metal', tag: 'catwalk' });
    for (const [ox, oz] of [[-4, -2], [4, -2], [4, 2], [-4, 2]] as const) {
      b.box(0.2, 0.2, 1.0, wx + ox, g + 4.0, z - R * 0.25 + oz, C.steel as never, { collide: false });
    }
  }

  // Central guard tower over the gate.
  b.tower(x, z, 6.0);
  b.box(4.5, 1.2, 0.3, x, g + 5.8, z + 2.4, C.steel as never, { collide: false });

  // Yard: bleachers, fence, gatehouse, laundry.
  for (let i = 0; i < 4; i++) {
    b.box(7, 0.5 + i * 0.5, 0.8, x - 2, g, z + R * 0.45 - i * 1.1, C.concrete as never, { collide: true, mat: 'concrete', tag: 'bleacher' });
  }
  for (let i = 0; i < 10; i++) {
    b.box(0.12, 4.0, 0.12, x - R * 0.7 + i * 2.6, g, z + R * 0.7, C.steel as never, { collide: false });
  }
  b.box(5, 3.2, 4, x + R * 0.65, g, z + R * 0.55, C.concreteDark as never, { collide: true, mat: 'concrete', tag: 'gatehouse' });
  b.box(1.4, 2.2, 0.1, x + R * 0.65, g, z + R * 0.55 + 2.05, 'black' as never, { collide: false });
  b.box(4, 2.6, 3, x - R * 0.7, g, z - R * 0.6, C.concrete as never, { collide: true, mat: 'concrete', tag: 'laundry' });
  b.cyl(0.6, 0.6, 1.0, 8, x - R * 0.7, g + 2.6, z - R * 0.6, C.rust as never, { collide: false });

  // Wreck of a transport van by the gate.
  b.wreck(x + R * 0.3, z + R * 0.65, 0.4);
  for (let i = 0; i < 4; i++) b.crate(x - 3 + i * 2.2, z + R * 0.35, 0.8 + rng() * 0.3, rng() * 3);
  b.sign(['PRISON BLOCK', 'NO VISITORS'], x, g + 2.2, z + R * 0.72, Math.PI, 3.0, 1.0, { bg: '#1e2018', fg: '#cfd0b0' });
};

/* ------------------------------------------------------------------ */
/* 14. STILT VILLAGE - Minecraft water village x Rust fishing village   */
/* ------------------------------------------------------------------ */

const buildStiltVillage: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);
  const deck = g + 1.2;

  // Boardwalk grid on stilts.
  for (const [w, d, ox, oz] of [[R * 1.5, 2.2, 0, 0], [2.2, R * 1.4, R * 0.45, 0], [2.2, R * 0.9, -R * 0.4, R * 0.2]] as const) {
    b.box(w, 0.3, d, x + ox, deck, z + oz, C.timber as never, { collide: true, mat: 'wood', tag: 'boardwalk' });
    for (let i = 0; i < Math.max(2, Math.round((w + d) / 4)); i++) {
      const t = i / Math.max(1, Math.round((w + d) / 4) - 1) - 0.5;
      for (const side of [-1, 1]) {
        const px = x + ox + (w > d ? t * w : side);
        const pz = z + oz + (w > d ? side : t * d);
        b.cyl(0.16, 0.2, deck - b.groundY(px, pz) + 0.6, 6, px, b.groundY(px, pz) - 0.6, pz, C.timber as never, { collide: true, mat: 'wood', tag: 'stilt' });
      }
    }
  }

  // Huts with pitched roofs, over the boardwalk.
  const hut = (hx: number, hz: number, ry: number) => {
    const hg = b.groundY(hx, hz);
    const floor = hg + 1.2;
    for (const [ox, oz] of [[-2.2, -1.8], [2.2, -1.8], [2.2, 1.8], [-2.2, 1.8]] as const) {
      b.cyl(0.14, 0.16, floor - hg, 6, hx + ox, hg, hz + oz, C.timber as never, { collide: true, mat: 'wood', tag: 'stilt' });
    }
    b.box(5.4, 0.25, 4.4, hx, floor, hz, C.timber as never, { ry, collide: true, mat: 'wood', tag: 'floor' });
    b.box(5.0, 2.6, 4.0, hx, floor + 0.25, hz, C.canvas as never, { ry, collide: true, mat: 'wood', tag: 'hut' });
    b.box(5.8, 0.22, 4.8, hx, floor + 2.85, hz, C.rust as never, { ry, rx: 0.06, collide: false });
    b.box(1.1, 2.0, 0.1, hx, floor + 0.25, hz + 2.0, 'black' as never, { collide: false });
    b.box(0.9, 0.7, 0.1, hx + 1.6, floor + 1.4, hz + 2.05, C.glass as never, { collide: false });
  };
  hut(x - R * 0.25, z - R * 0.25, 0.2);
  hut(x + R * 0.35, z + R * 0.3, -0.3);
  hut(x - R * 0.15, z + R * 0.45, 0.5);

  // Fishing gear: nets, drying racks, a boat hull and traps.
  for (let i = 0; i < 3; i++) {
    b.box(0.12, 2.4, 0.12, x + 2, deck, z - 4 + i * 1.5, C.timber as never, { collide: false });
    b.box(0.12, 2.4, 0.12, x + 5, deck, z - 4 + i * 1.5, C.timber as never, { collide: false });
    b.box(3.0, 0.1, 0.1, x + 3.5, deck + 2.2, z - 4 + i * 1.5, C.timber as never, { collide: false });
    b.box(3.0, 0.8, 0.04, x + 3.5, deck + 1.2, z - 4 + i * 1.5, C.glass as never, { collide: false });
  }
  b.box(2.2, 0.8, 6.0, x - R * 0.55, deck, z + R * 0.55, C.plate as never, { collide: true, mat: 'metal', tag: 'boat' });
  b.box(1.8, 0.5, 5.0, x - R * 0.55, deck + 0.8, z + R * 0.55, C.paint as never, { collide: false });
  for (let i = 0; i < 5; i++) {
    const a = rng() * Math.PI * 2;
    b.box(0.9, 0.6, 0.9, x + Math.cos(a) * R * 0.7, deck, z + Math.sin(a) * R * 0.7, C.rust as never, { collide: false });
  }
  b.sign(['STILT VILLAGE', 'FISHER 9'], x + R * 0.7, deck + 1.4, z, -Math.PI / 2, 2.4, 0.9, { bg: '#1b2a26', fg: '#d8e0c8' });
};

/* ------------------------------------------------------------------ */
/* 15. AMMO DUMP - BF6 depot x Rust stash x CoD bunker                  */
/* ------------------------------------------------------------------ */

const buildAmmoDump: LandmarkBuilder = (b, m, rng) => {
  const { x, z } = m;
  const R = m.radius;
  const g = b.groundY(x, z);

  // Earth-covered magazines: a concrete mouth, a long box and a dirt mound.
  for (let i = 0; i < 3; i++) {
    const mx = x - R * 0.45 + i * R * 0.45;
    const mz = z - R * 0.1;
    const mg = b.groundY(mx, mz);
    b.box(7.0, 3.4, 5.0, mx, mg, mz, C.concrete as never, { collide: true, mat: 'concrete', tag: 'magazine' });
    b.box(7.6, 0.35, 5.6, mx, mg + 3.4, mz, C.concreteDark as never, { collide: false });
    b.cyl(3.6, 4.2, 4.2, 8, mx, mg, mz + 3.0, C.concreteDark, { open: true, rx: Math.PI / 2, collide: false });
    b.box(2.0, 2.4, 0.2, mx, mg, mz + 2.55, 'black' as never, { collide: false });
    b.box(0.18, 2.4, 0.2, mx - 1.0, mg, mz + 2.55, C.steel as never, { collide: false });
    b.box(0.18, 2.4, 0.2, mx + 1.0, mg, mz + 2.55, C.steel as never, { collide: false });
    b.barrel(mx + 2.6, mz + 3.2, C.hazardHex);
  }

  // Blast walls and the buried corridor.
  for (let i = 0; i < 4; i++) b.jerseyBarrier(x - 8 + i * 5.0, z + R * 0.45, 0.05);
  const cz = z + R * 0.05;
  for (let i = 0; i < 5; i++) {
    b.box(5.0, 0.4, 3.0, x, g + 2.4, cz + i * 3.0, C.concrete as never, { collide: false });
    b.box(0.4, 2.4, 3.0, x - 2.5, g, cz + i * 3.0, C.concrete as never, { collide: true, mat: 'concrete', tag: 'corridor' });
    b.box(0.4, 2.4, 3.0, x + 2.5, g, cz + i * 3.0, C.concrete as never, { collide: true, mat: 'concrete', tag: 'corridor' });
  }
  b.box(5.4, 0.5, 15.2, x, g + 2.8, cz + 6.0, C.concreteDark as never, { collide: false });

  // Loading ramp, chain-link and a dead tank.
  b.box(6.0, 0.9, 8.0, x + R * 0.8, g, z - R * 0.15, C.concrete as never, { rx: -0.08, collide: true, mat: 'concrete', tag: 'ramp' });
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const px = x + Math.cos(a) * R * 0.92;
    const pz = z + Math.sin(a) * R * 0.92;
    b.box(0.1, 2.4, 0.1, px, b.groundY(px, pz), pz, C.steel as never, { collide: false });
  }
  const tx = x - R * 0.1;
  const tz = z + R * 0.6;
  const tg = b.groundY(tx, tz);
  b.box(6.4, 1.5, 3.2, tx, tg, tz, C.military as never, { ry: 0.3, collide: true, mat: 'metal', tag: 'tank-hull' });
  b.box(3.0, 1.1, 3.0, tx - 2.3, tg + 1.5, tz + 1.0, C.military as never, { ry: 0.3, collide: false });
  b.cyl(0.14, 0.18, 3.2, 6, tx - 2.3, tg + 2.6, tz + 1.0, C.steel as never, { rz: 1.35, collide: false });
  for (let i = 0; i < 6; i++) b.crate(x + 2 + (i % 2) * 1.6, z - 4 + Math.floor(i / 2) * 1.8, 0.9, rng() * 3);
  b.container(x + R * 0.65, z + R * 0.5, 0.2, 0, 'green');
  b.sign(['AMMO DUMP', 'MAGAZINE 3'], x, g + 2.0, z + R * 0.75, Math.PI, 3.0, 1.0, { bg: '#20201a', fg: '#d8c870' });
};

export const BUILDERS_C: Partial<Record<string, LandmarkBuilder>> = {
  'amber-temple': buildAmberTemple,
  'wind-orchard': buildWindOrchard,
  'prison-block': buildPrisonBlock,
  'stilt-village': buildStiltVillage,
  'ammo-dump': buildAmmoDump,
};
