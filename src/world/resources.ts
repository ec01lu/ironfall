import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../core/collision';
import { ItemId } from '../items/items';
import { clamp01 } from '../core/utils';
import { Heightfield, LOCATIONS } from '../world/heightfield';
import { ChunkInfo, createWorldApi, ResourceKind, WorldApi } from './api';
import { ScatterPlanner, ScatterSeed } from '../survival/scatter';

export type NodeType = 'tree' | 'boulder' | 'metal' | 'sulfur' | 'hemp' | 'berry' | 'barrel' | 'crate';

export interface NodeYield {
  id: ItemId;
  count: number;
}

interface NodeBase {
  id: number;
  /** Stable identity from the scatter planner; survives chunk reloads. */
  key: string;
  type: NodeType;
  x: number;
  z: number;
  y: number;
  scale: number;
  rot: number;
  hp: number;
  maxHp: number;
  dead: boolean;
  respawn: number;
  shake: number;
  /** Slot in the near (full detail) pool, -1 when it lives in the far pool. */
  instance: number;
  /** Slot in the far (cheap LOD) pool, -1 when it lives in the near pool. */
  farInstance: number;
  /** Which pool holds this node right now. */
  pool: 'near' | 'far' | 'none';
  /** Stump instance for a felled tree, -1 when none. */
  stumpInstance: number;
  /** False when the node exists in a chunk but has no instance slot. */
  active: boolean;
  /** Biome colour tint, multiplied with the damage tint. */
  tint: THREE.Color;
  collider: any;
  seed: number;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/** Seconds until a harvested node grows back, by node type. */
function respawnDelay(type: NodeType) {
  if (type === 'crate') return 420;
  if (type === 'barrel') return 320;
  return type === 'berry' ? 100 : type === 'hemp' ? 150 : type === 'tree' ? 240 : 300;
}

function paint(geo: THREE.BufferGeometry, color: THREE.Color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function mergeParts(parts: { geo: THREE.BufferGeometry; color: string }[]) {
  const geos = parts.map((p) => paint(p.geo.index ? p.geo.toNonIndexed() : p.geo, new THREE.Color(p.color)));
  const merged = mergeGeometries(geos, false)!;
  merged.computeVertexNormals();
  return merged;
}

/**
 * Every resource geometry comes as a pair: the near mesh, and a far LOD that
 * keeps the silhouette and the colours but spends a fraction of the faces.
 * Both are built in one function so any random choice (canopy shade, stem
 * colour) is shared and the LOD swap can never change the colour.
 */
export interface GeomSet {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
}

const TREE_SHADES = ['#5c6644', '#6b7048', '#4f5a3a', '#76764d'];
const CANOPY: readonly [number, number, number, number, number, number][] = [
  [0, 3.5, 0, 1.9, 0.42, 1.7],
  [1.0, 3.2, 0.3, 1.1, 0.32, 1.0],
  [-0.85, 3.35, -0.4, 1.2, 0.3, 1.05],
  [0.15, 3.95, 0.1, 1.0, 0.3, 0.9],
];

function makeTreeSet(): GeomSet {
  const near: { geo: THREE.BufferGeometry; color: string }[] = [];
  const far: { geo: THREE.BufferGeometry; color: string }[] = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.22, 3.6, 6);
  trunk.translate(0, 1.8, 0);
  near.push({ geo: trunk, color: '#69503a' });
  const trunkFar = new THREE.CylinderGeometry(0.1, 0.22, 3.6, 4);
  trunkFar.translate(0, 1.8, 0);
  far.push({ geo: trunkFar, color: '#69503a' });
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.03, 0.075, 1.5, 4);
    b.rotateZ(0.8 + i * 0.1);
    b.rotateY(i * 1.7);
    b.translate(Math.cos(i * 1.7) * 0.55, 2.8 + i * 0.16, Math.sin(i * 1.7) * 0.55);
    near.push({ geo: b, color: '#5f4833' });
  }
  // Sparse canopy blobs. One shade per blob, shared by both LODs.
  CANOPY.forEach(([x, y, z, sx, sy, sz], i) => {
    const color = TREE_SHADES[i % TREE_SHADES.length];
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    near.push({ geo: g, color });
    const f = new THREE.IcosahedronGeometry(1, 0);
    f.scale(sx, sy, sz);
    f.translate(x, y, z);
    far.push({ geo: f, color });
  });
  return { near: mergeParts(near), far: mergeParts(far) };
}

function makeStump() {
  const g = new THREE.CylinderGeometry(0.22, 0.28, 0.42, 7);
  g.translate(0, 0.21, 0);
  return paint(g, new THREE.Color('#5b4530'));
}

