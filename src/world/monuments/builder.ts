/**
 * Low-poly monument footprints.
 *
 * Everything is built with the shared `LevelBuilder`, so each monument ends up
 * as a handful of merged meshes (one per material) plus the shared sandbag and
 * barrel instancing. No downloaded assets, no textures beyond the ones the
 * game already generates at runtime.
 */
import * as THREE from 'three';
import type { LevelBuilder } from '../outpost';
import { mulberry32 } from '../../core/utils';
import type { MonumentInstance } from './types';
import { buildLandmark } from './landmarks';

/** Build one monument's footprint. Deterministic per instance id. */
export function buildMonument(b: LevelBuilder, m: MonumentInstance): void {
  const rng = mulberry32(hashString(m.id));
  const x = m.x;
  const z = m.z;
  const R = m.radius;
  switch (m.def.kind) {
    case 'fob':
      buildFob(b, x, z, R, rng);
      break;
    case 'checkpoint':
      buildCheckpoint(b, x, z, R, rng);
      break;
    case 'outpost-kilo':
      buildOutpost(b, x, z, R, rng);
      break;
    case 'village-depot':
      buildVillage(b, x, z, R, rng);
      break;
    case 'ridge-relay':
      buildRelay(b, x, z, R, rng);
      break;
    case 'lighthouse':
      buildLighthouse(b, x, z, R, rng);
      break;
    case 'gas-station':
      buildGasStation(b, x, z, R, rng);
      break;
    case 'supermarket':
      buildSupermarket(b, x, z, R, rng);
      break;
    case 'junkyard':
      buildJunkyard(b, x, z, R, rng);
      break;
    case 'mining-outpost':
      buildMining(b, x, z, R, rng);
      break;
    case 'satellite-dish':
      buildDish(b, x, z, R, rng);
      break;
    case 'warehouse':
      buildWarehouse(b, x, z, R, rng);
      break;
    case 'harbor':
      buildHarbor(b, x, z, R, rng);
      break;
    case 'airfield':
      buildAirfield(b, x, z, R, rng);
      break;
    case 'power-plant':
      buildPowerPlant(b, x, z, R, rng);
      break;
    case 'water-treatment':
      buildWaterTreatment(b, x, z, R, rng);
      break;
    case 'military-tunnel':
      buildTunnel(b, x, z, R, rng);
      break;
    default:
      // The landmark catalogue (landmarks.ts + landmark-build-*.ts).
      buildLandmark(b, m, rng);
      break;
  }
}

type Rng = () => number;

function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A ring of sandbags facing outward. */
function ring(b: LevelBuilder, x: number, z: number, r: number, n = 4, h = 2) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    b.sandbags(x + Math.cos(a) * r, z + Math.sin(a) * r, a + Math.PI / 2, 5, 1.8, h);
  }
}

/** Loose clutter: crates and barrels around a yard. */
function clutter(b: LevelBuilder, x: number, z: number, r: number, rng: Rng, crates = 3, barrels = 2) {
  for (let i = 0; i < crates; i++) {
    const a = rng() * Math.PI * 2;
    const d = r * (0.3 + rng() * 0.45);
    b.crate(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.7 + rng() * 0.3, rng() * Math.PI);
  }
  for (let i = 0; i < barrels; i++) {
    const a = rng() * Math.PI * 2;
    const d = r * (0.25 + rng() * 0.4);
    b.barrel(x + Math.cos(a) * d, z + Math.sin(a) * d, i % 2 ? 0x506070 : 0x7a5a3a);
  }
}

