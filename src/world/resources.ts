import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../core/collision';
import { ItemId } from '../items/items';
import { clamp01, mulberry32 } from '../core/utils';
import { distanceToPolyline, Heightfield, LOCATIONS, ROAD } from '../world/heightfield';

export type NodeType = 'tree' | 'boulder' | 'metal' | 'sulfur' | 'hemp' | 'berry';

export interface NodeYield {
  id: ItemId;
  count: number;
}

interface NodeBase {
  id: number;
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
  instance: number;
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

function makeTree() {
  const parts: { geo: THREE.BufferGeometry; color: string }[] = [];
  const trunk = new THREE.CylinderGeometry(0.1, 0.22, 3.6, 6);
  trunk.translate(0, 1.8, 0);
  parts.push({ geo: trunk, color: '#69503a' });
  for (let i = 0; i < 4; i++) {
    const b = new THREE.CylinderGeometry(0.03, 0.075, 1.5, 4);
    b.rotateZ(0.8 + i * 0.1);
    b.rotateY(i * 1.7);
    b.translate(Math.cos(i * 1.7) * 0.55, 2.8 + i * 0.16, Math.sin(i * 1.7) * 0.55);
    parts.push({ geo: b, color: '#5f4833' });
  }
  // Sparse canopy blobs.
  const blobs = [
    [0, 3.5, 0, 1.9, 0.42, 1.7],
    [1.0, 3.2, 0.3, 1.1, 0.32, 1.0],
    [-0.85, 3.35, -0.4, 1.2, 0.3, 1.05],
    [0.15, 3.95, 0.1, 1.0, 0.3, 0.9],
  ];
  for (const [x, y, z, sx, sy, sz] of blobs) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(sx, sy, sz);
    g.translate(x, y, z);
    parts.push({ geo: g, color: iColor() });
  }
  return mergeParts(parts);
}
function iColor() {
  const shades = ['#5c6644', '#6b7048', '#4f5a3a', '#76764d'];
  return shades[(Math.random() * shades.length) | 0];
}

function makeStump() {
  const g = new THREE.CylinderGeometry(0.22, 0.28, 0.42, 7);
  g.translate(0, 0.21, 0);
  return paint(g, new THREE.Color('#5b4530'));
}

function makeBoulder(ore: 'none' | 'metal' | 'sulfur' = 'none') {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const d = 0.72 + Math.random() * 0.42;
    p.setXYZ(i, p.getX(i) * d, p.getY(i) * d * 0.8, p.getZ(i) * d);
  }
  g.computeVertexNormals();
  const parts: { geo: THREE.BufferGeometry; color: string }[] = [{ geo: g, color: ore === 'none' ? '#8d8880' : ore === 'metal' ? '#7d7f80' : '#7d7666' }];
  if (ore !== 'none') {
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * 1.2 - 0.2;
      const crystal = new THREE.ConeGeometry(0.09 + Math.random() * 0.1, 0.24 + Math.random() * 0.3, 4);
      crystal.rotateZ(Math.random() * 0.8 - 0.4);
      crystal.rotateX(Math.random() * 0.8 - 0.4);
      crystal.translate(Math.cos(a) * (0.6 + Math.random() * 0.2), b, Math.sin(a) * (0.6 + Math.random() * 0.2));
      parts.push({ geo: crystal, color: ore === 'metal' ? '#a8794a' : '#cbb44a' });
    }
  }
  return mergeParts(parts);
}

function makeHemp() {
  const parts: { geo: THREE.BufferGeometry; color: string }[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const stem = new THREE.CylinderGeometry(0.012, 0.02, 1.05, 4);
    stem.rotateZ(0.24);
    stem.rotateY(a);
    stem.translate(Math.cos(a) * 0.16, 0.52, Math.sin(a) * 0.16);
    parts.push({ geo: stem, color: '#8f8a55' });
    const leaf = new THREE.ConeGeometry(0.16, 0.5, 5);
    leaf.translate(0, 1.05, 0);
    leaf.rotateZ(0.4);
    leaf.rotateY(a);
    leaf.translate(Math.cos(a) * 0.24, 0.2, Math.sin(a) * 0.24);
    parts.push({ geo: leaf, color: iHemp() });
  }
  return mergeParts(parts);
}
function iHemp() {
  const s = ['#6f7b45', '#7f8a4e', '#61703e'];
  return s[(Math.random() * s.length) | 0];
}

