/**
 * Streamed low-poly props: trees, rocks and scrub, generated per chunk from a
 * seeded RNG so the world looks the same every time, and pooled into three
 * InstancedMeshes so a forest of hundreds of props stays three draw calls.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/utils';
import { BIOME_PALETTE } from './biomes';
import type { ChunkInfo } from '../api';
import type { CollisionWorld } from '../../core/collision';
import type { Heightfield } from '../heightfield';

export type PropKind = 'tree' | 'rock' | 'bush';

export interface PropInstance {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
  /** Extra vertical stretch (tall crags, slim pines). */
  sy: number;
  tint: [number, number, number];
}

/** Only chunks this near the player carry props. */
export const PROP_RING = 3;
const CAPACITY: Record<PropKind, number> = { tree: 2400, rock: 1800, bush: 2400 };

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

function paint(g: THREE.BufferGeometry, r: number, gr: number, b: number) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = r;
    arr[i * 3 + 1] = gr;
    arr[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function treeGeometry(far = false) {
  const parts: THREE.BufferGeometry[] = [];
  if (!far) {
    const trunk = new THREE.CylinderGeometry(0.09, 0.17, 1.6, 5);
    trunk.translate(0, 0.8, 0);
    parts.push(paint(trunk, 0.26, 0.18, 0.11));
  }
  const c1 = new THREE.ConeGeometry(1.05, 2.2, far ? 4 : 6);
  c1.translate(0, 2.2, 0);
  parts.push(paint(c1, 0.16, 0.31, 0.13));
  const c2 = new THREE.ConeGeometry(0.72, 1.7, far ? 4 : 6);
  c2.translate(0, 3.4, 0);
  parts.push(paint(c2, 0.2, 0.37, 0.15));
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  return g;
}

function rockGeometry(rng: () => number, far = false) {
  const g = far ? new THREE.OctahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const d = 0.7 + rng() * 0.5;
    p.setXYZ(i, p.getX(i) * d, p.getY(i) * d * 0.7, p.getZ(i) * d);
  }
  g.computeVertexNormals();
  paint(g, 0.42, 0.39, 0.34);
  return g;
}

function bushGeometry(rng: () => number, far = false) {
  const g = far ? new THREE.OctahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const d = 0.7 + rng() * 0.5;
    p.setXYZ(i, p.getX(i) * d, p.getY(i) * d * 0.55, p.getZ(i) * d);
  }
  g.computeVertexNormals();
  paint(g, 0.23, 0.3, 0.14);
  return g;
}

function kindFor(biome: string, roll: number): PropKind {
  switch (biome) {
    case 'forest':
      return roll < 0.6 ? 'tree' : roll < 0.9 ? 'bush' : 'rock';
    case 'scrub':
      return roll < 0.22 ? 'tree' : roll < 0.75 ? 'bush' : 'rock';
    case 'sand':
      return roll < 0.15 ? 'tree' : roll < 0.45 ? 'bush' : 'rock';
    case 'rock':
      return roll < 0.1 ? 'tree' : roll < 0.2 ? 'bush' : 'rock';
    case 'coast':
      return roll < 0.3 ? 'tree' : roll < 0.7 ? 'bush' : 'rock';
    case 'tundra':
      return roll < 0.45 ? 'tree' : roll < 0.7 ? 'rock' : 'bush';
    case 'badlands':
      return roll < 0.25 ? 'tree' : roll < 0.45 ? 'bush' : 'rock';
    case 'marsh':
      return roll < 0.2 ? 'tree' : roll < 0.8 ? 'bush' : 'rock';
    case 'ash':
      return roll < 0.2 ? 'tree' : roll < 0.35 ? 'bush' : 'rock';
    case 'autumn':
      return roll < 0.55 ? 'tree' : roll < 0.9 ? 'bush' : 'rock';
    default:
      return 'rock';
  }
}

export class PropScatter {
  readonly group = new THREE.Group();
  /** Near pools: full prop meshes. */
  private meshes: Record<PropKind, THREE.InstancedMesh>;
  /** Far pools: the LOD twin of each kind. */
  private farMeshes: Record<PropKind, THREE.InstancedMesh>;
  private perChunk = new Map<string, PropInstance[]>();
  private collided = new Set<string>();
  private seed: number;
  /** Props nearer than this to the player keep the full mesh. */
  static NEAR_DIST = 70;