/** A hollow low-poly hut: four walls, a doorway and a roof. */
function hut(b: LevelBuilder, x: number, z: number, w: number, d: number, h: number, mat: 'wood' | 'concrete' | 'metalTan' = 'wood') {
  const t = 0.3;
  b.stand(w, h, t, x, z - d / 2, mat, { collide: true, mat: mat === 'wood' ? 'wood' : 'concrete', tag: 'building' });
  b.stand(w, h, t, x, z + d / 2, mat, { collide: true, mat: mat === 'wood' ? 'wood' : 'concrete', tag: 'building' });
  b.stand(t, h, d, x - w / 2, z, mat, { collide: true, mat: mat === 'wood' ? 'wood' : 'concrete', tag: 'building' });
  b.stand(t, h, d, x + w / 2, z, mat, { collide: true, mat: mat === 'wood' ? 'wood' : 'concrete', tag: 'building' });
  // Roof, slightly oversized.
  b.stand(w + 0.6, 0.22, d + 0.6, x, z, 'metalTan', { y: h, collide: false });
  // Door frame on the south wall.
  b.stand(1.6, h * 0.7, t + 0.05, x, z + d / 2, 'black', { collide: false });
}

/* ------------------------------------------------------------------ */
/* The five mission monuments                                          */
/* ------------------------------------------------------------------ */

function buildFob(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  ring(b, x, z, R * 0.62, 4, 3);
  b.tower(x + R * 0.45, z + R * 0.3, 5.4);
  b.tent(x - R * 0.4, z + R * 0.35, 0.4);
  b.tent(x + R * 0.35, z - R * 0.45, -0.5);
  b.humvee(x - R * 0.5, z - R * 0.2, 0.5);
  b.sign(['FOB KILO', 'FORWARD OPERATING BASE'], x, b.groundY(x, z) + 2.4, z + R * 0.7, 0, 3.0, 1.2, { bg: '#c9b184' });
  clutter(b, x, z, R, rng, 4, 3);
}

function buildCheckpoint(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  b.jerseyBarrier(x + 2, z + 3, 0.2);
  b.jerseyBarrier(x - 1, z + 5.5, 0.12);
  b.jerseyBarrier(x + 6, z + 1, 0.9);
  b.sandbags(x - 7, z - 3, Math.PI * 0.4, 7, 3.0, 3);
  const g = b.groundY(x + 8, z - 5);
  b.box(4.2, 2.6, 3.2, x + 8, g, z - 5, 'concrete', { collide: true, mat: 'concrete', tag: 'shack' });
  b.box(4.6, 0.18, 3.6, x + 8, g + 2.6, z - 5, 'metalTan', { collide: false });
  b.box(1.1, 1.0, 0.06, x + 8, g + 1.35, z - 3.4, 'glass', { collide: false });
  b.tent(x - R * 0.55, z + R * 0.3, 0.7);
  b.sign(['CHECKPOINT', '7-ALPHA'], x + 8, g + 2.15, z - 3.35, 0, 1.4, 0.7, { bg: '#d4c097', fg: '#2a2115' });
  clutter(b, x, z, R, rng, 2, 2);
}

function buildOutpost(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const W = R * 0.85;
  // HESCO perimeter with a gate on the south side.
  b.hescoWall(x - W, z - W, x + W, z - W, 2.3);
  b.hescoWall(x - W, z - W, x - W, z + W, 2.3);
  b.hescoWall(x + W, z - W, x + W, z + W, 2.3);
  b.hescoWall(x - W, z + W, x - 4, z + W, 2.3);
  b.hescoWall(x + 4, z + W, x + W, z + W, 2.3);
  b.tower(x - W + 5, z - W + 5, 5.8);
  b.tower(x + W - 5, z - W + 5, 5.8);
  b.tower(x - 10, z + W - 4, 5.0);
  // Command post.
  hut(b, x - R * 0.4, z - R * 0.4, 14, 9, 5.2, 'concrete');
  b.sign(['OUTPOST', 'KILO'], x, b.groundY(x, z) + 5.2, z + W, 0, 4.2, 1.6, { bg: '#17150f', fg: '#e0a24a' });
  // Barracks.
  hut(b, x + R * 0.5, z - R * 0.35, 9, 6.5, 3.2, 'wood');
  b.container(x + R * 0.55, z + R * 0.4, 0.08, 0, 'tan');
  b.container(x + R * 0.55, z + R * 0.4, 0.08, 1, 'rust');
  b.container(x - R * 0.55, z + R * 0.45, -0.06, 0, 'green');
  clutter(b, x, z, R, rng, 4, 4);
  // The fuel cell sits in the command post. It is named and unmerged so the
  // raid can hide it when the player carries it away.
  const cg = b.groundY(x - R * 0.4, z - R * 0.4);
  const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 12), b.mats.metalGrey);
  cell.name = 'fuelcell';
  cell.position.set(x - R * 0.4 + 0.95, cg + 1.2, z - R * 0.4 - 2.55);
  b.scene.add(cell);
  const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.12, 12), b.mats.light);
  glow.name = 'fuelcellGlow';
  glow.position.set(cell.position.x, cell.position.y + 0.1, cell.position.z);
  b.scene.add(glow);
}