function makeBerry() {
  const parts: { geo: THREE.BufferGeometry; color: string }[] = [];
  const bush = new THREE.IcosahedronGeometry(0.55, 1);
  bush.scale(1.2, 0.75, 1.1);
  bush.translate(0, 0.45, 0);
  parts.push({ geo: bush, color: '#5a6740' });
  for (let i = 0; i < 10; i++) {
    const a = Math.random() * Math.PI * 2;
    const b = Math.random() * 0.7 + 0.2;
    const berry = new THREE.SphereGeometry(0.055, 6, 5);
    berry.translate(Math.cos(a) * 0.5, b, Math.sin(a) * 0.5);
    parts.push({ geo: berry, color: '#a33b4a' });
  }
  return mergeParts(parts);
}

export class ResourceField {
  nodes: NodeBase[] = [];
  private nextId = 1;
  private inst: Record<string, THREE.InstancedMesh> = {};
  private counts: Record<string, number> = {};
  private stumpInst!: THREE.InstancedMesh;
  private stumpCount = 0;
  private time = 0;

  constructor(private scene: THREE.Scene, private hf: Heightfield, private collision: CollisionWorld, private onShadowDirty: (() => void) | null = null) {
    this.buildInstances();
    this.populate();
  }

  private makeInst(name: string, geo: THREE.BufferGeometry, count: number, cast = true) {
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
    this.scene.add(inst);
    this.inst[name] = inst;
    this.counts[name] = 0;
    return inst;
  }

