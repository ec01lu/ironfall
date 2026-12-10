import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../core/collision';
import { woodTexture, spriteTexture } from '../core/textures';
import { Heightfield } from '../world/heightfield';
import { createWorldApi, WorldApi } from '../world/api';
import { clamp, clamp01 } from '../core/utils';
import { Player } from '../entities/player';

export type BuildType =
  | 'foundation' | 'wall' | 'doorway' | 'ceiling' | 'barricade'
  | 'campfire' | 'sleeping_bag' | 'workbench';

export interface BuildDef {
  type: BuildType;
  name: string;
  desc: string;
  cost: { wood?: number; stone?: number; metal?: number; cloth?: number };
  key: string;
  label: string;
}

export const BUILD_DEFS: Record<BuildType, BuildDef> = {
  foundation: { type: 'foundation', name: 'Foundation', desc: 'A flat 4×4 m base for your shelter.', cost: { wood: 40 }, key: 'F', label: 'BASE' },
  wall: { type: 'wall', name: 'Wall', desc: 'Solid cover. 4 m wide, 2.8 m tall.', cost: { wood: 30 }, key: 'W', label: 'WALL' },
  doorway: { type: 'doorway', name: 'Doorway', desc: 'A wall with a walk-through opening.', cost: { wood: 25 }, key: 'D', label: 'DOOR' },
  ceiling: { type: 'ceiling', name: 'Roof', desc: 'Covers a 4×4 m cell. Keeps the sun off.', cost: { wood: 35 }, key: 'R', label: 'ROOF' },
  barricade: { type: 'barricade', name: 'Barricade', desc: 'Low wooden cover.', cost: { wood: 20 }, key: 'B', label: 'COVER' },
  campfire: { type: 'campfire', name: 'Campfire', desc: 'Warmth and light. A place to rest.', cost: { wood: 20, stone: 12 }, key: 'C', label: 'FIRE' },
  sleeping_bag: { type: 'sleeping_bag', name: 'Sleeping Bag', desc: 'Sets your respawn point.', cost: { cloth: 20, wood: 10 }, key: 'S', label: 'BED' },
  workbench: { type: 'workbench', name: 'Workbench', desc: 'Unlocks advanced crafting nearby.', cost: { wood: 80, stone: 50, metal: 15 }, key: 'K', label: 'BENCH' },
};