function buildVillage(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    hut(b, x + Math.cos(a) * R * 0.5, z + Math.sin(a) * R * 0.5, 6 + rng() * 2, 5, 2.8, i === 1 ? 'metalTan' : 'wood');
  }
  b.awning(x, z, 7, 4.5, 0.3);
  b.sign(['DEPOT', 'SUPPLY'], x, b.groundY(x, z) + 2.4, z + R * 0.7, 0, 1.8, 0.8, { bg: '#6f7350', fg: '#efe6c8' });
  clutter(b, x, z, R, rng, 4, 3);
}

function buildRelay(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  b.antenna(x, z, 16);
  ring(b, x, z, R * 0.55, 3, 2);
  b.tower(x - R * 0.5, z + R * 0.3, 4.6);
  b.box(2.4, 1.6, 1.4, x + R * 0.35, b.groundY(x + R * 0.35, z + R * 0.25), z + R * 0.25, 'metalGrey', { collide: true, mat: 'metal', tag: 'generator' });
  b.box(2.8, 0.16, 1.8, x + R * 0.35, b.groundY(x + R * 0.35, z + R * 0.25) + 1.6, z + R * 0.25, 'metalTan', { collide: false });
  clutter(b, x, z, R, rng, 2, 2);
}

/* ------------------------------------------------------------------ */
/* Extra open-world monuments                                          */
/* ------------------------------------------------------------------ */

function buildLighthouse(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Tapered tower with red bands.
  b.cyl(1.3, 2.1, 16, 10, x, g, z, 'white');
  for (const h of [4, 9, 14]) b.cyl(1.55 - h * 0.04, 1.62 - h * 0.04, 1.2, 10, x, g + h, z, 'red');
  // Gallery and lantern room.
  b.cyl(2.2, 2.2, 0.35, 10, x, g + 16, z, 'metalGrey');
  b.cyl(1.5, 1.5, 1.8, 8, x, g + 16.35, z, 'glass');
  b.cyl(1.85, 1.85, 0.3, 8, x, g + 18.15, z, 'metalGrey');
  b.cyl(0.2, 1.2, 1.1, 8, x, g + 18.45, z, 'red');
  // Keeper's cottage.
  hut(b, x + R * 0.55, z + R * 0.2, 6, 5, 2.8, 'wood');
  clutter(b, x, z, R, rng, 2, 1);
}

function buildGasStation(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  // Canopy on four pillars.
  const g = b.groundY(x, z);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.box(0.22, 3.4, 0.22, x + sx * 4.2, g, z + sz * 3.2, 'metalGrey', { collide: true, mat: 'metal', tag: 'pillar' });
  }
  b.box(10.4, 0.35, 8.2, x, g + 3.4, z, 'metalTan', { collide: false });
  b.box(10.8, 0.18, 8.6, x, g + 3.75, z, 'red', { collide: false });
  // Pumps.
  for (const sx of [-1, 1]) {
    b.box(0.9, 1.5, 0.7, x + sx * 2.0, g, z - 0.4, 'metalGrey', { collide: true, mat: 'metal', tag: 'pump' });
    b.box(0.7, 0.5, 0.06, x + sx * 2.0, g + 1.0, z - 0.05, 'light', { collide: false });
  }
  // Shop.
  hut(b, x - R * 0.55, z + R * 0.35, 7, 5, 2.9, 'concrete');
  b.sign(['FUEL', '24H'], x, g + 3.0, z + 4.2, 0, 1.8, 0.7, { bg: '#b33a26', fg: '#f4ead2' });
  clutter(b, x, z, R, rng, 3, 3);
  b.wreck(x + R * 0.55, z - R * 0.35, 0.5);
}