  constructor(private hf: Heightfield, private collision: CollisionWorld, seed: number) {
    this.seed = seed;
    const rng = mulberry32(seed ^ 0x7f4a7c15);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const geos: Record<PropKind, THREE.BufferGeometry> = {
      tree: treeGeometry(),
      rock: rockGeometry(rng),
      bush: bushGeometry(rng),
    };
    const farGeos: Record<PropKind, THREE.BufferGeometry> = {
      tree: treeGeometry(true),
      rock: rockGeometry(rng, true),
      bush: bushGeometry(rng, true),
    };
    const make = (kind: PropKind, far = false) => {
      const m = new THREE.InstancedMesh(far ? farGeos[kind] : geos[kind], mat, CAPACITY[kind]);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // The sun shadow camera only spans 85m, and every far prop is past 70m.
      m.castShadow = !far && kind !== 'bush';
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      m.name = far ? `props-far-${kind}` : `props-${kind}`;
      // Per-instance tint keeps the low-poly shapes from looking cloned.
      const colors = new Float32Array(CAPACITY[kind] * 3);
      for (let i = 0; i < CAPACITY[kind]; i++) {
        const t = 0.82 + ((i * 37) % 100) / 100 * 0.36;
        colors[i * 3] = t;
        colors[i * 3 + 1] = t;
        colors[i * 3 + 2] = t;
      }
      m.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
      this.group.add(m);
      return m;
    };
    this.meshes = { tree: make('tree'), rock: make('rock'), bush: make('bush') };
    this.farMeshes = { tree: make('tree', true), rock: make('rock', true), bush: make('bush', true) };
  }

  private key(c: ChunkInfo) {
    return `${c.cx},${c.cz}`;
  }

  private generate(c: ChunkInfo): PropInstance[] {
    const rng = mulberry32((Math.imul(c.cx, 374761393) + Math.imul(c.cz, 668265263) + this.seed) >>> 0);
    const out: PropInstance[] = [];
    const centerBio = this.hf.biome(c.x, c.z).id;
    // One coarse height grid per chunk instead of a full height+slope query
    // per candidate: 25 samples feed every prop in the chunk.
    const N = 5;
    const step = c.size / (N - 1);
    const x0 = c.x - c.size / 2;
    const z0 = c.z - c.size / 2;
    const gh = new Float32Array(N * N);
    for (let gz = 0; gz < N; gz++) {
      for (let gx = 0; gx < N; gx++) gh[gz * N + gx] = this.hf.height(x0 + gx * step, z0 + gz * step);
    }
    const sampleH = (x: number, z: number) => {
      const fx = Math.min(N - 1.001, Math.max(0, (x - x0) / step));
      const fz = Math.min(N - 1.001, Math.max(0, (z - z0) / step));
      const ix = Math.floor(fx), iz = Math.floor(fz);
      const tx = fx - ix, tz = fz - iz;
      const a = gh[iz * N + ix], b = gh[iz * N + ix + 1];
      const d = gh[(iz + 1) * N + ix], e = gh[(iz + 1) * N + ix + 1];
      return (a * (1 - tx) + b * tx) * (1 - tz) + (d * (1 - tx) + e * tx) * tz;
    };
    const sampleSlope = (x: number, z: number) => {
      const hl = sampleH(x - step, z), hr = sampleH(x + step, z);
      const hd = sampleH(x, z - step), hu = sampleH(x, z + step);
      const nx = hl - hr, nz = hd - hu, ny = 2 * step;
      return 1 - ny / Math.hypot(nx, ny, nz);
    };
    // Denser forests and rock fields, thinner dunes and beaches.
    const count = centerBio === 'forest' ? 26 : centerBio === 'rock' ? 22 : centerBio === 'scrub' ? 20 : 15;
    for (let i = 0; i < count; i++) {
      const x = c.x + (rng() - 0.5) * c.size;
      const z = c.z + (rng() - 0.5) * c.size;
      const h = sampleH(x, z);
      if (h < 0.8) continue;
      const slope = sampleSlope(x, z);
      if (slope > 0.5) continue;
      const bio = this.hf.biome(x, z, h, slope);
      if (bio.id === 'water') continue;
      const kind = kindFor(bio.id, rng());
      const scale =
        kind === 'tree'
          ? 0.7 + rng() * 0.9
          : kind === 'rock'
            ? 0.35 + Math.pow(rng(), 2) * 2.2
            : 0.5 + rng() * 0.9;
      // Per-biome tint and shape from the one palette block (style map).
      const look = BIOME_PALETTE[bio.id] ?? BIOME_PALETTE.scrub;
      let sy = 1;
      const tint: [number, number, number] =
        kind === 'tree' ? look.tree : kind === 'rock' ? look.rock : look.bush;
      if (kind === 'rock' && (bio.id === 'rock' || bio.id === 'badlands' || bio.id === 'ash')) sy = 1.35 + rng() * 1.3;
      else if (kind === 'tree' && bio.id === 'tundra') sy = 1.3 + rng() * 0.5;
      else if (kind === 'bush' && bio.id === 'marsh') sy = 1.4;
      out.push({ kind, x, y: h, z, rot: rng() * Math.PI * 2, scale, sy, tint });
    }
    return out;
  }