interface Piece {
  id: number;
  type: BuildType;
  x: number;
  z: number;
  y: number;
  rot: number;
  mesh: THREE.Object3D;
  flame?: THREE.Sprite;
  light?: THREE.PointLight;
  colliders: any[];
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();

function colorBox(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateX(rx);
  g.rotateY(ry);
  g.rotateZ(rz);
  g.translate(x, y, z);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function mergeAll(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  return g;
}

const WOOD = '#8a6a44';
const WOOD_LIGHT = '#a08054';
const WOOD_DARK = '#5f4930';
const STONE = '#8b877d';

function foundationGeo() {
  const parts: THREE.BufferGeometry[] = [
    colorBox(4, 0.12, 4, '#8a7350', 0, 0.06, 0),
    colorBox(4.05, 0.16, 0.14, WOOD_DARK, 0, 0.16, -1.98),
    colorBox(4.05, 0.16, 0.14, WOOD_DARK, 0, 0.16, 1.98),
    colorBox(0.14, 0.16, 4, WOOD_DARK, -1.98, 0.16, 0),
    colorBox(0.14, 0.16, 4, WOOD_DARK, 1.98, 0.16, 0),
  ];
  for (let i = 0; i < 5; i++) parts.push(colorBox(0.75, 0.05, 3.7, i % 2 ? '#96794f' : '#8b7048', -1.6 + i * 0.8, 0.13, 0));
  // Corner posts bridge uneven ground when a foundation snaps level to its neighbour.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    parts.push(colorBox(0.2, 1.3, 0.2, WOOD_DARK, sx * 1.8, -0.5, sz * 1.8));
  }
  return mergeAll(parts);
}

function wallGeo() {
  const parts: THREE.BufferGeometry[] = [
    colorBox(4, 2.8, 0.1, '#7a5f3f', 0, 1.4, 0),
    colorBox(0.16, 2.9, 0.2, WOOD_DARK, -1.94, 1.45, 0),
    colorBox(0.16, 2.9, 0.2, WOOD_DARK, 1.94, 1.45, 0),
    colorBox(4.05, 0.16, 0.2, WOOD_DARK, 0, 2.82, 0),
    colorBox(4.05, 0.14, 0.2, WOOD_DARK, 0, 0.1, 0),
    colorBox(4.05, 0.12, 0.2, WOOD_LIGHT, 0, 1.55, 0),
  ];
  for (let i = 0; i < 6; i++) parts.push(colorBox(0.62, 2.5, 0.12, i % 2 ? '#92744b' : '#866943', -1.65 + i * 0.66, 1.35, 0.02));
  return mergeAll(parts);
}

function doorwayGeo() {
  const parts: THREE.BufferGeometry[] = [
    colorBox(1.25, 2.8, 0.12, '#7a5f3f', -1.38, 1.4, 0),
    colorBox(1.25, 2.8, 0.12, '#7a5f3f', 1.38, 1.4, 0),
    colorBox(1.6, 0.55, 0.12, '#7a5f3f', 0, 2.52, 0),
    colorBox(0.18, 2.9, 0.22, WOOD_DARK, -1.98, 1.45, 0),
    colorBox(0.18, 2.9, 0.22, WOOD_DARK, 1.98, 1.45, 0),
    colorBox(4.05, 0.16, 0.22, WOOD_DARK, 0, 2.84, 0),
  ];
  return mergeAll(parts);
}

function ceilingGeo() {
  const parts: THREE.BufferGeometry[] = [colorBox(4, 0.12, 4, '#876b47', 0, 0.06, 0)];
  for (let i = 0; i < 7; i++) parts.push(colorBox(3.9, 0.08, 0.55, i % 2 ? '#93764f' : '#866b46', 0, 0.14, -1.65 + i * 0.55));
  for (let i = 0; i < 4; i++) parts.push(colorBox(0.12, 0.18, 4, WOOD_DARK, -1.9 + i * 1.26, 0.02, 0));
  return mergeAll(parts);
}

function barricadeGeo() {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) parts.push(colorBox(2.6, 0.24, 0.12, i % 2 ? '#8d6f47' : '#7e6340', 0, 0.22 + i * 0.26, 0));
  parts.push(colorBox(0.14, 1.15, 0.16, WOOD_DARK, -1.2, 0.58, 0));
  parts.push(colorBox(0.14, 1.15, 0.16, WOOD_DARK, 1.2, 0.58, 0));
  parts.push(colorBox(0.12, 1.1, 0.12, WOOD_DARK, 0, 0.55, -0.14, 0, 0, 0.5));
  return mergeAll(parts);
}

function campfireGeo() {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    parts.push(colorBox(0.28, 0.2, 0.24, i % 2 ? STONE : '#77736b', Math.cos(a) * 0.55, 0.1, Math.sin(a) * 0.55, 0, a, 0));
  }
  for (let i = 0; i < 4; i++) {
    parts.push(colorBox(0.14, 0.14, 0.8, '#4e3b28', 0, 0.12, 0, 0.5, (i / 4) * Math.PI, 0));
  }
  return mergeAll(parts);
}

function sleepingBagGeo() {
  const parts: THREE.BufferGeometry[] = [
    colorBox(0.9, 0.16, 1.9, '#5d6650', 0, 0.09, 0),
    colorBox(0.74, 0.12, 0.5, '#767d63', 0, 0.18, -0.62),
    colorBox(0.9, 0.05, 0.08, '#3f4738', 0, 0.2, 0.9),
  ];
  return mergeAll(parts);
}