  private buildInstances() {
    this.makeInst('tree', makeTree(), 80);
    this.makeInst('boulder', makeBoulder(), 46);
    this.makeInst('metal', makeBoulder('metal'), 20);
    this.makeInst('sulfur', makeBoulder('sulfur'), 18);
    this.makeInst('hemp', makeHemp(), 30, false);
    this.makeInst('berry', makeBerry(), 22, false);
    const stump = new THREE.InstancedMesh(
      makeStump(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }),
      80
    );
    stump.castShadow = true;
    stump.frustumCulled = false;
    stump.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(stump);
    this.stumpInst = stump;
    // Hide all initial instances.
    for (const key of Object.keys(this.inst)) {
      const inst = this.inst[key];
      for (let i = 0; i < inst.count; i++) {
        _m.makeScale(0, 0, 0);
        inst.setMatrixAt(i, _m);
      }
      inst.instanceMatrix.needsUpdate = true;
    }
    for (let i = 0; i < stump.count; i++) {
      _m.makeScale(0, 0, 0);
      stump.setMatrixAt(i, _m);
    }
    stump.instanceMatrix.needsUpdate = true;
  }

  private addNode(type: NodeType, x: number, z: number, scale = 1) {
    const y = this.hf.height(x, z);
    const name = type;
    const inst = this.inst[name];
    if (!inst || this.counts[name] >= inst.count) return null;
    const idx = this.counts[name]++;
    const maxHp = type === 'tree' ? 110 : type === 'boulder' ? 130 : type === 'metal' || type === 'sulfur' ? 150 : type === 'hemp' ? 45 : 25;
    const node: NodeBase = {
      id: this.nextId++,
      type, x, z, y, scale,
      rot: Math.random() * Math.PI * 2,
      hp: maxHp, maxHp,
      dead: false, respawn: 0, shake: 0,
      instance: idx,
      collider: null,
      seed: Math.random() * 1000,
    };
    if (type === 'tree') {
      node.collider = this.collision.addCyl(x, z, 0.3 * scale, y, y + 3.4 * scale, 'wood', 'tree');
    } else if (type === 'boulder' || type === 'metal' || type === 'sulfur') {
      node.collider = this.collision.addCyl(x, z, 0.85 * scale, y, y + 0.95 * scale, 'stone', 'rock');
    } else if (type === 'hemp' || type === 'berry') {
      node.collider = this.collision.addCyl(x, z, 0.42 * scale, y, y + 0.75 * scale, 'wood', 'bush');
    }
    this.nodes.push(node);
    this.updateNodeMatrix(node);
    return node;
  }

  private updateNodeMatrix(node: NodeBase) {
    const inst = this.inst[node.type];
    if (!inst) return;
    const dead = node.dead;
    if (node.type === 'tree') {
      _p.set(node.x, node.y, node.z);
      _e.set(0, node.rot, node.shake > 0 ? Math.sin(this.time * 34 + node.seed) * node.shake * 0.03 : 0);
      _q.setFromEuler(_e);
      const s = dead ? 0.0001 : node.scale;
      _s.set(s, s, s);
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(node.instance, _m);
      if (dead) {
        _p.set(node.x, node.y - 0.02, node.z);
        _e.set(0, node.rot, 0);
        _q.setFromEuler(_e);
        _s.set(node.scale, node.scale, node.scale);
        _m.compose(_p, _q, _s);
        this.stumpInst.setMatrixAt(node.instance, _m);
        this.stumpInst.instanceMatrix.needsUpdate = true;
        this.stumpCount = Math.max(this.stumpCount, node.instance + 1);
      } else {
        _m.makeScale(0, 0, 0);
        this.stumpInst.setMatrixAt(node.instance, _m);
        this.stumpInst.instanceMatrix.needsUpdate = true;
      }
    } else {
      _p.set(node.x, node.y, node.z);
      _e.set(0, node.rot, node.shake > 0 ? Math.sin(this.time * 30 + node.seed) * node.shake * 0.02 : 0);
      _q.setFromEuler(_e);
      let s = dead ? 0.0001 : node.scale;
      if (dead && (node.type === 'boulder' || node.type === 'metal' || node.type === 'sulfur')) s = node.scale * 0.34;
      _s.set(s, s * (node.type === 'boulder' || node.type === 'metal' || node.type === 'sulfur' ? 0.9 : 1), s);
      _m.compose(_p, _q, _s);
      inst.setMatrixAt(node.instance, _m);
    }
    inst.instanceMatrix.needsUpdate = true;
    const f = clamp01(node.hp / node.maxHp);
    _c.setRGB(0.55 + f * 0.45, 0.55 + f * 0.45, 0.55 + f * 0.45);
    inst.setColorAt(node.instance, _c);
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }

  private populate() {
    const rng = mulberry32(991133);
    const avoid = (x: number, z: number) => {
      if (distanceToPolyline(x, z, ROAD) < 6) return true;
      for (const loc of [LOCATIONS.spawn, LOCATIONS.checkpoint, LOCATIONS.compound, LOCATIONS.ridge, LOCATIONS.village]) {
        if (Math.hypot(x - loc.x, z - loc.z) < 30) return true;
      }
      return false;
    };

    // Trees: clusters in the valley and along the wash.
    for (let i = 0; i < 68; i++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rng() * Math.PI * 2;
        const r = 30 + Math.pow(rng(), 0.7) * 400;
        x = LOCATIONS.compound.x + Math.cos(a) * r;
        z = LOCATIONS.compound.z + Math.sin(a) * r;
        tries++;
      } while ((avoid(x, z) || Math.hypot(x, z) > 460) && tries < 40);
      this.addNode('tree', x, z, 0.8 + rng() * 0.65);
    }
    for (let i = 0; i < 40; i++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rng() * Math.PI * 2;
        const r = 25 + Math.pow(rng(), 0.65) * 400;
        x = LOCATIONS.compound.x + Math.cos(a) * r;
        z = LOCATIONS.compound.z + Math.sin(a) * r;
        tries++;
      } while ((avoid(x, z) || Math.hypot(x, z) > 460) && tries < 40);
      this.addNode('boulder', x, z, 0.65 + rng() * 1.1);
    }
    for (let i = 0; i < 16; i++) {
      const a = rng() * Math.PI * 2;
      const r = 60 + rng() * 340;
      const x = LOCATIONS.compound.x + Math.cos(a) * r;
      const z = LOCATIONS.compound.z + Math.sin(a) * r;
      this.addNode('metal', x, z, 0.8 + rng() * 0.6);
    }
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const r = 80 + rng() * 330;
      const x = LOCATIONS.compound.x + Math.cos(a) * r;
      const z = LOCATIONS.compound.z + Math.sin(a) * r;
      this.addNode('sulfur', x, z, 0.8 + rng() * 0.55);
    }
    for (let i = 0; i < 26; i++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rng() * Math.PI * 2;
        const r = 20 + Math.pow(rng(), 0.7) * 390;
        x = LOCATIONS.compound.x + Math.cos(a) * r;
        z = LOCATIONS.compound.z + Math.sin(a) * r;
        tries++;
      } while ((avoid(x, z) || Math.hypot(x, z) > 455) && tries < 30);
      this.addNode('hemp', x, z, 0.9 + rng() * 0.5);
    }
    for (let i = 0; i < 18; i++) {
      let x = 0, z = 0, tries = 0;
      do {
        const a = rng() * Math.PI * 2;
        const r = 20 + Math.pow(rng(), 0.7) * 360;
        x = LOCATIONS.compound.x + Math.cos(a) * r;
        z = LOCATIONS.compound.z + Math.sin(a) * r;
        tries++;
      } while ((avoid(x, z) || Math.hypot(x, z) > 440) && tries < 30);
      this.addNode('berry', x, z, 0.9 + rng() * 0.45);
    }
    // Some guaranteed resources near the FOB so the loop starts immediately.
    const fx = LOCATIONS.spawn.x, fz = LOCATIONS.spawn.z;
    this.addNode('tree', fx - 16, fz - 14, 1.1);
    this.addNode('tree', fx - 22, fz - 6, 0.95);
    this.addNode('tree', fx - 10, fz - 22, 1.05);
    this.addNode('boulder', fx + 16, fz - 18, 1.2);
    this.addNode('boulder', fx + 21, fz - 12, 0.9);
    this.addNode('hemp', fx - 8, fz - 12, 1.1);
    this.addNode('berry', fx + 8, fz - 14, 1.0);
    this.addNode('metal', fx + 26, fz - 25, 1.0);
  }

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
      const height = n.type === 'tree' ? 4.2 * n.scale : n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur' ? 1.1 * n.scale : 0.9;
      const y0 = n.y - 0.25, y1 = n.y + height + 0.35;
      // Generous radius for foliage and boulders.
      const rad = n.type === 'tree' ? 0.42 : (n.type === 'boulder' || n.type === 'metal' || n.type === 'sulfur') ? 1.0 * n.scale : 0.55;
      const ox = origin.x - n.x, oz = origin.z - n.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      // Interval of t spent inside the horizontal (infinite) cylinder.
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
      // Interval of t spent inside the node's height band.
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
      // A hit is the first t where both intervals overlap in front of the camera.
      const t = Math.max(hEnter, vEnter, 0);
      if (t > Math.min(hExit, vExit) || t >= bestT) continue;
      bestT = t;
      best = n;
    }
    return best;
  }

  harvest(node: NodeBase, tool: 'hatchet' | 'pickaxe' | 'rock' | 'none', hitDir: THREE.Vector3): NodeYield[] {
    if (node.dead) return [];
    let damage = 7;
    let yields: { id: ItemId; count: number }[] = [];
    const scale = node.scale;
    if (node.type === 'tree') {
      if (tool === 'hatchet') { damage = 34 * scale; yields = [{ id: 'wood', count: Math.round(12 * scale) }]; }
      else if (tool === 'pickaxe') { damage = 10; yields = [{ id: 'wood', count: 3 }]; }
      else if (tool === 'rock') { damage = 18; yields = [{ id: 'wood', count: 6 }]; }
      else { damage = 6; yields = [{ id: 'wood', count: 2 }]; }
    } else if (node.type === 'boulder') {
      if (tool === 'pickaxe') { damage = 30 * scale; yields = [{ id: 'stone', count: Math.round(13 * scale) }]; }
      else if (tool === 'hatchet') { damage = 12; yields = [{ id: 'stone', count: 3 }]; }
      else if (tool === 'rock') { damage = 20; yields = [{ id: 'stone', count: 8 }]; }
      else { damage = 5; yields = [{ id: 'stone', count: 1 }]; }
    } else if (node.type === 'metal' || node.type === 'sulfur') {
      const ore: ItemId = node.type === 'metal' ? 'metal' : 'sulfur';
      if (tool === 'pickaxe') { damage = 28 * scale; yields = [{ id: ore, count: Math.round(7 * scale) }, { id: 'stone', count: 4 }]; }
      else if (tool === 'hatchet') { damage = 10; yields = [{ id: ore, count: 2 }, { id: 'stone', count: 2 }]; }
      else if (tool === 'rock') { damage = 16; yields = [{ id: ore, count: 3 }, { id: 'stone', count: 2 }]; }
      else { damage = 5; yields = [{ id: ore, count: 1 }]; }
    } else if (node.type === 'hemp') {
      damage = 22;
      yields = [{ id: 'cloth', count: 8 + Math.floor(Math.random() * 4) }];
    } else if (node.type === 'berry') {
      damage = 15;
      yields = [{ id: 'berry', count: 2 + Math.floor(Math.random() * 2) }];
    }
    node.hp -= damage;
    node.shake = 0.5;
    if (node.hp <= 0) {
      node.hp = 0;
      node.dead = true;
      node.respawn = respawnDelay(node.type);
      if (node.collider) node.collider.enabled = false;
      // The node just left the scene: its shadow must not stay behind.
      this.onShadowDirty?.();
    }
    this.updateNodeMatrix(node);
    return yields;
  }

  update(dt: number) {
    this.time += dt;
    for (const n of this.nodes) {
      if (n.dead) {
        n.respawn -= dt;
        if (n.respawn <= 0) {
          n.dead = false;
          n.hp = n.maxHp;
          if (n.collider) n.collider.enabled = true;
          this.updateNodeMatrix(n);
          this.onShadowDirty?.();
        }
        continue;
      }
      if (n.shake > 0) {
        n.shake = Math.max(0, n.shake - dt * 2.4);
        this.updateNodeMatrix(n);
      }
    }
    // Nothing else to do: updateNodeMatrix() flags the instance buffer exactly
    // when it writes a matrix, so the GPU only re-uploads on change.
  }

  resetAll() {
    for (const n of this.nodes) {
      n.dead = false;
      n.hp = n.maxHp;
      n.shake = 0;
      n.respawn = 0;
      if (n.collider) n.collider.enabled = true;
      this.updateNodeMatrix(n);
    }
  }

  serialize() {
    return this.nodes.map((n) => ({
      i: n.id,
      d: n.dead,
      hp: Math.round(n.hp),
      // Remaining regrow timer, so abort/continue cannot farm a harvested node.
      r: n.dead ? Math.round(n.respawn * 10) / 10 : 0,
    }));
  }

  load(data: { i: number; d: boolean; hp: number; r?: number }[]) {
    const map = new Map(data.map((d) => [d.i, d]));
    for (const n of this.nodes) {
      const d = map.get(n.id);
      if (!d) continue;
      n.hp = d.hp;
      n.dead = d.d;
      if (n.dead) {
        n.respawn = typeof d.r === 'number' && d.r > 0 ? d.r : respawnDelay(n.type);
        if (n.collider) n.collider.enabled = false;
      } else {
        n.respawn = 0;
        if (n.collider) n.collider.enabled = true;
      }
      this.updateNodeMatrix(n);
    }
  }
}