function makeBoulderSet(ore: 'none' | 'metal' | 'sulfur' = 'none'): GeomSet {
  const body = (detail: number) => {
    const g = new THREE.IcosahedronGeometry(1, detail);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const d = 0.72 + Math.random() * 0.42;
      p.setXYZ(i, p.getX(i) * d, p.getY(i) * d * 0.8, p.getZ(i) * d);
    }
    g.computeVertexNormals();
    return g;
  };
  const near: { geo: THREE.BufferGeometry; color: string }[] = [
    { geo: body(1), color: ore === 'none' ? '#8d8880' : ore === 'metal' ? '#7d7f80' : '#7d7666' },
  ];
  const far: { geo: THREE.BufferGeometry; color: string }[] = [
    { geo: body(0), color: ore === 'none' ? '#8d8880' : ore === 'metal' ? '#7d7f80' : '#7d7666' },
  ];
  if (ore !== 'none') {
    const color = ore === 'metal' ? '#a8794a' : '#cbb44a';
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * 1.2 - 0.2;
      const crystal = new THREE.ConeGeometry(0.09 + Math.random() * 0.1, 0.24 + Math.random() * 0.3, 4);
      crystal.rotateZ(Math.random() * 0.8 - 0.4);
      crystal.rotateX(Math.random() * 0.8 - 0.4);
      crystal.translate(Math.cos(a) * (0.6 + Math.random() * 0.2), b, Math.sin(a) * (0.6 + Math.random() * 0.2));
      near.push({ geo: crystal, color });
    }
    // Far crystals sit on the same ring, just fewer of them.
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const crystal = new THREE.ConeGeometry(0.12, 0.32, 3);
      crystal.translate(Math.cos(a) * 0.68, 0.15 + i * 0.12, Math.sin(a) * 0.68);
      far.push({ geo: crystal, color });
    }
  }
  return { near: mergeParts(near), far: mergeParts(far) };
}

function makeHempSet(): GeomSet {
  const shades = ['#6f7b45', '#7f8a4e', '#61703e'];
  const near: { geo: THREE.BufferGeometry; color: string }[] = [];
  const far: { geo: THREE.BufferGeometry; color: string }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const shade = shades[i % shades.length];
    const stem = new THREE.CylinderGeometry(0.012, 0.02, 1.05, 4);
    stem.rotateZ(0.24);
    stem.rotateY(a);
    stem.translate(Math.cos(a) * 0.16, 0.52, Math.sin(a) * 0.16);
    near.push({ geo: stem, color: '#8f8a55' });
    const leaf = new THREE.ConeGeometry(0.16, 0.5, 5);
    leaf.translate(0, 1.05, 0);
    leaf.rotateZ(0.4);
    leaf.rotateY(a);
    leaf.translate(Math.cos(a) * 0.24, 0.2, Math.sin(a) * 0.24);
    near.push({ geo: leaf, color: shade });
    if (i % 2 === 0) {
      const fStem = new THREE.CylinderGeometry(0.012, 0.02, 1.05, 3);
      fStem.rotateZ(0.24);
      fStem.rotateY(a);
      fStem.translate(Math.cos(a) * 0.16, 0.52, Math.sin(a) * 0.16);
      far.push({ geo: fStem, color: '#8f8a55' });
      const fLeaf = new THREE.ConeGeometry(0.16, 0.5, 4);
      fLeaf.translate(0, 1.05, 0);
      fLeaf.rotateZ(0.4);
      fLeaf.rotateY(a);
      fLeaf.translate(Math.cos(a) * 0.24, 0.2, Math.sin(a) * 0.24);
      far.push({ geo: fLeaf, color: shade });
    }
  }
  return { near: mergeParts(near), far: mergeParts(far) };
}

function makeBerrySet(): GeomSet {
  const bush = (detail: number) => {
    const b = new THREE.IcosahedronGeometry(0.55, detail);
    b.scale(1.2, 0.75, 1.1);
    b.translate(0, 0.45, 0);
    return b;
  };
  const near: { geo: THREE.BufferGeometry; color: string }[] = [{ geo: bush(1), color: '#5a6740' }];
  const far: { geo: THREE.BufferGeometry; color: string }[] = [{ geo: bush(0), color: '#5a6740' }];
  for (let i = 0; i < 10; i++) {
    // Fixed angles: the far berries sit exactly where the near ones did.
    const a = i * 2.399963;
    const b = ((i * 0.37) % 0.7) + 0.2;
    const berry = new THREE.SphereGeometry(0.055, 6, 5);
    berry.translate(Math.cos(a) * 0.5, b, Math.sin(a) * 0.5);
    near.push({ geo: berry, color: '#a33b4a' });
    if (i < 4) {
      const f = new THREE.SphereGeometry(0.055, 4, 3);
      f.translate(Math.cos(a) * 0.5, b, Math.sin(a) * 0.5);
      far.push({ geo: f, color: '#a33b4a' });
    }
  }
  return { near: mergeParts(near), far: mergeParts(far) };
}

