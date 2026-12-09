import * as THREE from 'three';
import { CollisionWorld } from '../core/collision';
import { Heightfield, LOCATIONS, PLAY_RADIUS } from '../world/heightfield';
import { Input } from '../core/input';
import { clamp, damp } from '../core/utils';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type VehicleKind = 'jeep' | 'truck';

interface Wheel {
  steer: THREE.Group;
  spin: THREE.Group;
}

/**
 * A simple arcade drivable vehicle. It follows the terrain, tilts with the
 * slope, spins its wheels and resolves against the same collision world as the
 * player. Enter / exit is handled by the game.
 */
export class Vehicle {
  group = new THREE.Group();
  pos = new THREE.Vector3();
  yaw = 0;
  speed = 0;
  occupied = false;
  kind: VehicleKind;
  readonly name: string;
  /** Fired once each time the vehicle reaches the edge of the playable valley. */
  onBoundaryHit: (() => void) | null = null;
  private atBoundary = false;
  private wheels: Wheel[] = [];
  private wheelSpin = 0;
  private steer = 0;
  private vel = new THREE.Vector3();
  private pitch = 0;
  private roll = 0;
  private seatLocal: THREE.Vector3;
  private wheelRadius = 0.46;
  private maxSpeed: number;
  private accel: number;
  private turnRate: number;

  constructor(
    private scene: THREE.Scene,
    private hf: Heightfield,
    private collision: CollisionWorld,
    x: number,
    z: number,
    yaw = 0,
    kind: VehicleKind = 'jeep',
    color = 0x5c6148
  ) {
    this.kind = kind;
    this.name = kind === 'truck' ? 'CARGO TRUCK' : 'PATROL JEEP';
    this.maxSpeed = kind === 'truck' ? 17 : 22;
    this.accel = kind === 'truck' ? 10 : 14;
    this.turnRate = kind === 'truck' ? 1.15 : 1.7;
    this.seatLocal = kind === 'truck'
      ? new THREE.Vector3(-0.42, 1.42, -0.6)
      : new THREE.Vector3(-0.38, 1.28, 0.15);
    this.pos.set(x, this.hf.height(x, z), z);
    this.yaw = yaw;
    this.build(color);
    this.group.position.copy(this.pos);
    this.group.rotation.y = yaw;
    this.scene.add(this.group);
  }