function buildSupermarket(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const w = 18, d = 12, h = 5;
  const g = b.groundY(x, z);
  b.stand(w, h, 0.4, x, z - d / 2, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(w, h, 0.4, x, z + d / 2, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(0.4, h, d, x - w / 2, z, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(0.4, h, d, x + w / 2, z, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(6, h, 0.4, x - 5, z + d / 2, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(6, h, 0.4, x + 5, z + d / 2, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
  b.stand(w + 0.8, 0.3, d + 0.8, x, z, 'metalTan', { y: h, collide: false });
  b.sign(['SUPERMARKET'], x, g + h - 0.6, z + d / 2 + 0.25, 0, 4.0, 1.0, { bg: '#3d6b52', fg: '#f2ead2' });
  // Shelves and tills.
  for (let i = -2; i <= 2; i++) {
    b.stand(1.0, 1.6, 8, x + i * 3, z - 1, 'metalGrey', { collide: true, mat: 'metal', tag: 'shelf' });
  }
  for (const sx of [-1, 1]) b.stand(3.0, 1.1, 1.2, x + sx * 5, z + 3.8, 'wood', { collide: true, mat: 'wood', tag: 'counter' });
  clutter(b, x, z, R, rng, 3, 2);
}

function buildJunkyard(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  b.container(x - R * 0.4, z - R * 0.3, 0.1, 0, 'rust');
  b.container(x - R * 0.4, z - R * 0.3, 0.1, 1, 'green');
  b.container(x + R * 0.45, z + R * 0.15, 1.2, 0, 'tan');
  b.wreck(x, z + R * 0.45, 0.7);
  b.wreck(x + R * 0.3, z - R * 0.5, 2.1);
  // Scrap heaps: tilted boxes of rust and rubber.
  for (let i = 0; i < 10; i++) {
    const a = rng() * Math.PI * 2;
    const d = rng() * R * 0.65;
    b.box(1 + rng() * 1.6, 0.5 + rng() * 0.9, 0.6 + rng(), x + Math.cos(a) * d, b.groundY(x + Math.cos(a) * d, z + Math.sin(a) * d), z + Math.sin(a) * d, i % 3 ? 'metalRust' : 'rubber', { collide: false, rx: rng() * 0.5, ry: rng() * 3 });
  }
  clutter(b, x, z, R, rng, 2, 4);
}

function buildMining(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Rock ledge and ore piles.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.cyl(1.2 + rng() * 1.4, 2.2 + rng() * 2, 2.5 + rng() * 4, 6, x + Math.cos(a) * R * 0.8, g, z + Math.sin(a) * R * 0.8, 'concreteDark');
  }
  // Conveyor: an inclined bed on legs.
  b.box(1.6, 0.4, 12, x, g + 1.2, z, 'metalGrey', { collide: true, mat: 'metal', tag: 'conveyor', rx: -0.18 });
  for (let i = -2; i <= 2; i++) b.box(0.2, 1.4, 0.2, x + i * 1.2, g, z + i * 2.2, 'metalGrey', { collide: false });
  // Ore bins and a head tower.
  b.container(x + R * 0.5, z - R * 0.35, 0.4, 0, 'rust');
  b.container(x + R * 0.5, z - R * 0.35, 0.4, 1, 'tan');
  b.tower(x - R * 0.45, z - R * 0.4, 6.2);
  b.crate(x + 2, z + 5, 1.2, 0.3);
  clutter(b, x, z, R, rng, 3, 2);
}

function buildDish(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Pedestal + tilted dish (open cone).
  b.cyl(0.9, 1.5, 2.4, 8, x, g, z, 'metalGrey');
  const dish = b.cyl(5.0, 0.6, 2.0, 14, x, g + 2.4, z, 'white', { open: true, rz: 0.7 });
  dish.rotation.y = 0.4;
  b.cyl(0.15, 0.15, 3.2, 6, x, g + 3.2, z, 'metalGrey', { rz: 0.7 });
  hut(b, x + R * 0.55, z + R * 0.3, 6, 4.5, 2.7, 'metalTan');
  b.container(x - R * 0.5, z + R * 0.4, 0.2, 0, 'green');
  clutter(b, x, z, R, rng, 2, 2);
}

function buildWarehouse(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const w = 24, d = 14, h = 6.5;
  b.stand(w, h, 0.5, x, z - d / 2, 'metalTan', { collide: true, mat: 'metal', tag: 'building' });
  b.stand(w, h, 0.5, x, z + d / 2, 'metalTan', { collide: true, mat: 'metal', tag: 'building' });
  b.stand(0.5, h, d, x - w / 2, z, 'metalTan', { collide: true, mat: 'metal', tag: 'building' });
  b.stand(0.5, h, d, x + w / 2, z, 'metalTan', { collide: true, mat: 'metal', tag: 'building' });
  b.stand(6, h * 0.7, 0.5, x - 6, z + d / 2, 'black', { collide: false });
  b.stand(6, h * 0.7, 0.5, x + 6, z + d / 2, 'black', { collide: false });
  b.stand(w + 1, 0.3, d + 1, x, z, 'metalRust', { y: h, collide: false });
  // Racks and pallets.
  for (let i = -3; i <= 3; i++) b.stand(1.2, 3.2, 10, x + i * 3, z - 1, 'metalGrey', { collide: true, mat: 'metal', tag: 'rack' });
  for (let i = 0; i < 4; i++) b.crate(x - 8 + i * 5, z + 5.5, 1.0, rng() * 0.4);
  b.container(x + R * 0.6, z + R * 0.5, 0.1, 0, 'rust');
  clutter(b, x, z, R, rng, 2, 2);
}

function buildHarbor(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Pier running out on one side.
  for (let i = 0; i < 12; i++) b.box(2.2, 0.22, 1.4, x + 6, g + 0.35, z - 8 + i * 1.5, 'wood', { collide: true, mat: 'wood', tag: 'pier' });
  for (let i = 0; i < 5; i++) b.box(0.24, 1.8, 0.24, x + 6 + (i % 2 ? 0.8 : -0.8), g - 1.2, z - 8 + i * 4, 'wood', { collide: false });
  // Boat hull.
  b.box(3.2, 1.0, 8, x + 10, g + 0.4, z + 4, 'metalTan', { collide: true, mat: 'metal', tag: 'boat' });
  b.box(2.6, 0.6, 6, x + 10, g + 1.4, z + 4, 'white', { collide: false });
  b.container(x - R * 0.5, z - R * 0.3, 0.2, 0, 'tan');
  b.container(x - R * 0.5, z - R * 0.3, 0.2, 1, 'rust');
  b.container(x + R * 0.2, z + R * 0.5, 1.0, 0, 'green');
  hut(b, x - R * 0.6, z + R * 0.4, 6, 5, 2.8, 'wood');
  clutter(b, x, z, R, rng, 3, 3);
}

function buildAirfield(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Hangar: open-front shed.
  const w = 26, d = 18, h = 8;
  b.stand(w, h, 0.6, x, z - d / 2, 'metalTan', { collide: true, mat: 'metal', tag: 'hangar' });
  b.stand(0.6, h, d, x - w / 2, z, 'metalTan', { collide: true, mat: 'metal', tag: 'hangar' });
  b.stand(0.6, h, d, x + w / 2, z, 'metalTan', { collide: true, mat: 'metal', tag: 'hangar' });
  b.stand(w + 1, 0.4, d + 1, x, z, 'metalRust', { y: h, collide: false });
  // Runway markers.
  for (let i = -4; i <= 4; i++) b.box(1.4, 0.05, 6, x + i * 7, g + 0.02, z + R * 0.9, 'white', { collide: false });
  b.tower(x + R * 0.7, z - R * 0.4, 7.5);
  b.wreck(x - R * 0.5, z + R * 0.35, 0.3);
  b.container(x + R * 0.4, z + R * 0.45, 0.1, 0, 'tan');
  clutter(b, x, z, R, rng, 4, 3);
}

function buildPowerPlant(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Two cooling towers (open tapered shells).
  for (const sx of [-1, 1]) {
    b.cyl(4.2, 6.0, 16, 12, x + sx * R * 0.45, g, z - R * 0.25, 'concrete', { open: true });
    b.cyl(4.4, 4.4, 0.6, 12, x + sx * R * 0.45, g + 16, z - R * 0.25, 'concreteDark');
  }
  hut(b, x - R * 0.3, z + R * 0.5, 16, 8, 5.5, 'concrete');
  // Pipes and switchyard.
  for (let i = 0; i < 5; i++) b.box(0.5, 0.5, 10, x + R * 0.1 + i * 1.4, g + 1.2, z + R * 0.2, 'metalGrey', { collide: false });
  for (let i = 0; i < 4; i++) b.box(0.18, 5, 0.18, x + R * 0.5 + i * 2.2, g, z + R * 0.45, 'metalGrey', { collide: true, mat: 'metal', tag: 'pylon' });
  clutter(b, x, z, R, rng, 3, 3);
}

function buildWaterTreatment(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.3;
    const tx = x + Math.cos(a) * R * 0.45;
    const tz = z + Math.sin(a) * R * 0.45;
    const tg = b.groundY(tx, tz);
    b.cyl(3.2, 3.2, 3.2, 12, tx, tg, tz, 'metalGrey', { open: true });
    b.cyl(3.3, 3.3, 0.25, 12, tx, tg + 3.2, tz, 'metalTan');
    b.cyl(0.35, 0.35, 3.5, 6, tx, tg, tz, 'metalRust');
  }
  // Connecting pipes and catwalk.
  for (const dz of [-2, 2]) b.box(12, 0.35, 0.35, x, g + 2.2, z + dz, 'metalRust', { collide: false });
  b.box(2, 0.2, 14, x, g + 3.6, z, 'metalGrey', { collide: true, mat: 'metal', tag: 'catwalk' });
  hut(b, x, z + R * 0.7, 8, 6, 3.4, 'concrete');
  clutter(b, x, z, R, rng, 2, 2);
}

function buildTunnel(b: LevelBuilder, x: number, z: number, R: number, rng: Rng) {
  const g = b.groundY(x, z);
  // Bunker mouth: a concrete portal with a black throat.
  b.box(12, 5.5, 1.2, x, g, z - 2, 'concrete', { collide: true, mat: 'concrete', tag: 'bunker' });
  b.box(4.4, 3.6, 0.4, x, g, z - 1.35, 'black', { collide: false });
  b.box(12.6, 0.4, 2.0, x, g + 5.5, z - 2, 'concreteDark', { collide: false });
  for (let i = 0; i < 4; i++) b.box(0.4, 4.4, 0.4, x - 5 + i * 3.3, g, z - 1.2, 'concreteDark', { collide: true, mat: 'concrete', tag: 'bunker' });
  b.sandbags(x, z + 4, 0.2, 8, 3.2, 3);
  b.tower(x - R * 0.6, z + R * 0.4, 5.2);
  b.container(x + R * 0.55, z + R * 0.3, 0.9, 0, 'green');
  b.crate(x + 3, z + 5, 1.1, 0.2);
  clutter(b, x, z, R, rng, 3, 3);
}