  /** A chunk streamed in: remember it so the pool can fill it when near. */
  chunkLoaded(_c: ChunkInfo) {
    // Prop generation happens in rebuild(), where the current centre is known.
  }

  chunkUnloaded(c: ChunkInfo) {
    this.perChunk.delete(this.key(c));
  }

  private centerCX = 0;
  private centerCZ = 0;

  /** Call before a streaming update so prop chunks are filtered by distance. */
  setCenter(centerX: number, centerZ: number, chunkSize = 128) {
    this.centerCX = Math.floor(centerX / chunkSize);
    this.centerCZ = Math.floor(centerZ / chunkSize);
  }

  /** Refill the instanced pools from the resident chunks near the centre. */
  rebuild(centerX: number, centerZ: number, resident: ChunkInfo[] = []) {
    this.setCenter(centerX, centerZ);
    const near = new Set<string>();
    for (const c of resident) {
      const ring = Math.max(Math.abs(c.cx - this.centerCX), Math.abs(c.cz - this.centerCZ));
      if (ring > PROP_RING) continue;
      const k = this.key(c);
      near.add(k);
      if (!this.perChunk.has(k)) {
        const props = this.generate(c);
        this.perChunk.set(k, props);
        this.addColliders(k, props);
      }
    }
    // Drop pools for chunks that fell out of the near ring.
    for (const k of [...this.perChunk.keys()]) if (!near.has(k)) this.perChunk.delete(k);
    const counts: Record<PropKind, number> = { tree: 0, rock: 0, bush: 0 };
    const farCounts: Record<PropKind, number> = { tree: 0, rock: 0, bush: 0 };
    for (const props of this.perChunk.values()) {
      for (const p of props) {
        // Near/far by distance: the far LOD keeps the silhouette and the tint.
        const isNear = Math.hypot(p.x - centerX, p.z - centerZ) < PropScatter.NEAR_DIST;
        const mesh = isNear ? this.meshes[p.kind] : this.farMeshes[p.kind];
        const tally = isNear ? counts : farCounts;
        const i = tally[p.kind];
        if (i >= CAPACITY[p.kind]) continue;
        _p.set(p.x, p.y, p.z);
        _q.setFromEuler(_e.set(0, p.rot, 0));
        _s.set(p.scale, p.scale * p.sy, p.scale);
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i, _m);
        _c.setRGB(p.tint[0], p.tint[1], p.tint[2]);
        mesh.setColorAt(i, _c);
        tally[p.kind] = i + 1;
      }
    }
    for (const kind of ['tree', 'rock', 'bush'] as PropKind[]) {
      for (const [m, n] of [[this.meshes[kind], counts[kind]], [this.farMeshes[kind], farCounts[kind]]] as const) {
        m.count = n;
        m.visible = n > 0;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
      }
    }
  }

  private addColliders(key: string, props: PropInstance[]) {
    if (this.collided.has(key)) return;
    this.collided.add(key);
    for (const p of props) {
      if (p.kind === 'bush') continue;
      const y = this.hf.height(p.x, p.z);
      if (p.kind === 'tree') this.collision.addCyl(p.x, p.z, 0.24 * p.scale, y, y + 3.6 * p.scale * p.sy, 'wood', 'tree');
      else this.collision.addCyl(p.x, p.z, 0.7 * p.scale, y - 0.3, y + 0.6 * p.scale * p.sy, 'stone', 'rock');
    }
  }

  get instanceCount() {
    let n = 0;
    for (const m of [...Object.values(this.meshes), ...Object.values(this.farMeshes)]) n += m.count;
    return n;
  }

  /** Pools that actually draw this frame (near + far). */
  get drawCount() {
    let n = 0;
    for (const m of [...Object.values(this.meshes), ...Object.values(this.farMeshes)]) if (m.count > 0) n++;
    return n;
  }

  /** Exact triangles across the near and far pools. */
  get triangleCount() {
    let t = 0;
    for (const m of [...Object.values(this.meshes), ...Object.values(this.farMeshes)]) {
      if (!m.count) continue;
      const geo = m.geometry;
      t += ((geo.index ? geo.index.count : geo.attributes.position.count) / 3) * m.count;
    }
    return t;
  }
}