  private mat(color: number, roughness = 0.62, metalness = 0.35) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }

  private box(parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private cyl(parent: THREE.Object3D, material: THREE.Material, radius: number, len: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'x', seg = 14) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, seg), material);
    if (axis === 'x') m.rotation.z = Math.PI / 2;
    else if (axis === 'z') m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  }

  private build(color: number) {
    const g = this.group;
    const body = new THREE.Group();
    g.add(body);
    const paint = this.mat(color, 0.72, 0.18);
    const paintDark = this.mat(new THREE.Color(color).multiplyScalar(0.62).getHex(), 0.78, 0.12);
    const steel = this.mat(0x3a3d3c, 0.4, 0.85);
    const rubber = this.mat(0x151616, 0.95, 0.0);
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x1c3038, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.6, envMapIntensity: 1.4 });
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xffe2a6, toneMapped: false });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xff3b24, toneMapped: false });
    const truck = this.kind === 'truck';
    const L = truck ? 5.6 : 4.3;

    // Chassis and body tub.
    this.box(body, steel, 1.7, 0.22, L, 0, 0.62, 0);
    this.box(body, paint, 1.82, 0.38, L * 0.82, 0, 0.86, 0.1);
    this.box(body, paintDark, 1.86, 0.16, L * 0.84, 0, 0.69, 0.1);
    // Hood / engine bay.
    this.box(body, paint, 1.7, 0.3, 1.25, 0, 1.0, -L * 0.32);
    this.box(body, paintDark, 1.74, 0.08, 1.1, 0, 1.18, -L * 0.32);
    this.box(body, steel, 1.4, 0.16, 0.1, 0, 0.9, -L * 0.5 + 0.06);
    // Grille + lights.
    for (let i = -2; i <= 2; i++) this.box(body, steel, 0.06, 0.18, 0.05, i * 0.22, 0.92, -L * 0.5 + 0.02);
    for (const s of [-1, 1]) {
      const hl = this.cyl(body, lightMat, 0.11, 0.06, s * 0.6, 1.02, -L * 0.5 + 0.01, 'z', 14);
      hl.castShadow = false;
      this.box(body, redMat, 0.14, 0.1, 0.04, s * 0.68, 0.95, L * 0.5 - 0.01);
    }
    // Bumpers and tow hooks.
    this.box(body, steel, 1.95, 0.2, 0.18, 0, 0.66, -L * 0.5 - 0.04);
    this.box(body, steel, 1.95, 0.18, 0.16, 0, 0.66, L * 0.5 + 0.03);
    for (const s of [-1, 1]) this.box(body, steel, 0.1, 0.12, 0.1, s * 0.5, 0.62, -L * 0.5 - 0.12);

    if (truck) {
      // Cab, covered cargo bed.
      this.box(body, paint, 1.78, 1.0, 1.8, 0, 1.45, -0.9);
      this.box(body, glass, 1.62, 0.5, 0.06, 0, 1.68, 0.0, -0.12);
      const canvas = this.mat(0x5a533f, 0.92, 0.02);
      this.box(body, canvas, 1.86, 1.15, 2.8, 0, 1.42, 1.55);
      for (let i = 0; i < 4; i++) this.box(body, paintDark, 1.9, 0.05, 0.06, 0, 1.95, 0.4 + i * 0.75);
      this.box(body, paintDark, 1.9, 0.1, 2.85, 0, 0.92, 1.55);
      this.box(body, steel, 1.7, 0.5, 0.08, 0, 1.2, 3.0);
    } else {
      // Open-top cab, seats, roll cage.
      this.box(body, paint, 1.78, 0.52, 1.7, 0, 1.16, 0.25);
      this.box(body, glass, 1.5, 0.46, 0.05, 0, 1.5, -0.62, -0.2);
      this.box(body, steel, 1.55, 0.06, 0.08, 0, 1.27, -0.64, -0.2);
      for (const s of [-1, 1]) {
        this.box(body, this.mat(0x2f3029, 0.9, 0.0), 0.62, 0.16, 0.6, s * 0.42, 1.25, 0.22);
        this.box(body, this.mat(0x2f3029, 0.9, 0.0), 0.62, 0.5, 0.14, s * 0.42, 1.45, 0.52, -0.12);
      }
      // Roll cage.
      for (const s of [-1, 1]) {
        this.cyl(body, steel, 0.035, 0.95, s * 0.78, 1.68, 0.35, 'y', 8);
        this.cyl(body, steel, 0.035, 0.95, s * 0.78, 1.68, -0.65, 'y', 8);
        this.cyl(body, steel, 0.035, 1.55, s * 0.78, 2.14, -0.15, 'z', 8);
      }
      this.cyl(body, steel, 0.035, 1.6, 0, 2.14, 0.35, 'x', 8);
      this.cyl(body, steel, 0.035, 1.6, 0, 2.14, -0.65, 'x', 8);
      // Spare wheel on the back.
      const spare = new THREE.Group();
      spare.position.set(0, 1.15, L * 0.5 + 0.13);
      body.add(spare);
      this.cyl(spare, rubber, 0.44, 0.24, 0, 0, 0, 'z', 16);
      this.cyl(spare, steel, 0.22, 0.26, 0, 0, 0, 'z', 10);
      // Antenna.
      this.cyl(body, steel, 0.012, 1.4, -0.72, 2.45, 0.5, 'y', 5);
    }

    // Fenders.
    for (const s of [-1, 1]) {
      for (const z of [-L * 0.31, L * 0.31]) {
        this.box(body, paintDark, 0.24, 0.12, 1.0, s * 0.95, 0.86, z);
      }
    }

    // Wheels: steer pivot -> spin pivot -> tyre.
    for (const s of [-1, 1]) {
      for (const z of [-L * 0.31, L * 0.31]) {
        const steer = new THREE.Group();
        steer.position.set(s * 0.92, this.wheelRadius, z);
        g.add(steer);
        const spin = new THREE.Group();
        steer.add(spin);
        this.cyl(spin, rubber, this.wheelRadius, 0.3, 0, 0, 0, 'x', 16);
        this.cyl(spin, steel, 0.23, 0.32, 0, 0, 0, 'x', 10);
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          this.box(spin, steel, 0.02, 0.05, 0.38, 0, Math.cos(a) * 0.34, Math.sin(a) * 0.34, a);
        }
        this.wheels.push({ steer, spin });
      }
    }

    // Driver-side mirror and a dusty stencil.
    this.box(body, steel, 0.2, 0.12, 0.05, -0.98, 1.55, -0.5);
    this.box(body, paintDark, 0.5, 0.22, 0.02, 0.6, 1.0, -L * 0.31 - 0.6);

    // Draw-call diet: the hull is ~50 little meshes but never moves as a whole,
    // so bake them into one mesh per material. Wheels merge inside each spin
    // pivot, keeping their steering and rolling animation.
    this.mergeStatic(body);
    for (const w of this.wheels) this.mergeStatic(w.spin);
  }

  /** Merge every mesh under `root` into one mesh per material (+ shadow flag). */
  private mergeStatic(root: THREE.Object3D) {
    root.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const rel = new THREE.Matrix4();
    const buckets = new Map<string, { mat: THREE.Material; cast: boolean; geos: THREE.BufferGeometry[] }>();
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    for (const m of meshes) {
      const mat = m.material as THREE.Material;
      const cast = m.castShadow;
      const key = `${mat.uuid}:${cast ? 1 : 0}`;
      rel.multiplyMatrices(inv, m.matrixWorld);
      const geo = m.geometry.clone().applyMatrix4(rel);
      const b = buckets.get(key) ?? { mat, cast, geos: [] };
      b.geos.push(geo);
      buckets.set(key, b);
    }
    for (const m of meshes) {
      m.parent?.remove(m);
      m.geometry.dispose();
    }
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      for (const g of b.geos) if (g !== merged) g.dispose();
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }

  /** World-space driver eye position. */
  seat(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.group.localToWorld(out.copy(this.seatLocal));
  }

  update(dt: number, input: Input | null, driving: boolean) {
    if (driving && input) {
      const throttle = (input.down('KeyW') ? 1 : 0) - (input.down('KeyS') ? 1 : 0);
      const steerIn = (input.down('KeyA') ? 1 : 0) - (input.down('KeyD') ? 1 : 0);
      const braking = input.down('Space');
      this.speed += throttle * this.accel * dt;
      if (braking) this.speed = damp(this.speed, 0, 7, dt);
      // Rolling drag and speed limits.
      this.speed *= Math.max(0, 1 - 0.45 * dt);
      this.speed = clamp(this.speed, -this.maxSpeed * 0.4, this.maxSpeed);
      const grip = clamp(Math.abs(this.speed) / 5, 0, 1);
      this.yaw += steerIn * this.turnRate * grip * Math.sign(this.speed || 1) * dt;
      this.steer = damp(this.steer, steerIn * 0.48, 8, dt);
    } else {
      this.speed = damp(this.speed, 0, 3, dt);
      this.steer = damp(this.steer, 0, 8, dt);
    }

    // Integrate and resolve against buildings / props.
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    this.pos.x += fx * this.speed * dt;
    this.pos.z += fz * this.speed * dt;
    this.vel.set(fx * this.speed, 0, fz * this.speed);
    const beforeResolve = this.pos.clone();
    this.collision.resolve(this.pos, 1.05, 1.4, this.vel, 0.5);
    // Only a real obstruction kills momentum; grazing a prop should not.
    if (beforeResolve.distanceTo(this.pos) > 0.12 && Math.abs(this.speed) > 2) {
      this.speed *= 0.5;
    }
    this.pos.y = this.hf.height(this.pos.x, this.pos.z);

    // Soft valley boundary: the terrain mesh ends past the play area, so a
    // vehicle that drives out would fall through the world. Clamp it inside
    // the playable radius and bleed off speed instead of letting it escape.
    const edge = PLAY_RADIUS + 10;
    const rad = Math.hypot(this.pos.x, this.pos.z);
    if (rad > edge) {
      const k = edge / rad;
      this.pos.x *= k;
      this.pos.z *= k;
      this.speed *= 0.1;
      this.vel.multiplyScalar(0.1);
      if (!this.atBoundary) {
        this.atBoundary = true;
        this.onBoundaryHit?.();
      }
    } else if (rad < edge - 12) {
      this.atBoundary = false;
    }

    // Suspension: sample the ground under each axle.
    const f = 1.5, s = 0.9;
    const hF = this.hf.height(this.pos.x + fx * f, this.pos.z + fz * f);
    const hB = this.hf.height(this.pos.x - fx * f, this.pos.z - fz * f);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const hR = this.hf.height(this.pos.x + rx * s, this.pos.z + rz * s);
    const hL = this.hf.height(this.pos.x - rx * s, this.pos.z - rz * s);
    const targetPitch = clamp(Math.atan2(hF - hB, 2 * f), -0.35, 0.35);
    const targetRoll = clamp(Math.atan2(hR - hL, 2 * s), -0.3, 0.3);
    this.pitch = damp(this.pitch, targetPitch, 8, dt);
    this.roll = damp(this.roll, targetRoll, 8, dt);

    this.group.position.copy(this.pos);
    this.group.rotation.order = 'YXZ';
    this.group.rotation.set(this.pitch, this.yaw, this.roll);

    // Wheels.
    this.wheelSpin += (this.speed * dt) / this.wheelRadius;
    for (const w of this.wheels) {
      w.spin.rotation.x = this.wheelSpin;
      w.steer.rotation.y = this.steer;
    }
  }

  get speedKmh() {
    return Math.abs(this.speed) * 3.6;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat.dispose();
    });
  }
}