function workbenchGeo() {
  const parts: THREE.BufferGeometry[] = [
    colorBox(2.0, 0.1, 0.9, '#8f7049', 0, 0.95, 0),
    colorBox(0.14, 0.95, 0.14, WOOD_DARK, -0.85, 0.48, -0.32),
    colorBox(0.14, 0.95, 0.14, WOOD_DARK, 0.85, 0.48, -0.32),
    colorBox(0.14, 0.95, 0.14, WOOD_DARK, -0.85, 0.48, 0.32),
    colorBox(0.14, 0.95, 0.14, WOOD_DARK, 0.85, 0.48, 0.32),
    colorBox(1.75, 0.06, 0.18, '#6d5639', 0, 0.55, 0.36),
    colorBox(0.3, 0.2, 0.3, '#4b4d4e', 0.5, 1.02, 0),
    colorBox(0.5, 0.03, 0.15, '#8b8f92', -0.3, 1.03, 0),
  ];
  return mergeAll(parts);
}

const GEOMETRY: Record<BuildType, THREE.BufferGeometry> = {
  foundation: foundationGeo(),
  wall: wallGeo(),
  doorway: doorwayGeo(),
  ceiling: ceilingGeo(),
  barricade: barricadeGeo(),
  campfire: campfireGeo(),
  sleeping_bag: sleepingBagGeo(),
  workbench: workbenchGeo(),
};

export class BuildingSystem {
  pieces: Piece[] = [];
  selected: BuildType | null = null;
  target: { x: number; z: number; y: number; rot: number; valid: boolean } = { x: 0, z: 0, y: 0, rot: 0, valid: false };
  ghost: THREE.Group;
  private ghostMeshes: Record<string, THREE.Mesh> = {};
  private nextId = 1;
  private mat: THREE.MeshStandardMaterial;
  private ghostMat: THREE.MeshBasicMaterial;
  private time = 0;

  /** Ground source: the shared world when the lead passes it, else the valley stub. */
  private world: WorldApi;

