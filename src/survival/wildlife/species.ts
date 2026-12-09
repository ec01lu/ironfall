import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Low-poly wildlife bodies. One merged vertex-coloured geometry per species,
 * drawn as a single InstancedMesh - four species cost four draw calls no
 * matter how many animals are alive.
 */

export type SpeciesId = 'deer' | 'boar' | 'wolf' | 'bear';
export type AnimalBehavior = 'wander' | 'flee' | 'charge' | 'hunt';

export interface SpeciesDef {
  id: SpeciesId;
  name: string;
  hp: number;
  /** Metres per second while wandering / fleeing / charging. */
  walk: number;
  run: number;
  scale: number;
  /** Body radius for hit tests, in metres before scale. */
  radius: number;
  /** Damage per bite / gore. */
  attack: number;
  /** How close the player must be before it reacts. */
  aggro: number;
  behavior: 'skittish' | 'defensive' | 'predator' | 'apex';
  /** Items dropped on death. */
  drops: { id: 'jerky' | 'cloth'; min: number; max: number }[];
}

export const SPECIES: Record<SpeciesId, SpeciesDef> = {
  deer: {
    id: 'deer', name: 'Deer', hp: 55, walk: 1.6, run: 8.5, scale: 1, radius: 0.55,
    attack: 0, aggro: 20, behavior: 'skittish',
    drops: [{ id: 'jerky', min: 2, max: 3 }, { id: 'cloth', min: 1, max: 2 }],
  },
  boar: {
    id: 'boar', name: 'Boar', hp: 110, walk: 1.4, run: 6.2, scale: 0.9, radius: 0.6,
    attack: 11, aggro: 9, behavior: 'defensive',
    drops: [{ id: 'jerky', min: 3, max: 4 }, { id: 'cloth', min: 1, max: 2 }],
  },
  wolf: {
    id: 'wolf', name: 'Wolf', hp: 75, walk: 2.0, run: 7.4, scale: 0.85, radius: 0.5,
    attack: 8, aggro: 42, behavior: 'predator',
    drops: [{ id: 'jerky', min: 1, max: 2 }, { id: 'cloth', min: 2, max: 3 }],
  },
  bear: {
    id: 'bear', name: 'Bear', hp: 200, walk: 1.8, run: 5.6, scale: 1.35, radius: 0.85,
    attack: 20, aggro: 26, behavior: 'apex',
    drops: [{ id: 'jerky', min: 5, max: 6 }, { id: 'cloth', min: 3, max: 4 }],
  },
};

/* ------------------------------------------------------------------ */
/* Geometry                                                            */
/* ------------------------------------------------------------------ */

function paint(geo: THREE.BufferGeometry, color: string) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

class BodyBuilder {
  private parts: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    geo = geo.index ? geo.toNonIndexed() : geo;
    if (rx || ry || rz) {
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz));
      geo.applyMatrix4(m);
    }
    geo.translate(x, y, z);
    this.parts.push(paint(geo, color));
    return this;
  }

  build() {
    const merged = mergeGeometries(this.parts, false)!;
    merged.computeVertexNormals();
    return merged;
  }
}

/** One shared quadruped skeleton, dressed differently per species. */
function quadruped(
  body: { w: number; h: number; l: number; color: string },
  head: { size: number; color: string; y: number; z: number },
  leg: { color: string; h: number; r: number },
  extras: (b: BodyBuilder) => void
) {
  const b = new BodyBuilder();
  // Torso and shoulders.
  b.add(new THREE.BoxGeometry(body.w, body.h, body.l), body.color, 0, body.h * 0.62, 0);
  b.add(new THREE.BoxGeometry(body.w * 0.9, body.h * 0.85, body.l * 0.28), body.color, 0, body.h * 0.6, -body.l * 0.38);
  // Head, muzzle, ears.
  b.add(new THREE.BoxGeometry(head.size, head.size * 0.85, head.size * 1.15), head.color, 0, head.y, head.z);
  b.add(new THREE.BoxGeometry(head.size * 0.55, head.size * 0.45, head.size * 0.7), head.color, 0, head.y - head.size * 0.18, head.z + head.size * 0.75);
  for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(head.size * 0.22, head.size * 0.55, 4), head.color, s * head.size * 0.42, head.y + head.size * 0.55, head.z - head.size * 0.15);
  // Four legs.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      b.add(
        new THREE.CylinderGeometry(leg.r * 0.75, leg.r, leg.h, 5),
        leg.color,
        sx * body.w * 0.38, leg.h * 0.5, sz * body.l * 0.3
      );
    }
  }
  // Tail.
  b.add(new THREE.ConeGeometry(body.w * 0.16, body.l * 0.32, 4), body.color, 0, body.h * 0.85, -body.l * 0.58, -Math.PI / 3, 0, 0);
  extras(b);
  return b.build();
}