/** True when no collider is within `clearance` metres of a point. */
function spotClear(collision: CollisionWorld, px: number, pz: number, clearance: number) {
  for (const c of collision.near(px, pz, clearance + 3)) {
    if (!c.enabled) continue;
    let d: number;
    if (c.kind === 'box') {
      const dx = Math.max(0, Math.abs(px - c.x) - c.hx);
      const dz = Math.max(0, Math.abs(pz - c.z) - c.hz);
      d = Math.hypot(dx, dz);
    } else {
      d = Math.max(0, Math.hypot(px - c.x, pz - c.z) - c.r);
    }
    if (d < clearance) return false;
  }
  return true;
}

/** Nudge a requested spawn to the nearest patch of open, drivable ground. */
function clearSpot(hf: Heightfield, collision: CollisionWorld, x: number, z: number): [number, number] {
  for (let r = 0; r <= 30; r += 3) {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + r * 0.37;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (hf.slope(px, pz) > 0.3) continue;
      if (!spotClear(collision, px, pz, 6)) continue;
      return [px, pz];
    }
  }
  return [x, z];
}

/** Spawn the valley's vehicle pool. */
export function createVehicles(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld): Vehicle[] {
  // On the dirt track and the relay apron, where there is room to drive.
  const spots: [number, number, number, VehicleKind, number][] = [
    [LOCATIONS.spawn.x + 14, LOCATIONS.spawn.z - 4, 0.2, 'jeep', 0x5c6148],
    [LOCATIONS.spawn.x - 16, LOCATIONS.spawn.z + 18, -1.2, 'truck', 0x6b6247],
    [LOCATIONS.checkpoint.x + 8, LOCATIONS.checkpoint.z + 18, 2.0, 'jeep', 0x4d5340],
    [LOCATIONS.ridge.x - 14, LOCATIONS.ridge.z + 10, 1.2, 'truck', 0x5a5040],
  ];
  return spots.map(([x, z, yaw, kind, color]) => {
    const [px, pz] = clearSpot(hf, collision, x, z);
    return new Vehicle(scene, hf, collision, px, pz, yaw, kind, color);
  });
}