  constructor(
    private scene: THREE.Scene,
    hf: Heightfield,
    private collision: CollisionWorld,
    private onShadowDirty: () => void = () => {},
    world?: WorldApi,
  ) {
    this.world = world ?? createWorldApi(hf);
    this.mat = new THREE.MeshStandardMaterial({
      map: woodTexture(),
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.ghostMat = new THREE.MeshBasicMaterial({
      color: 0x7fd6a0,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ghost = new THREE.Group();
    this.ghost.visible = false;
    this.scene.add(this.ghost);
    for (const key of Object.keys(GEOMETRY) as BuildType[]) {
      const m = new THREE.Mesh(GEOMETRY[key], this.ghostMat);
      m.visible = false;
      this.ghost.add(m);
      this.ghostMeshes[key] = m;
    }
  }

  setSelected(type: BuildType | null) {
    this.selected = type;
    for (const key of Object.keys(this.ghostMeshes)) {
      this.ghostMeshes[key].visible = key === type;
    }
    this.ghost.visible = !!type;
  }

  private pieceAt(type: BuildType, x: number, z: number, rot: number, y: number) {
    return this.pieces.some((p) =>
      p.type === type && Math.abs(p.x - x) < 0.4 && Math.abs(p.z - z) < 0.4 &&
      Math.abs(p.rot - rot) < 0.1 && Math.abs(p.y - y) < 0.6
    );
  }

  /** Foundation occupying a 4 m cell centre, if any. */
  private foundationAt(cx: number, cz: number) {
    return this.pieces.find((p) => p.type === 'foundation' && Math.abs(p.x - cx) < 0.6 && Math.abs(p.z - cz) < 0.6) ?? null;
  }

  /** Closest foundation within one cell of a point (used to level new pieces). */
  private nearestFoundation(x: number, z: number, maxDist = 5.8) {
    let best: Piece | null = null;
    let bestD = maxDist;
    for (const p of this.pieces) {
      if (p.type !== 'foundation') continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  /** Compute the snapped build target from the player's position and yaw. */
  update(player: Player) {
    if (!this.selected) {
      this.ghost.visible = false;
      return;
    }
    const type = this.selected;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    let tx = player.pos.x + fx * 4.2;
    let tz = player.pos.z + fz * 4.2;
    let rot = 0;
    let y = this.groundHeight(tx, tz);
    /** Foundation height the piece is anchored to, when it snaps to one. */
    let anchorY: number | null = null;
    /** True when the terrain under a foundation is too broken to build on. */
    let steep = false;

    if (type === 'foundation') {
      // Foundations live on a 4 m grid and inherit the height of any adjacent
      // foundation so a base is one flat, connected slab instead of steps.
      const cx = Math.round(tx / 4) * 4;
      const cz = Math.round(tz / 4) * 4;
      tx = cx; tz = cz; rot = 0;
      const neighbour = this.nearestFoundation(cx, cz);
      if (neighbour) {
        y = neighbour.y;
        anchorY = neighbour.y;
      } else {
        // Sit on the high corner so the slab never sinks into a slope, but
        // refuse a spot where the span would leave a corner floating in air.
        const corners = [
          this.groundHeight(cx, cz),
          this.groundHeight(cx - 2, cz - 2), this.groundHeight(cx + 2, cz - 2),
          this.groundHeight(cx - 2, cz + 2), this.groundHeight(cx + 2, cz + 2),
        ];
        const hi = Math.max(...corners);
        const lo = Math.min(...corners);
        steep = hi - lo > 1.6;
        y = hi + 0.02;
      }
    } else if (type === 'wall' || type === 'doorway') {
      // If the player is standing on a foundation, build on that foundation's
      // edge in the direction they are facing. Otherwise use the target cell.
      const pf = this.foundationAt(Math.round(player.pos.x / 4) * 4, Math.round(player.pos.z / 4) * 4);
      if (pf) {
        if (Math.abs(fx) > Math.abs(fz)) {
          tx = pf.x + Math.sign(fx || 1) * 2;
          tz = pf.z;
          rot = Math.PI / 2;
        } else {
          tx = pf.x;
          tz = pf.z + Math.sign(fz || 1) * 2;
          rot = 0;
        }
        y = pf.y + 0.18;
        anchorY = pf.y;
      } else {
        const cx = Math.round(tx / 4) * 4;
        const cz = Math.round(tz / 4) * 4;
        const dx = tx - cx, dz = tz - cz;
        let ax = cx, az = cz;
        if (Math.abs(dx) > Math.abs(dz)) {
          const s = Math.sign(dx || 1);
          tx = cx + s * 2;
          tz = cz;
          ax = cx + s * 4;
          rot = Math.PI / 2;
        } else {
          const s = Math.sign(dz || 1);
          tx = cx;
          tz = cz + s * 2;
          az = cz + s * 4;
          rot = 0;
        }
        const base = this.foundationAt(cx, cz) ?? this.foundationAt(ax, az);
        y = base ? base.y + 0.18 : this.groundHeight(tx, tz);
        if (base) anchorY = base.y;
      }
    } else if (type === 'ceiling') {
      const pf = this.foundationAt(Math.round(player.pos.x / 4) * 4, Math.round(player.pos.z / 4) * 4);
      const cx = pf ? pf.x : Math.round(tx / 4) * 4;
      const cz = pf ? pf.z : Math.round(tz / 4) * 4;
      tx = cx; tz = cz; rot = 0;
      const f = pf ?? this.foundationAt(cx, cz);
      y = f ? f.y + 2.98 : this.groundHeight(cx, cz) + 2.78;
      if (f) anchorY = f.y;
    } else if (type === 'barricade') {
      tx = Math.round(tx / 2) * 2;
      tz = Math.round(tz / 2) * 2;
      rot = Math.round(player.yaw / (Math.PI / 2)) * (Math.PI / 2);
      const f = this.foundationAt(Math.round(tx / 4) * 4, Math.round(tz / 4) * 4);
      y = f ? f.y + 0.18 : this.groundHeight(tx, tz);
      if (f) anchorY = f.y;
    } else {
      tx = Math.round(tx * 2) / 2;
      tz = Math.round(tz * 2) / 2;
      rot = Math.round(player.yaw / (Math.PI / 4)) * (Math.PI / 4);
      const f = this.foundationAt(Math.round(tx / 4) * 4, Math.round(tz / 4) * 4);
      y = f ? f.y + 0.18 : this.groundHeight(tx, tz);
      if (f) anchorY = f.y;
    }

    const slope = this.groundSlope(tx, tz);
    const dist = Math.hypot(tx - player.pos.x, tz - player.pos.z);
    // A target must be reachable, on buildable ground, and not buried or
    // floating far above/below the player. A piece anchored to a foundation is
    // measured against that foundation, not the terrain underfoot.
    const refY = anchorY !== null ? anchorY + 0.2 : player.pos.y;
    let valid = !steep && slope < 0.55 && dist < 9 && Math.abs(y - refY) < (type === 'ceiling' ? 3.6 : 2.6);
    if (this.pieceAt(type, tx, tz, rot, y)) valid = false;
    this.target = { x: tx, z: tz, y, rot, valid };
    this.ghost.position.set(tx, y, tz);
    this.ghost.rotation.y = rot;
    this.ghost.visible = true;
    this.ghostMat.color.setHex(valid ? 0x7fd6a0 : 0xd45a4a);
    this.ghostMat.opacity = 0.38 + Math.sin(this.time * 5) * 0.07;
  }

  place(): Piece | null {
    if (!this.selected || !this.target.valid) return null;
    const { x, z, y, rot } = this.target;
    const type = this.selected;
    const mesh = new THREE.Mesh(GEOMETRY[type], this.mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rot;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.onShadowDirty();
    const colliders: any[] = [];
    if (type === 'foundation') {
      colliders.push(this.collision.addBox(x, z, 2, 2, y - 0.1, y + 0.18, 'wood', 'build'));
    } else if (type === 'wall') {
      const swap = Math.abs(Math.sin(rot)) > 0.7;
      colliders.push(this.collision.addBox(x, z, swap ? 0.12 : 2, swap ? 2 : 0.12, y, y + 2.9, 'wood', 'build'));
    } else if (type === 'doorway') {
      const swap = Math.abs(Math.sin(rot)) > 0.7;
      const ox = swap ? 0 : 1.38, oz = swap ? 1.38 : 0;
      colliders.push(this.collision.addBox(x - ox, z - oz, swap ? 0.12 : 0.68, swap ? 0.68 : 0.12, y, y + 2.9, 'wood', 'build'));
      colliders.push(this.collision.addBox(x + ox, z + oz, swap ? 0.12 : 0.68, swap ? 0.68 : 0.12, y, y + 2.9, 'wood', 'build'));
    } else if (type === 'ceiling') {
      colliders.push(this.collision.addBox(x, z, 2, 2, y, y + 0.18, 'wood', 'build'));
    } else if (type === 'barricade') {
      const swap = Math.abs(Math.sin(rot)) > 0.7;
      colliders.push(this.collision.addBox(x, z, swap ? 0.2 : 1.3, swap ? 1.3 : 0.2, y, y + 1.1, 'wood', 'build'));
    } else if (type === 'campfire') {
      colliders.push(this.collision.addCyl(x, z, 0.7, y, y + 0.4, 'stone', 'build'));
    } else if (type === 'workbench') {
      const swap = Math.abs(Math.sin(rot)) > 0.7;
      colliders.push(this.collision.addBox(x, z, swap ? 0.55 : 1.1, swap ? 1.1 : 0.55, y, y + 1.0, 'wood', 'build'));
    }
    const piece: Piece = { id: this.nextId++, type, x, z, y, rot, mesh, colliders };
    if (type === 'campfire') {
      const flame = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: spriteTexture('flame'),
          color: 0xffc06a,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          toneMapped: false,
        })
      );
      flame.position.set(x, y + 0.55, z);
      flame.scale.set(0.9, 1.35, 0.9);
      this.scene.add(flame);
      const light = new THREE.PointLight(0xffa860, 7, 16, 2);
      light.position.set(x, y + 0.9, z);
      this.scene.add(light);
      piece.flame = flame;
      piece.light = light;
    }
    this.pieces.push(piece);
    return piece;
  }

  removePiece(piece: Piece) {
    this.scene.remove(piece.mesh);
    if (piece.flame) this.scene.remove(piece.flame);
    if (piece.light) this.scene.remove(piece.light);
    this.onShadowDirty();
    for (const c of piece.colliders) c.enabled = false;
    this.pieces = this.pieces.filter((p) => p !== piece);
  }

  hasWorkbenchNear(pos: THREE.Vector3, radius = 8) {
    return this.pieces.some((p) => p.type === 'workbench' && Math.hypot(p.x - pos.x, p.z - pos.z) < radius);
  }

  nearestSleepingBag(pos: THREE.Vector3): Piece | null {
    let best: Piece | null = null;
    let bestD = 6;
    for (const p of this.pieces) {
      if (p.type !== 'sleeping_bag') continue;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  nearestInteractable(pos: THREE.Vector3, maxDist = 3.2): { piece: Piece; dist: number } | null {
    let best: { piece: Piece; dist: number } | null = null;
    for (const p of this.pieces) {
      if (p.type !== 'workbench' && p.type !== 'campfire') continue;
      const d = Math.hypot(p.x - pos.x, p.z - pos.z);
      if (d < maxDist && (!best || d < best.dist)) best = { piece: p, dist: d };
    }
    return best;
  }

  updateAnim(dt: number) {
    this.time += dt;
    for (const p of this.pieces) {
      if (p.flame) {
        const s = 0.85 + Math.sin(this.time * 17 + p.id) * 0.12 + Math.random() * 0.08;
        p.flame.scale.set(0.9 * s, 1.35 * s, 0.9);
        p.flame.material.rotation = Math.sin(this.time * 4 + p.id) * 0.15;
        if (p.light) p.light.intensity = 6.4 + Math.sin(this.time * 21 + p.id * 3) * 1.1 + Math.random() * 0.6;
      }
    }
  }

  clear() {
    for (const p of [...this.pieces]) this.removePiece(p);
    this.pieces = [];
    this.nextId = 1;
    this.selected = null;
    this.setSelected(null);
    this.ghost.visible = false;
  }

  serialize() {
    return this.pieces.map((p) => ({ t: p.type, x: p.x, z: p.z, y: p.y, r: p.rot }));
  }

  load(data: { t: BuildType; x: number; z: number; y: number; r: number }[]) {
    for (const d of data) {
      this.selected = d.t;
      this.target = { x: d.x, z: d.z, y: d.y, rot: d.r, valid: true };
      const p = this.place();
      if (p) p.y = d.y;
    }
    this.selected = null;
    this.setSelected(null);
  }

  /** Terrain height from the shared world contract. */
  private groundHeight(x: number, z: number) {
    return this.world.heightAt(x, z);
  }

  /** 0 flat .. 1 cliff, from the shared world contract. */
  private groundSlope(x: number, z: number) {
    return this.world.slopeAt(x, z);
  }

  /** True when a placed campfire sits within radius of a point. */
  nearCampfire(pos: { x: number; z: number }, radius = 5) {
    return this.pieces.some((p) => p.type === 'campfire' && Math.hypot(p.x - pos.x, p.z - pos.z) < radius);
  }
}