const GEO: Partial<Record<SpeciesId, THREE.BufferGeometry>> = {};

export function speciesGeometry(id: SpeciesId): THREE.BufferGeometry {
  const cached = GEO[id];
  if (cached) return cached;
  let geo: THREE.BufferGeometry;
  if (id === 'deer') {
    geo = quadruped(
      { w: 0.52, h: 0.72, l: 1.35, color: '#8a6a45' },
      { size: 0.34, color: '#9d7a52', y: 1.2, z: 0.85 },
      { color: '#6d5236', h: 0.85, r: 0.07 },
      (b) => {
        // Antlers: two forked cones.
        for (const s of [-1, 1]) {
          b.add(new THREE.ConeGeometry(0.035, 0.5, 4), '#cdb894', s * 0.14, 1.55, 0.8, 0.15, 0, s * 0.35);
          b.add(new THREE.ConeGeometry(0.025, 0.3, 4), '#cdb894', s * 0.26, 1.7, 0.72, 0.2, 0, s * 0.8);
        }
        // White rump patch.
        b.add(new THREE.BoxGeometry(0.3, 0.25, 0.12), '#d8cdb4', 0, 0.75, -0.66);
      }
    );
  } else if (id === 'boar') {
    geo = quadruped(
      { w: 0.62, h: 0.62, l: 1.15, color: '#4d4136' },
      { size: 0.4, color: '#5a4c3e', y: 0.85, z: 0.72 },
      { color: '#3c332b', h: 0.52, r: 0.08 },
      (b) => {
        // Snout, tusks and a bristly back.
        b.add(new THREE.BoxGeometry(0.18, 0.16, 0.24), '#6b5a48', 0, 0.72, 1.02);
        for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.03, 0.18, 4), '#ded4c0', s * 0.12, 0.68, 1.06, Math.PI / 2, 0, s * 0.3);
        for (let i = 0; i < 4; i++) b.add(new THREE.ConeGeometry(0.04, 0.2, 4), '#2f2822', 0, 0.98, 0.32 - i * 0.22, -0.3, 0, 0);
      }
    );
  } else if (id === 'wolf') {
    geo = quadruped(
      { w: 0.42, h: 0.58, l: 1.2, color: '#71767c' },
      { size: 0.32, color: '#83888e', y: 0.98, z: 0.76 },
      { color: '#5c6167', h: 0.7, r: 0.06 },
      (b) => {
        b.add(new THREE.ConeGeometry(0.16, 0.5, 4), '#71767c', 0, 0.72, -0.82, -Math.PI / 2.6, 0, 0);
        for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.06, 0.18, 4), '#9aa0a6', s * 0.12, 1.16, 0.72);
        // Pale chest.
        b.add(new THREE.BoxGeometry(0.26, 0.3, 0.2), '#b0b4b8', 0, 0.62, 0.5);
      }
    );
  } else {
    geo = quadruped(
      { w: 0.78, h: 0.92, l: 1.5, color: '#4a3828' },
      { size: 0.46, color: '#5a4532', y: 1.28, z: 0.95 },
      { color: '#3a2b1e', h: 0.72, r: 0.11 },
      (b) => {
        for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.09, 0.22, 4), '#5a4532', s * 0.2, 1.55, 0.88);
        b.add(new THREE.BoxGeometry(0.34, 0.4, 0.18), '#6a543c', 0, 1.0, 0.55);
      }
    );
  }
  GEO[id] = geo;
  return geo;
}