function makeBarrelSet(): GeomSet {
  const near: { geo: THREE.BufferGeometry; color: string }[] = [];
  const far: { geo: THREE.BufferGeometry; color: string }[] = [];
  const body = new THREE.CylinderGeometry(0.38, 0.38, 1.05, 8);
  body.translate(0, 0.52, 0);
  near.push({ geo: body, color: '#7a4a30' });
  const bodyFar = new THREE.CylinderGeometry(0.38, 0.38, 1.05, 5);
  bodyFar.translate(0, 0.52, 0);
  far.push({ geo: bodyFar, color: '#7a4a30' });
  for (const y of [0.16, 0.52, 0.88]) {
    const band = new THREE.CylinderGeometry(0.405, 0.405, 0.07, 8);
    band.translate(0, y, 0);
    near.push({ geo: band, color: '#4a3428' });
  }
  const bandFar = new THREE.CylinderGeometry(0.405, 0.405, 0.07, 5);
  bandFar.translate(0, 0.52, 0);
  far.push({ geo: bandFar, color: '#4a3428' });
  const lid = new THREE.CylinderGeometry(0.35, 0.35, 0.04, 8);
  lid.translate(0, 1.05, 0);
  near.push({ geo: lid, color: '#5c4030' });
  const lidFar = new THREE.CylinderGeometry(0.35, 0.35, 0.04, 5);
  lidFar.translate(0, 1.05, 0);
  far.push({ geo: lidFar, color: '#5c4030' });
  return { near: mergeParts(near), far: mergeParts(far) };
}

function makeCrateSet(): GeomSet {
  const near: { geo: THREE.BufferGeometry; color: string }[] = [];
  const body = new THREE.BoxGeometry(0.95, 0.8, 0.95);
  body.translate(0, 0.4, 0);
  near.push({ geo: body, color: '#5a6242' });
  for (const [w, h, d, x, y, z] of [
    [1.02, 0.1, 1.02, 0, 0.06, 0], [1.02, 0.1, 1.02, 0, 0.74, 0],
    [0.1, 0.86, 1.02, -0.46, 0.4, 0], [0.1, 0.86, 1.02, 0.46, 0.4, 0],
  ] as const) {
    const edge = new THREE.BoxGeometry(w, h, d);
    edge.translate(x, y, z);
    near.push({ geo: edge, color: '#3e442e' });
  }
  const mark = new THREE.BoxGeometry(0.18, 0.18, 1.0);
  mark.translate(0, 0.42, 0);
  near.push({ geo: mark, color: '#c9a23a' });
  // Far: one box with the crate's body colour.
  const farBody = new THREE.BoxGeometry(1.0, 0.86, 1.0);
  farBody.translate(0, 0.43, 0);
  return { near: mergeParts(near), far: mergeParts([{ geo: farBody, color: '#5a6242' }]) };
}

export class ResourceField {
  nodes: NodeBase[] = [];
  private nextId = 1;
  /** Near pool: full detail, and the only one that casts real shadows. */
  private inst: Record<string, THREE.InstancedMesh> = {};
  /** Far pool: cheap LOD twin of each type, same material and colours. */
  private farInst: Record<string, THREE.InstancedMesh> = {};
  private counts: Record<string, number> = {};
  private farCounts: Record<string, number> = {};
  private stumpInst!: THREE.InstancedMesh;
  private stumpCount = 0;
  private time = 0;
  /** Nodes within this distance of the player keep the near mesh. */
  private static NEAR_DIST = 100;
  /** Hysteresis so a node on the boundary does not flip every step. */
  private static NEAR_HYST = 12;
  /** Re-split the pools once the player has moved this far. */
  private static RESPLIT_STEP = 12;
  private center = new THREE.Vector2(0, 0);
  private splitCenter = new THREE.Vector2(1e9, 1e9);

  private world: WorldApi;
  private planner: ScatterPlanner;
  private unsub: (() => void) | null = null;
  /** Materialised chunks, keyed "cx:cz" (plus the permanent spawn kit). */
  private chunks = new Map<string, NodeBase[]>();
  /** Every node ever materialised, by stable key, so colliders and state survive reloads. */
  private cache = new Map<string, NodeBase>();
  /** Harvest state for nodes that may not be loaded right now. */
  private state = new Map<string, { hp: number; dead: boolean; respawn: number }>();
  private batch = 0;
  private batchDirty = false;
  /** Chunks at or below this LOD get real nodes; farther ones stay empty. */
  private detailLod = 1;

  constructor(
    private scene: THREE.Scene,
    _hf: Heightfield,
    private collision: CollisionWorld,
    private onShadowDirty: (() => void) | null = null,
    world?: WorldApi
  ) {
    this.world = world ?? createWorldApi(_hf);
    this.planner = new ScatterPlanner(this.world);
    this.buildInstances();
    this.registerChunks();
    this.spawnKit();
  }

  /** Point the field at the shared world instance (the lead wires this once the world lands). */
  attachWorld(world: WorldApi) {
    this.unsub?.();
    this.chunks.clear();
    this.state.clear();
    this.world = world;
    this.planner = new ScatterPlanner(world);
    this.registerChunks();
    this.spawnKit();
    this.rebuild();
  }

  /** Stop following chunks (only needed when the field is torn down). */
  dispose() {
    this.unsub?.();
    this.unsub = null;
  }

  private makeInst(name: string, geo: THREE.BufferGeometry, count: number, cast = true, farGeo: THREE.BufferGeometry = geo) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.02,
      flatShading: true,
    });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.castShadow = cast;
    inst.receiveShadow = true;
    inst.frustumCulled = false;
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    inst.count = 0;
    inst.name = `resources-${name}`;
    this.scene.add(inst);
    this.inst[name] = inst;
    this.counts[name] = 0;
    // The far pool never casts: the sun shadow camera only spans 85m around
    // the player, so a node past 100m can put no shadow on screen - it would
    // just be vertex work inside the shadow pass.
    const far = new THREE.InstancedMesh(farGeo, mat, count);
    far.castShadow = false;
    far.receiveShadow = true;
    far.frustumCulled = false;
    far.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    far.count = 0;
    far.name = `resources-far-${name}`;
    this.scene.add(far);
    this.farInst[name] = far;
    this.farCounts[name] = 0;
    return inst;
  }

  private buildInstances() {
    // Capacities are headroom, not cost: count is set to the live node count
    // on every rebuild, so empty slots are never drawn. Each pool keeps the
    // old capacity, so the near/far split can never drop a node.
    const sets: Record<string, GeomSet> = {
      tree: makeTreeSet(),
      boulder: makeBoulderSet(),
      metal: makeBoulderSet('metal'),
      sulfur: makeBoulderSet('sulfur'),
      hemp: makeHempSet(),
      berry: makeBerrySet(),
      barrel: makeBarrelSet(),
      crate: makeCrateSet(),
    };
    const caps: Record<string, number> = { tree: 500, boulder: 420, metal: 220, sulfur: 220, hemp: 300, berry: 260, barrel: 90, crate: 40 };
    const cast: Record<string, boolean> = { hemp: false, berry: false };
    for (const [name, set] of Object.entries(sets)) {
      this.makeInst(name, set.near, caps[name], cast[name] ?? true, set.far);
    }
    const stump = new THREE.InstancedMesh(
      makeStump(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }),
      500
    );
    stump.castShadow = true;
    stump.frustumCulled = false;
    stump.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stump.count = 0;
    this.scene.add(stump);
    this.stumpInst = stump;
  }

  /* ------------------------- streaming ------------------------- */

  private registerChunks() {
    this.batch++;
    this.unsub = this.world.registerChunkConsumer({
      id: 'resource-field',
      onChunkLoad: (c) => this.loadChunk(c),
      onChunkUnload: (c) => this.unloadChunk(c),
    });
    this.batch--;
    if (this.batchDirty) {
      this.batchDirty = false;
      this.rebuild();
    }
  }

  private chunkKey(c: ChunkInfo) {
    return `${c.cx}:${c.cz}`;
  }

  private loadChunk(c: ChunkInfo) {
    if (c.lod > this.detailLod) return;
    const key = this.chunkKey(c);
    if (this.chunks.has(key)) return;
    const seeds = this.planner.nodesForChunk(c);
    const list: NodeBase[] = [];
    const materialize = (node: NodeBase | null) => {
      if (!node) return;
      if (c.lod <= 0) {
        if (!node.collider) node.collider = this.addCollider(node);
        else node.collider.enabled = true;
      }
      list.push(node);
    };
    for (const seed of seeds) materialize(this.nodeFor(seed));
    // Rust's road loop: barrels and the odd military crate between monuments.
    for (const loot of this.planner.roadLootForChunk(c)) {
      materialize(this.nodeFor({ key: loot.key, kind: loot.type, x: loot.x, z: loot.z, scale: loot.scale, rot: loot.rot }));
    }
    this.chunks.set(key, list);
    this.touch();
  }

  private unloadChunk(c: ChunkInfo) {
    const key = this.chunkKey(c);
    const list = this.chunks.get(key);
    if (!list) return;
    for (const n of list) {
      if (n.collider) n.collider.enabled = false;
      n.active = false;
    }
    this.chunks.delete(key);
    this.touch();
  }

  private touch() {
    if (this.batch > 0) this.batchDirty = true;
    else this.rebuild();
  }

  /** A permanent starter cluster around the spawn site so the first minute has resources. */
  private spawnKit() {
    const spawn = (this.world as WorldApi & { spawn?: () => { x: number; z: number } }).spawn?.();
    const site = this.world.siteFor('spawn') ?? this.world.sites()[0];
    const cx = spawn?.x ?? site?.x ?? 0;
    const cz = spawn?.z ?? site?.z ?? 0;
    this.center.set(cx, cz);
    const kit: { kind: ResourceKind; dx: number; dz: number; s: number }[] = [
      { kind: 'tree', dx: -16, dz: -14, s: 1.1 },
      { kind: 'tree', dx: -22, dz: -6, s: 0.95 },
      { kind: 'tree', dx: -10, dz: -22, s: 1.05 },
      { kind: 'boulder', dx: 16, dz: -18, s: 1.2 },
      { kind: 'boulder', dx: 21, dz: -12, s: 0.9 },
      { kind: 'hemp', dx: -8, dz: -12, s: 1.1 },
      { kind: 'berry', dx: 8, dz: -14, s: 1.0 },
      { kind: 'metal', dx: 26, dz: -25, s: 1.0 },
      { kind: 'sulfur', dx: 30, dz: -30, s: 0.9 },
    ];
    const list: NodeBase[] = [];
    kit.forEach((k, i) => {
      const x = cx + k.dx;
      const z = cz + k.dz;
      const node = this.nodeFor({ key: `spawn:${k.kind}:${i}`, kind: k.kind, x, z, scale: k.s, rot: i * 1.7 });
      if (!node) return;
      if (!node.collider) node.collider = this.addCollider(node);
      else node.collider.enabled = true;
      list.push(node);
    });
    this.chunks.set('spawn', list);
  }

  private addCollider(n: NodeBase) {
    if (n.type === 'barrel') return this.collision.addCyl(n.x, n.z, 0.42 * n.scale, n.y, n.y + 1.1 * n.scale, 'metal', 'barrel');
    if (n.type === 'crate') return this.collision.addCyl(n.x, n.z, 0.62 * n.scale, n.y, n.y + 0.9 * n.scale, 'metal', 'crate');
    if (n.type === 'tree') return this.collision.addCyl(n.x, n.z, 0.3 * n.scale, n.y, n.y + 3.4 * n.scale, 'wood', 'tree');
    if (n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur') {
      return this.collision.addCyl(n.x, n.z, 0.85 * n.scale, n.y, n.y + 0.95 * n.scale, 'stone', 'rock');
    }
    return this.collision.addCyl(n.x, n.z, 0.42 * n.scale, n.y, n.y + 0.75 * n.scale, 'wood', 'bush');
  }

  /** Per-biome tint so the same low-poly mesh reads differently per region. */
  private tintFor(x: number, z: number) {
    const c = new THREE.Color(1, 1, 1);
    switch (this.world.biomeAt(x, z).id) {
      case 'forest': c.setRGB(0.86, 1.02, 0.82); break;
      case 'rock': c.setRGB(0.92, 0.92, 0.98); break;
      case 'sand': c.setRGB(1.06, 0.97, 0.82); break;
      case 'scrub': c.setRGB(1.0, 1.0, 0.88); break;
      case 'coast': c.setRGB(0.94, 1.02, 0.9); break;
      case 'tundra': c.setRGB(0.9, 0.98, 1.02); break;
      case 'badlands': c.setRGB(1.08, 0.94, 0.8); break;
      case 'marsh': c.setRGB(0.88, 1.02, 0.86); break;
      case 'ash': c.setRGB(0.86, 0.86, 0.88); break;
      case 'autumn': c.setRGB(1.06, 0.92, 0.74); break;
      default: break;
    }
    return c;
  }

  private maxHpFor(type: NodeType) {
    if (type === 'barrel') return 45;
    if (type === 'crate') return 80;
    return type === 'tree' ? 110 : type === 'boulder' ? 130 : type === 'metal' || type === 'sulfur' ? 150 : type === 'hemp' ? 45 : 25;
  }

  /** Get or create the node for a scatter seed, restoring any saved state. */
  private nodeFor(seed: { key: string; kind: NodeType; x: number; z: number; scale: number; rot: number }): NodeBase | null {
    const cached = this.cache.get(seed.key);
    if (cached) return cached;
    const maxHp = this.maxHpFor(seed.kind);
    const node: NodeBase = {
      id: this.nextId++,
      key: seed.key,
      type: seed.kind,
      x: seed.x,
      z: seed.z,
      y: this.world.heightAt(seed.x, seed.z),
      scale: seed.scale,
      rot: seed.rot,
      hp: maxHp,
      maxHp,
      dead: false,
      respawn: 0,
      shake: 0,
      instance: -1,
      farInstance: -1,
      pool: 'none',
      stumpInstance: -1,
      active: false,
      tint: this.tintFor(seed.x, seed.z),
      collider: null,
      seed: Math.abs(Math.sin(seed.x * 12.9898 + seed.z * 78.233)) * 1000,
    };
    const st = this.state.get(seed.key);
    if (st) {
      node.hp = st.hp;
      node.dead = st.dead;
      node.respawn = st.respawn;
    }
    this.cache.set(seed.key, node);
    return node;
  }

  /**
   * Compact every live node into the instance buffers. Runs on chunk changes,
   * save loads and every RESPLIT_STEP metres of movement. Each node goes to the
   * near pool (full mesh) or the far pool (LOD) by its distance to the player.
   */
  private rebuild() {
    const nodes: NodeBase[] = [];
    for (const key of Object.keys(this.inst)) {
      this.counts[key] = 0;
      this.farCounts[key] = 0;
    }
    let stumpCount = 0;
    const stumpCap = this.stumpInst.instanceMatrix.count;
    this.stumpCount = 0;
    this.splitCenter.copy(this.center);
    const chunkKeys = [...this.chunks.keys()].sort();
    for (const ck of chunkKeys) {
      const list = this.chunks.get(ck)!;
      for (const n of list) {
        if (!this.inst[n.type] || !this.farInst[n.type]) continue;
        const d = Math.hypot(n.x - this.center.x, n.z - this.center.y);
        // Hysteresis: keep the current pool until the node clearly crosses.
        const limit = ResourceField.NEAR_DIST + (n.pool === 'far' ? ResourceField.NEAR_HYST : 0);
        const wantNear = d < limit || n.pool === 'none' && d < ResourceField.NEAR_DIST;
        const pool = wantNear ? 'near' : 'far';
        const counts = wantNear ? this.counts : this.farCounts;
        const cap = (wantNear ? this.inst : this.farInst)[n.type].instanceMatrix.count;
        if (counts[n.type] >= cap) {
          n.active = false;
          n.instance = -1;
          n.farInstance = -1;
          n.pool = 'none';
          continue;
        }
        const i = counts[n.type]++;
        n.active = true;
        n.pool = pool;
        if (wantNear) {
          n.instance = i;
          n.farInstance = -1;
        } else {
          n.instance = -1;
          n.farInstance = i;
        }
        if (n.type === 'tree' && n.dead) {
          n.stumpInstance = stumpCount < stumpCap ? stumpCount++ : -1;
        } else {
          n.stumpInstance = -1;
        }
        nodes.push(n);
      }
    }
    for (const [type, inst] of Object.entries(this.inst)) {
      inst.count = this.counts[type];
      inst.visible = inst.count > 0;
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      const far = this.farInst[type];
      far.count = this.farCounts[type];
      far.visible = far.count > 0;
      far.instanceMatrix.needsUpdate = true;
      if (far.instanceColor) far.instanceColor.needsUpdate = true;
    }
    this.stumpCount = stumpCount;
    this.stumpInst.count = stumpCount;
    this.stumpInst.instanceMatrix.needsUpdate = true;
    this.nodes = nodes;
    for (const n of nodes) this.writeNode(n);
  }

  /** Write one node's transform and damage tint into its instance slot. */
  private writeNode(n: NodeBase) {
    const pool = n.pool === 'far' ? this.farInst : this.inst;
    const inst = pool[n.type];
    const slot = n.pool === 'far' ? n.farInstance : n.instance;
    if (!inst || !n.active || n.pool === 'none' || slot < 0) return;
    const dead = n.dead;
    if (n.type === 'tree') {
      const s = dead ? 0.0001 : n.scale;
      _p.set(n.x, n.y, n.z);
      _e.set(0, n.rot, n.shake > 0 ? Math.sin(this.time * 34 + n.seed) * n.shake * 0.03 : 0);
      _q.setFromEuler(_e);
      _s.set(s, s, s);
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(slot, _m);
      if (n.stumpInstance >= 0) {
        if (dead) {
          _p.set(n.x, n.y - 0.02, n.z);
          _e.set(0, n.rot, 0);
          _q.setFromEuler(_e);
          _s.set(n.scale, n.scale, n.scale);
          _m.compose(_p, _q, _s);
        } else {
          _m.makeScale(0, 0, 0);
        }
        this.stumpInst.setMatrixAt(n.stumpInstance, _m);
        this.stumpInst.instanceMatrix.needsUpdate = true;
      }
    } else {
      _p.set(n.x, n.y, n.z);
      _e.set(0, n.rot, n.shake > 0 ? Math.sin(this.time * 30 + n.seed) * n.shake * 0.02 : 0);
      _q.setFromEuler(_e);
      let s = dead ? 0.0001 : n.scale;
      if (dead && (n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur')) s = n.scale * 0.34;
      _s.set(s, s * (n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur' ? 0.9 : 1), s);
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(slot, _m);
    }
    inst.instanceMatrix.needsUpdate = true;
    const f = clamp01(n.hp / n.maxHp);
    _c.setRGB(0.55 + f * 0.45, 0.55 + f * 0.45, 0.55 + f * 0.45).multiply(n.tint);
    inst.setColorAt(slot, _c);
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }

  /* ------------------------- gameplay ------------------------- */

  /**
   * Closest node under the melee ray. The ray is intersected with the node's
   * vertical cylinder and height band together; checking the ray height only
   * at the cylinder's horizontal entry misses short nodes at arm's length,
   * where the ray is still above the boulder when it crosses the radius.
   */
  pick(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 2.9): NodeBase | null {
    let best: NodeBase | null = null;
    let bestT = maxDist;
    for (const n of this.nodes) {
      if (n.dead) continue;
      const height = n.type === 'tree' ? 4.2 * n.scale : n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur' ? 1.1 * n.scale : n.type === 'barrel' ? 1.1 : n.type === 'crate' ? 0.85 : 0.9;
      const y0 = n.y - 0.25, y1 = n.y + height + 0.35;
      const rad = n.type === 'tree' ? 0.42 : (n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur') ? 1.0 * n.scale : n.type === 'barrel' ? 0.48 * n.scale : n.type === 'crate' ? 0.68 * n.scale : 0.55;
      const ox = origin.x - n.x, oz = origin.z - n.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      let hEnter = -Infinity;
      let hExit = Infinity;
      if (a > 1e-7) {
        const b = 2 * (ox * dir.x + oz * dir.z);
        const c = ox * ox + oz * oz - rad * rad;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const root = Math.sqrt(disc);
        hEnter = (-b - root) / (2 * a);
        hExit = (-b + root) / (2 * a);
      } else if (ox * ox + oz * oz > rad * rad) {
        continue;
      }
      let vEnter = -Infinity;
      let vExit = Infinity;
      if (Math.abs(dir.y) > 1e-6) {
        const t0 = (y0 - origin.y) / dir.y;
        const t1 = (y1 - origin.y) / dir.y;
        vEnter = Math.min(t0, t1);
        vExit = Math.max(t0, t1);
      } else if (origin.y < y0 || origin.y > y1) {
        continue;
      }
      const t = Math.max(hEnter, vEnter, 0);
      if (t > Math.min(hExit, vExit) || t >= bestT) continue;
      bestT = t;
      best = n;
    }
    return best;
  }

  harvest(node: NodeBase, tool: 'hatchet' | 'pickaxe' | 'rock' | 'hands' | 'none', _hitDir: THREE.Vector3): NodeYield[] {
    if (node.dead || !node.active) return [];
    // The game calls bare hands 'none' (no tool in hand); same fist.
    if (tool === 'none') tool = 'hands';
    let damage = 7;
    let yields: { id: ItemId; count: number }[] = [];
    const scale = node.scale;
    if (node.type === 'tree') {
      if (tool === 'hatchet') { damage = 34 * scale; yields = [{ id: 'wood', count: Math.round(12 * scale) }]; }
      else if (tool === 'pickaxe') { damage = 10; yields = [{ id: 'wood', count: 3 }]; }
      else if (tool === 'rock') { damage = 18; yields = [{ id: 'wood', count: 6 }]; }
      else if (tool === 'hands') { damage = 13; yields = [{ id: 'wood', count: 4 }]; }
      else { damage = 6; yields = [{ id: 'wood', count: 2 }]; }
    } else if (node.type === 'boulder') {
      if (tool === 'pickaxe') { damage = 30 * scale; yields = [{ id: 'stone', count: Math.round(13 * scale) }]; }
      else if (tool === 'hatchet') { damage = 12; yields = [{ id: 'stone', count: 3 }]; }
      else if (tool === 'rock') { damage = 20; yields = [{ id: 'stone', count: 8 }]; }
      else if (tool === 'hands') { damage = 11; yields = [{ id: 'stone', count: 3 }]; }
      else { damage = 5; yields = [{ id: 'stone', count: 1 }]; }
    } else if (node.type === 'metal' || node.type === 'sulfur') {
      const ore: ItemId = node.type === 'metal' ? 'metal' : 'sulfur';
      if (tool === 'pickaxe') { damage = 28 * scale; yields = [{ id: ore, count: Math.round(7 * scale) }, { id: 'stone', count: 4 }]; }
      else if (tool === 'hatchet') { damage = 10; yields = [{ id: ore, count: 2 }, { id: 'stone', count: 2 }]; }
      else if (tool === 'rock') { damage = 16; yields = [{ id: ore, count: 3 }, { id: 'stone', count: 2 }]; }
      else if (tool === 'hands') { damage = 8; yields = [{ id: ore, count: 1 }, { id: 'stone', count: 1 }]; }
      else { damage = 5; yields = [{ id: ore, count: 1 }]; }
    } else if (node.type === 'barrel') {
      damage = tool === 'hands' ? 12 : 26;
      yields = [{ id: 'scrap', count: 2 + Math.floor(Math.random() * 3) }];
      if (Math.random() < 0.7) yields.push({ id: Math.random() < 0.5 ? 'ammo9' : 'ammo556', count: 6 + Math.floor(Math.random() * 9) });
      if (Math.random() < 0.25) yields.push({ id: 'wood', count: 4 });
    } else if (node.type === 'crate') {
      damage = tool === 'hands' ? 9 : 24;
      yields = [{ id: 'scrap', count: 4 + Math.floor(Math.random() * 5) }, { id: 'ammo556', count: 15 + Math.floor(Math.random() * 16) }];
      if (Math.random() < 0.3) yields.push({ id: 'medkit', count: 1 });
      else if (Math.random() < 0.4) yields.push({ id: 'bandage', count: 1 });
      if (Math.random() < 0.35) yields.push({ id: 'ration', count: 1 });
    } else if (node.type === 'hemp') {
      damage = 22;
      yields = [{ id: 'cloth', count: 8 + Math.floor(Math.random() * 4) }];
    } else if (node.type === 'berry') {
      damage = 15;
      yields = [{ id: 'berry', count: 2 + Math.floor(Math.random() * 2) }];
    }
    // Gathering follows the biome: a forest gives more wood, a rock field
    // more stone, the coast more berries and hemp.
    const biome = this.world.biomeAt(node.x, node.z).id;
    const rich =
      biome === 'forest' || biome === 'autumn' ? 1.2
        : biome === 'rock' || biome === 'marsh' ? 1.15
          : biome === 'coast' || biome === 'ash' ? 1.1
            : biome === 'badlands' ? 1.05
              : biome === 'tundra' ? 0.92
                : 1;
    if (rich !== 1) yields = yields.map((y) => ({ id: y.id, count: Math.max(1, Math.round(y.count * rich)) }));
    node.hp -= damage;
    node.shake = 0.5;
    if (node.hp <= 0) {
      node.hp = 0;
      node.dead = true;
      node.respawn = respawnDelay(node.type);
      if (node.collider) node.collider.enabled = false;
      // A felled tree leaves a stump even between chunk rebuilds.
      if (node.type === 'tree' && node.stumpInstance < 0 && this.stumpCount < this.stumpInst.instanceMatrix.count) {
        node.stumpInstance = this.stumpCount++;
        this.stumpInst.count = this.stumpCount;
      }
      this.onShadowDirty?.();
    }
    this.state.set(node.key, { hp: node.hp, dead: node.dead, respawn: node.respawn });
    this.writeNode(node);
    return yields;
  }

  update(dt: number, center?: { x: number; z: number }) {
    this.time += dt;
    // Drive the shared world's streaming centre when the game hands us the
    // player position; the WorldApi contract does not expose update().
    if (center) {
      (this.world as WorldApi & { update?: (x: number, z: number) => void }).update?.(center.x, center.z);
      this.center.set(center.x, center.z);
      // Re-split near/far only after a real move, never per frame.
      if (Math.hypot(center.x - this.splitCenter.x, center.z - this.splitCenter.y) > ResourceField.RESPLIT_STEP) {
        this.touch();
      }
    }
    for (const n of this.nodes) {
      if (n.dead) {
        n.respawn -= dt;
        if (n.respawn <= 0) {
          n.dead = false;
          n.hp = n.maxHp;
          n.respawn = 0;
          this.state.delete(n.key);
          if (n.collider) n.collider.enabled = true;
          this.writeNode(n);
          this.onShadowDirty?.();
        }
        continue;
      }
      if (n.shake > 0) {
        n.shake = Math.max(0, n.shake - dt * 2.4);
        this.writeNode(n);
      }
    }
  }

  resetAll() {
    this.state.clear();
    for (const n of this.cache.values()) {
      n.dead = false;
      n.hp = n.maxHp;
      n.shake = 0;
      n.respawn = 0;
      if (n.collider) n.collider.enabled = true;
    }
    this.rebuild();
  }

  serialize() {
    const out = this.nodes.map((n) => ({
      i: n.id,
      k: n.key,
      d: n.dead,
      hp: Math.round(n.hp),
      r: n.dead ? Math.round(n.respawn * 10) / 10 : 0,
    }));
    const loaded = new Set(this.nodes.map((n) => n.key));
    for (const [k, st] of this.state) {
      if (loaded.has(k)) continue;
      out.push({ i: -1, k, d: st.dead, hp: Math.round(st.hp), r: st.dead ? Math.round(st.respawn * 10) / 10 : 0 });
    }
    return out;
  }

  load(data: { i: number; k?: string; d: boolean; hp: number; r?: number }[]) {
    const byId = new Map(this.cache.values() as any);
    for (const d of data) {
      if (d.k) {
        this.state.set(d.k, { hp: d.hp, dead: d.d, respawn: d.d && d.r ? d.r : 0 });
      } else {
        // Legacy save without keys: match the old numeric instance id.
        for (const n of byId.values() as any) {
          if ((n as NodeBase).id === d.i) {
            this.state.set((n as NodeBase).key, { hp: d.hp, dead: d.d, respawn: d.d && d.r ? d.r : 0 });
            break;
          }
        }
      }
    }
    for (const n of this.cache.values()) {
      const st = this.state.get(n.key);
      if (!st) continue;
      n.hp = st.hp;
      n.dead = st.dead;
      n.respawn = st.respawn;
      if (n.collider) n.collider.enabled = !st.dead;
    }
    this.rebuild();
  }
}
