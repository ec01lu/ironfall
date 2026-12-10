import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../core/collision';
import { Heightfield } from '../world/heightfield';
import { clamp, clamp01, damp, dampAngle, lerp, mulberry32, rand } from '../core/utils';
import { Player } from './player';

export type EnemyType = 'grunt' | 'marksman' | 'heavy';

export interface EnemySpawn {
  x: number;
  z: number;
  y?: number;
  type?: EnemyType;
  yaw?: number;
  patrol?: boolean;
}

const G = {
  thigh: new THREE.BoxGeometry(0.155, 0.42, 0.17),
  shin: new THREE.BoxGeometry(0.135, 0.4, 0.145),
  boot: new THREE.BoxGeometry(0.16, 0.12, 0.28),
  pelvis: new THREE.BoxGeometry(0.34, 0.2, 0.22),
  torso: new THREE.BoxGeometry(0.43, 0.56, 0.25),
  vest: new THREE.BoxGeometry(0.47, 0.42, 0.31),
  pouch: new THREE.BoxGeometry(0.11, 0.12, 0.07),
  backpack: new THREE.BoxGeometry(0.33, 0.4, 0.18),
  neck: new THREE.CylinderGeometry(0.07, 0.08, 0.1, 8),
  head: new THREE.SphereGeometry(0.125, 12, 10),
  helmet: new THREE.SphereGeometry(0.155, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62),
  helmetRim: new THREE.CylinderGeometry(0.158, 0.165, 0.035, 12),
  face: new THREE.BoxGeometry(0.15, 0.08, 0.05),
  upperArm: new THREE.BoxGeometry(0.115, 0.34, 0.13),
  foreArm: new THREE.BoxGeometry(0.1, 0.32, 0.115),
  hand: new THREE.BoxGeometry(0.09, 0.1, 0.1),
  rifleBody: new THREE.BoxGeometry(0.06, 0.09, 0.62),
  rifleBarrel: new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8),
  rifleMag: new THREE.BoxGeometry(0.05, 0.17, 0.09),
  rifleStock: new THREE.BoxGeometry(0.055, 0.11, 0.24),
  scope: new THREE.CylinderGeometry(0.032, 0.032, 0.24, 10),
  drum: new THREE.CylinderGeometry(0.11, 0.11, 0.09, 12),
  patch: new THREE.PlaneGeometry(0.075, 0.075),
};

export class Enemy {
  group = new THREE.Group();
  upper = new THREE.Group();
  headPivot = new THREE.Group();
  rifle = new THREE.Group();
  muzzle = new THREE.Object3D();
  type: EnemyType;
  hp: number;
  maxHp: number;
  baseMaxHp: number;
  threat = 1;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  aimPitch = 0;
  state: 'idle' | 'patrol' | 'combat' | 'dead' = 'idle';
  dead = false;
  deadT = 0;
  removed = false;
  alert = 0;
  reaction = 0;
  fireTimer = 1.2;
  burst = 0;
  burstTimer = 0;
  patrolTimer = 0;
  patrolTarget = new THREE.Vector3();
  home = new THREE.Vector3();
  strafeDir = 1;
  strafeTimer = 0;
  lastSeen = new THREE.Vector3();
  canSeePlayer = false;
  losTimer = Math.random() * 0.15;
  combatStart = 0;
  hitFlash = 0;
  /** Seconds of incoming-fire suppression left; aim accuracy drops while hot. */
  suppressT = 0;
  glintT = 0;
  shots = 0;
  moving = false;
  stationary = false;
  dormant = false;
  /** Conquest: the flag this hostile defends, or retakes when it is lost. */
  objective: { x: number; z: number; radius: number; urgent: boolean } | null = null;
  walkPhase = Math.random() * 10;
  /** Unspent time since this enemy's last AI tick (distance LOD). */
  private tickAcc = 0;
  private rng = mulberry32(Math.random() * 1e9);

  private legs: { thighL: THREE.Group; thighR: THREE.Group; shinL: THREE.Group; shinR: THREE.Group } | null = null;
  private arms: { armL: THREE.Group; armR: THREE.Group } | null = null;
  private stump: THREE.Mesh | null = null;
  private mats: Record<string, THREE.Material> = {};
  private glint: THREE.Sprite;
  private bloodMats: THREE.Material[] = [];
  private ownMats: THREE.Material[] = [];
  private ownGeos: THREE.BufferGeometry[] = [];
  private shadow: THREE.Mesh;
  private highParts: THREE.Object3D[] = [];
  private lowMesh: THREE.Mesh | null = null;
  private lowActive = false;

  constructor(
    public spawn: EnemySpawn,
    private hf: Heightfield,
    private collision: CollisionWorld,
    private player: Player,
    scene: THREE.Scene,
    private onShoot: (e: Enemy, origin: THREE.Vector3, dir: THREE.Vector3, hit: boolean, damage: number) => void,
    private onDeath: (e: Enemy) => void,
    private audioPan: (pos: THREE.Vector3) => number
  ) {
    this.type = spawn.type ?? 'grunt';
    this.baseMaxHp = this.type === 'heavy' ? 235 : this.type === 'marksman' ? 105 : 120;
    this.hp = this.baseMaxHp;
    this.maxHp = this.hp;
    this.pos.set(spawn.x, spawn.y ?? hf.height(spawn.x, spawn.z) + 0.15, spawn.z);
    this.home.copy(this.pos);
    this.yaw = spawn.yaw ?? Math.random() * Math.PI * 2;
    this.stationary = spawn.y !== undefined;
    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;

    this.buildModel();
    this.highParts = [...this.group.children];
    this.buildLowModel();
    scene.add(this.group);

    this.glint = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glintTexture(),
        color: 0xffffff,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0,
        toneMapped: false,
      })
    );
    this.glint.scale.setScalar(0.7);
    this.glint.position.set(0, 1.62, 0);
    this.group.add(this.glint);

    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.4, 1.4),
      new THREE.MeshBasicMaterial({
        map: glintTexture('shadow'),
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        color: 0x000000,
      })
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.03;
    this.group.add(this.shadow);

    // Every material on this enemy is created per-instance, so the corpse can
    // fade out and be disposed without touching other enemies.
    const seen = new Set<THREE.Material>();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh && !(o as THREE.Sprite).isSprite) return;
      const mat = mesh.material as THREE.Material | THREE.Material[];
      if (Array.isArray(mat)) {
        for (const m of mat) if (m && !seen.has(m)) { seen.add(m); this.ownMats.push(m); }
      } else if (mat && !seen.has(mat)) {
        seen.add(mat);
        this.ownMats.push(mat);
      }
    });
    const extra = [this.glint.material, ...(Array.isArray(this.shadow.material) ? this.shadow.material : [this.shadow.material])];
    for (const m of extra) if (m && !seen.has(m)) { seen.add(m); this.ownMats.push(m); }

    // Most parts reuse the module-level G geometries, but belts, goggles, the
    // stump and the type-specific rifle extras are built per enemy. Collect
    // those so dispose() can free them instead of leaking every kill.
    const shared = new Set<THREE.BufferGeometry>(Object.values(G));
    const seenGeo = new Set<THREE.BufferGeometry>();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh === this.lowMesh) return;
      const geo = mesh.geometry as THREE.BufferGeometry;
      if (geo && !shared.has(geo) && !seenGeo.has(geo)) {
        seenGeo.add(geo);
        this.ownGeos.push(geo);
      }
    });

    if (spawn.patrol !== false) {
      this.state = 'patrol';
      this.pickPatrol();
    }
  }

  private buildModel() {
    const uniform =
      this.type === 'marksman'
        ? new THREE.MeshStandardMaterial({ color: 0x6c6650, roughness: 0.95 })
        : this.type === 'heavy'
        ? new THREE.MeshStandardMaterial({ color: 0x7a7059, roughness: 0.92 })
        : new THREE.MeshStandardMaterial({ color: 0x8b7d5e, roughness: 0.94 });
    const uniformDark = new THREE.MeshStandardMaterial({ color: 0x6c6149, roughness: 0.95 });
    const gear = new THREE.MeshStandardMaterial({ color: 0x2c2e27, roughness: 0.8, metalness: 0.1 });
    const gearLight = new THREE.MeshStandardMaterial({ color: 0x3d3f34, roughness: 0.85 });
    const skin = new THREE.MeshStandardMaterial({ color: 0x8d6449, roughness: 0.9 });
    const black = new THREE.MeshStandardMaterial({ color: 0x191a18, roughness: 0.7 });
    const gunmetal = new THREE.MeshStandardMaterial({ color: 0x2a2b2c, roughness: 0.45, metalness: 0.8 });
    const wood = new THREE.MeshStandardMaterial({ color: 0x5b452f, roughness: 0.9 });
    this.mats = { uniform, uniformDark, gear, gearLight, skin, black, gunmetal, wood };
    this.bloodMats = [uniform, gear, skin];

    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // Legs.
    const thighL = new THREE.Group();
    thighL.position.set(-0.11, 0.86, 0);
    this.group.add(thighL);
    add(thighL, G.thigh, uniform, 0, -0.2, 0);
    const shinL = new THREE.Group();
    shinL.position.set(0, -0.41, 0);
    thighL.add(shinL);
    add(shinL, G.shin, uniformDark, 0, -0.19, 0);
    add(shinL, G.boot, black, 0, -0.4, 0.06);
    const thighR = new THREE.Group();
    thighR.position.set(0.11, 0.86, 0);
    this.group.add(thighR);
    add(thighR, G.thigh, uniform, 0, -0.2, 0);
    const shinR = new THREE.Group();
    shinR.position.set(0, -0.41, 0);
    thighR.add(shinR);
    add(shinR, G.shin, uniformDark, 0, -0.19, 0);
    add(shinR, G.boot, black, 0, -0.4, 0.06);
    this.legs = { thighL, thighR, shinL, shinR };

    add(this.group, G.pelvis, uniformDark, 0, 0.96, 0);
    add(this.group, new THREE.BoxGeometry(0.35, 0.03, 0.23), black, 0, 1.03, 0); // belt

    // Upper body.
    this.upper.position.set(0, 1.18, 0);
    this.group.add(this.upper);
    add(this.upper, G.torso, uniform, 0, 0.2, 0);
    add(this.upper, G.vest, gear, 0, 0.2, 0.005);
    // Vest pouches.
    for (let i = -1; i <= 1; i++) add(this.upper, G.pouch, gearLight, i * 0.12, 0.03, 0.155);
    // Backpack.
    add(this.upper, G.backpack, gearLight, 0, 0.22, -0.21);
    if (this.type === 'marksman') {
      // Ghillie cape.
      const cape = add(this.upper, new THREE.BoxGeometry(0.5, 0.7, 0.06), new THREE.MeshStandardMaterial({ color: 0x5b5844, roughness: 1 }), 0, 0.15, -0.18);
      cape.rotation.x = -0.1;
    }
    // Shoulder patch.
    const patch = add(this.upper, G.patch, new THREE.MeshStandardMaterial({ color: 0xa8552c, roughness: 0.8, side: THREE.DoubleSide }), -0.222, 0.33, 0.04, 0, -Math.PI / 2, 0);
    // Arms (pivot at shoulders).
    const armL = new THREE.Group();
    armL.position.set(-0.255, 0.44, 0);
    this.upper.add(armL);
    add(armL, G.upperArm, uniform, 0, -0.16, 0).rotation.z = -0.08;
    const foreL = new THREE.Group();
    foreL.position.set(0, -0.32, 0);
    armL.add(foreL);
    add(foreL, G.foreArm, uniform, 0, -0.15, 0);
    add(foreL, G.hand, gear, 0, -0.32, 0);
    const armR = new THREE.Group();
    armR.position.set(0.255, 0.44, 0);
    this.upper.add(armR);
    add(armR, G.upperArm, uniform, 0, -0.16, 0).rotation.z = 0.08;
    const foreR = new THREE.Group();
    foreR.position.set(0, -0.32, 0);
    armR.add(foreR);
    add(foreR, G.foreArm, uniform, 0, -0.15, 0);
    add(foreR, G.hand, gear, 0, -0.32, 0);
    this.arms = { armL, armR };
    // Aim pose: both arms forward.
    armR.rotation.set(-1.35, 0, -0.1);
    armL.rotation.set(-1.4, 0, 0.45);
    foreR.rotation.x = 0.55;
    foreL.rotation.x = 0.4;

    // Head.
    this.headPivot.position.set(0, 0.54, 0);
    this.upper.add(this.headPivot);
    add(this.headPivot, G.neck, skin, 0, 0.02, 0);
    add(this.headPivot, G.head, skin, 0, 0.16, 0.01);
    add(this.headPivot, G.helmet, gearLight, 0, 0.17, 0);
    add(this.headPivot, G.helmetRim, gearLight, 0, 0.13, 0);
    add(this.headPivot, G.face, black, 0, 0.14, 0.107); // balaclava / goggles
    const goggle = add(this.headPivot, new THREE.BoxGeometry(0.16, 0.035, 0.02), new THREE.MeshStandardMaterial({ color: 0x7a5a2a, roughness: 0.2, metalness: 0.8 }), 0, 0.175, 0.13);
    // Chin strap.
    add(this.headPivot, new THREE.BoxGeometry(0.02, 0.14, 0.02), gear, -0.12, 0.1, 0.03);
    // Bloody neck stump shown when a headshot removes the head.
    this.stump = add(
      this.upper,
      new THREE.SphereGeometry(0.11, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x5c0b08, roughness: 0.8 }),
      0, 0.5, 0
    );
    this.stump.scale.set(1, 0.55, 1);
    this.stump.visible = false;

    // Rifle held in front of the chest.
    this.rifle.position.set(0.05, 0.35, -0.3);
    this.rifle.rotation.set(-0.03, 0.05, 0);
    this.upper.add(this.rifle);
    const rifleBody = add(this.rifle, G.rifleBody, gunmetal, 0, 0, 0);
    if (this.type === 'marksman') {
      add(this.rifle, G.rifleBarrel, gunmetal, 0, 0.01, -0.52).rotation.x = Math.PI / 2;
      add(this.rifle, G.scope, black, 0, 0.09, -0.02).rotation.x = Math.PI / 2;
      add(this.rifle, G.rifleStock, wood, 0, -0.01, 0.36);
      add(this.rifle, new THREE.BoxGeometry(0.06, 0.12, 0.08), gunmetal, 0, -0.1, 0.02);
    } else if (this.type === 'heavy') {
      add(this.rifle, G.rifleBarrel, gunmetal, 0, 0.01, -0.55).rotation.x = Math.PI / 2;
      add(this.rifle, G.drum, gunmetal, 0, -0.14, -0.02).rotation.x = Math.PI / 2;
      add(this.rifle, new THREE.BoxGeometry(0.06, 0.1, 0.18), gunmetal, 0, -0.02, 0.3);
      add(this.rifle, new THREE.BoxGeometry(0.05, 0.06, 0.16), gear, 0.0, 0.08, -0.2);
    } else {
      add(this.rifle, G.rifleBarrel, gunmetal, 0, 0.01, -0.46).rotation.x = Math.PI / 2;
      add(this.rifle, G.rifleMag, gunmetal, 0, -0.11, -0.05, 0.25);
      add(this.rifle, G.rifleStock, wood, 0, -0.01, 0.34);
      add(this.rifle, new THREE.BoxGeometry(0.025, 0.05, 0.16), gunmetal, 0, 0.075, -0.07);
    }
    this.muzzle.position.set(0, 0.01, this.type === 'grunt' ? -0.75 : -0.85);
    this.rifle.add(this.muzzle);

    // Hands aligned to the rifle (visual only).
    add(this.rifle, G.hand, gear, 0.02, -0.08, 0.18);
    add(this.rifle, G.hand, gear, -0.02, -0.08, -0.16);
    // Muzzle flash sprite.
    const flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glintTexture('muzzle'),
        color: 0xffcf90,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0,
        toneMapped: false,
      })
    );
    flash.scale.setScalar(0.35);
    flash.position.copy(this.muzzle.position);
    this.rifle.add(flash);
    (this as any).flash = flash;
  }

  private buildLowModel() {
    const uniform = this.type === 'marksman' ? 0x6c6650 : this.type === 'heavy' ? 0x7a7059 : 0x8b7d5e;
    const parts: THREE.BufferGeometry[] = [];
    const paint = (geo: THREE.BufferGeometry, hex: number) => {
      const c = new THREE.Color(hex).convertSRGBToLinear();
      const n = geo.attributes.position.count;
      const arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return geo;
    };
    const body = new THREE.CapsuleGeometry(0.27, 0.82, 3, 7);
    body.translate(0, 1.12, 0);
    parts.push(paint(body, uniform));
    const head = new THREE.SphereGeometry(0.155, 8, 6);
    head.translate(0, 1.78, 0);
    parts.push(paint(head, 0x3d3f34));
    const legs = new THREE.BoxGeometry(0.32, 0.58, 0.24);
    legs.translate(0, 0.45, 0);
    parts.push(paint(legs, uniform));
    const rifle = new THREE.BoxGeometry(0.07, 0.09, 0.72);
    rifle.translate(0.22, 1.36, -0.18);
    parts.push(paint(rifle, 0x24262a));
    const merged = mergeGeometries(parts, false);
    if (!merged) return;
    merged.computeBoundingSphere();
    this.lowMesh = new THREE.Mesh(
      merged,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })
    );
    this.lowMesh.name = 'enemy-lod';
    this.lowMesh.visible = false;
    this.group.add(this.lowMesh);
  }

  private setLowLod(low: boolean) {
    if (low === this.lowActive) return;
    this.lowActive = low;
    for (const p of this.highParts) p.visible = !low;
    if (this.lowMesh) this.lowMesh.visible = low;
    this.shadow.visible = !low;
  }

  /** Conquest: defend this flag, or retake it once the player has taken it. */
  setObjective(x: number, z: number, radius: number, urgent: boolean) {
    if (this.objective) {
      this.objective.x = x;
      this.objective.z = z;
      this.objective.radius = radius;
      this.objective.urgent = urgent;
    } else {
      this.objective = { x, z, radius, urgent };
    }
  }

  private pickPatrol() {
    const o = this.objective;
    const cx = o ? o.x : this.home.x;
    const cz = o ? o.z : this.home.z;
    const a = this.rng() * Math.PI * 2;
    // A flag garrison walks its own ring; a normal patrol circles its spawn.
    const r = o ? Math.sqrt(this.rng()) * o.radius * 0.6 : 3 + this.rng() * 12;
    this.patrolTarget.set(cx + Math.cos(a) * r, 0, cz + Math.sin(a) * r);
    this.patrolTimer = 5 + this.rng() * 6;
  }

  rayHit(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { t: number; part: 'head' | 'body' } | null {
    if (this.dead) return null;
    let best: { t: number; part: 'head' | 'body' } | null = null;
    // Head sphere.
    const head = this.headPivot.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.17, 0));
    const oc = new THREE.Vector3().subVectors(head, origin);
    const tca = oc.dot(dir);
    if (tca > 0 && tca < maxDist) {
      const d2 = oc.lengthSq() - tca * tca;
      const r = 0.19;
      if (d2 < r * r) {
        const t = tca - Math.sqrt(Math.max(0, r * r - d2));
        if (t > 0) best = { t, part: 'head' };
      }
    }
    // Torso cylinder.
    const chest = this.upper.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.2, 0));
    const ox = origin.x - chest.x, oz = origin.z - chest.z;
    const a = dir.x * dir.x + dir.z * dir.z;
    if (a > 1e-7) {
      const b = 2 * (ox * dir.x + oz * dir.z);
      const c = ox * ox + oz * oz - 0.3 * 0.3;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        if (t > 0 && t < maxDist) {
          const y = origin.y + dir.y * t;
          if (y > this.pos.y + 0.75 && y < this.pos.y + 1.62) {
            if (!best || t < best.t) best = { t, part: 'body' };
          }
        }
      }
    }
    return best;
  }

  eye(out = new THREE.Vector3()) {
    return out.set(this.pos.x, this.pos.y + 1.68, this.pos.z);
  }

  chest(out = new THREE.Vector3()) {
    return out.set(this.pos.x, this.pos.y + 1.25, this.pos.z);
  }

  muzzleWorld(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.muzzle.getWorldPosition(out);
  }

  hasLOS() {
    const eye = this.eye(_tmpA);
    const target = this.player.camera.position;
    if (this.collision.segmentBlocked(eye, target)) return false;
    const dx = target.x - eye.x, dy = target.y - eye.y, dz = target.z - eye.z;
    const len = Math.hypot(dx, dy, dz);
    const t = this.hf.raycast(eye.x, eye.y, eye.z, dx / len, dy / len, dz / len, len);
    return !isFinite(t);
  }

  /** Scale this enemy for the current threat level without resetting damage taken. */
  setThreat(t: number) {
    t = Math.max(0.6, t);
    if (Math.abs(t - this.threat) < 0.01) return;
    const oldMax = this.maxHp;
    this.threat = t;
    this.maxHp = Math.round(this.baseMaxHp * t);
    this.hp = Math.max(1, Math.min(this.maxHp, this.hp + (this.maxHp - oldMax)));
  }

  alertTo(playerPos: THREE.Vector3, heard = false) {
    if (this.dead) return;
    this.lastSeen = playerPos.clone();
    if (this.state !== 'combat') {
      this.state = 'combat';
      this.reaction = heard ? 1.1 : 0.85 + this.rng() * 0.55;
      this.alert = 1;
      this.fireTimer = Math.max(this.fireTimer, this.reaction + 0.2);
    }
  }

  hit(amount: number, head: boolean, dir: THREE.Vector3) {
    if (this.dead) return;
    // A head hit on an unarmoured soldier is lethal, the way it reads in any
    // FPS: the helmeted heavy is the only one that can soak it.
    if (head && this.type !== 'heavy' && amount < this.hp) amount = this.hp + 1;
    this.hp -= amount;
    this.hitFlash = 0.1;
    for (const m of this.bloodMats) {
      if ((m as THREE.MeshStandardMaterial).emissive) {
        (m as THREE.MeshStandardMaterial).emissive.setRGB(0.5, 0.02, 0.01);
        (m as THREE.MeshStandardMaterial).emissiveIntensity = 1;
      }
    }
    this.alertTo(this.player.pos.clone(), true);
    // Being hit knocks the shooter off rhythm instead of triggering an instant reply.
    this.fireTimer = Math.max(this.fireTimer, 0.45 + this.rng() * 0.35);
    this.reaction = Math.max(this.reaction, 0.2);
    if (this.hp <= 0) {
      this.die(dir, head);
    }
  }

  private die(dir: THREE.Vector3, head: boolean) {
    this.dead = true;
    this.state = 'dead';
    this.hp = 0;
    this.deadT = 0;
    this.vel.set(dir.x * 1.2, 0, dir.z * 1.2);
    (this as any).fallDir = head ? -1 : 1;
    if (head) {
      // The head is gone; leave a stump and let the caller spray the blood.
      this.headPivot.visible = false;
      if (this.stump) this.stump.visible = true;
    }
    this.onDeath(this);
    const flash = (this as any).flash as THREE.Sprite;
    if (flash) flash.visible = false;
    this.glint.visible = false;
    this.shadow.visible = false;
  }

  update(dt: number, player: Player, time: number) {
    if (this.dead) {
      this.deadT += dt;
      // Fall flat, hold a beat, then fade away. Only the loot bag is left.
      const t = clamp01(this.deadT / 0.55);
      const fall = (this as any).fallDir as number;
      const eased = 1 - Math.pow(1 - t, 3);
      this.group.rotation.x = fall * eased * 1.48;
      this.group.position.x = this.pos.x + this.vel.x * Math.min(this.deadT, 0.6);
      this.group.position.z = this.pos.z + this.vel.z * Math.min(this.deadT, 0.6);
      this.group.position.y = this.pos.y;
      const fade = clamp01((this.deadT - 1.05) / 1.0);
      if (fade > 0) {
        for (const m of this.ownMats) {
          m.transparent = true;
          m.opacity = 1 - fade;
          m.depthWrite = fade < 0.35;
        }
      }
      if (fade >= 1) {
        this.group.visible = false;
        this.removed = true;
      }
      for (const m of this.bloodMats) {
        const mm = m as THREE.MeshStandardMaterial;
        if (mm.emissive) mm.emissiveIntensity = damp(mm.emissiveIntensity, 0, 8, dt);
      }
      return;
    }

    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.suppressT = Math.max(0, this.suppressT - dt);
    for (const m of this.bloodMats) {
      const mm = m as THREE.MeshStandardMaterial;
      if (mm.emissive) mm.emissiveIntensity = damp(mm.emissiveIntensity, 0, 20, dt);
    }

    const toPlayer = _tmpA.set(player.pos.x - this.pos.x, 0, player.pos.z - this.pos.z);
    const dist = toPlayer.length();
    this.setLowLod(dist > 78);
    // A dormant, un-alerted garrison far from the player can neither move nor
    // see: hide the whole group instead of submitting it to the renderer. It
    // reappears as the player closes in (and at once if it is alerted).
    const asleep = this.dormant && this.state === 'patrol' && dist > 160;
    if (this.group.visible === asleep) this.group.visible = !asleep;
    if (asleep) return;
    // Distance LOD: a far soldier keeps its full dt but ticks less often.
    // Skipped frames leave the transform untouched, so three.js skips its
    // matrix update too. Nothing at that distance reads a one-frame lag.
    const tickInterval = dist > 120 ? 1 / 15 : dist > 45 ? 1 / 30 : 0;
    this.tickAcc += dt;
    if (tickInterval > 0 && this.tickAcc < tickInterval) return;
    const step = tickInterval > 0 ? this.tickAcc : dt;
    this.tickAcc = 0;
    this.losTimer -= step;
    if (this.losTimer <= 0) {
      const awake = !this.dormant || dist < 14;
      if (dist < 40 || takeLosToken()) {
        this.losTimer = 0.1 + Math.random() * 0.08;
        this.canSeePlayer = awake && dist < 330 && this.hasLOS();
      } else {
        // Over budget this frame: retry next frame instead of piling on.
        this.losTimer = 0.02;
      }
    }
    const visible = this.canSeePlayer;

    if (this.state === 'patrol') {
      // Hearing / sight detection.
      if (visible && dist < (this.type === 'marksman' ? 340 : 240)) {
        this.alertTo(player.pos.clone());
        this.reaction = 0.8 + this.rng() * 0.55;
      }
      this.patrolTimer -= step;
      if (this.patrolTimer <= 0) this.pickPatrol();
      const target = _tmpB.set(this.patrolTarget.x, 0, this.patrolTarget.z);
      let patrolSpeed = 1.55;
      // Walk back to the assigned flag, and hurry when it has been taken.
      const objective = this.objective;
      if (objective) {
        const toFlag = Math.hypot(objective.x - this.pos.x, objective.z - this.pos.z);
        if (toFlag > objective.radius * 0.85) {
          target.set(objective.x, 0, objective.z);
          patrolSpeed = objective.urgent ? 3.2 : 2.3;
        }
      }
      const d = Math.hypot(target.x - this.pos.x, target.z - this.pos.z);
      if (d > 0.7 && !this.stationary && !this.dormant) {
        this.moveToward(target, patrolSpeed, step);
        this.walkPhase += step * 5.4 * (patrolSpeed / 1.55);
        this.moving = true;
      } else {
        this.moving = false;
      }
      const desired = Math.atan2(-(target.x - this.pos.x), -(target.z - this.pos.z));
      if (d > 0.7 && !this.stationary && !this.dormant) this.yaw = dampAngle(this.yaw, desired, 5, step);
      this.aimPitch = damp(this.aimPitch, -0.15, 5, step);
    } else if (this.state === 'combat') {
      if (this.combatStart === 0) this.combatStart = time;
      this.alert = Math.min(1, this.alert + step * 2);
      if (visible) this.lastSeen.copy(player.pos);
      const desiredYaw = Math.atan2(-toPlayer.x, -toPlayer.z);
      this.yaw = dampAngle(this.yaw, desiredYaw, 9, step);
      this.aimPitch = damp(this.aimPitch, Math.atan2(player.pos.y + player.curEye - (this.pos.y + 1.5), Math.max(1, dist)), 8, step);

      this.strafeTimer -= step;
      if (this.strafeTimer <= 0) {
        this.strafeTimer = 1.4 + this.rng() * 2.4;
        this.strafeDir = this.rng() < 0.5 ? -1 : 1;
      }
      let moveSpeed = 0;
      let moveDir = 0;
      if (this.type === 'marksman') {
        // Marksmen hold position.
        if (dist < 25) moveDir = -1;
      } else if (dist > 55) {
        moveDir = 1;
        moveSpeed = this.type === 'heavy' ? 1.7 : 2.5;
      } else if (dist < 14) {
        moveDir = -1;
        moveSpeed = 1.8;
      }
      if (!visible) {
        moveDir = 1;
        moveSpeed = 2.2;
      }
      const objective = this.objective;
      const toFlag = objective ? Math.hypot(objective.x - this.pos.x, objective.z - this.pos.z) : 0;
      // A garrison inside its ring does not chase a distant player, and a
      // hostile sent to retake a lost flag stays in the ring once it is there.
      const holdFlag =
        !!objective &&
        ((!objective.urgent && toFlag < objective.radius + 12 && dist > 50) ||
          (objective.urgent && toFlag <= objective.radius * 0.85 && (!visible || dist > 22)));
      const retakeFlag = !!objective && objective.urgent && toFlag > objective.radius * 0.6 && (dist > 30 || !visible);
      if (holdFlag) {
        moveDir = 0;
        moveSpeed = 0;
      }
      if (this.stationary) {
        this.moving = false;
      } else if (retakeFlag) {
        const dx = objective!.x - this.pos.x, dz = objective!.z - this.pos.z;
        this.yaw = dampAngle(this.yaw, Math.atan2(-dx, -dz), 6, step);
        this.moveToward(_tmpB.set(objective!.x, 0, objective!.z), 2.6, step);
        this.moving = true;
        this.walkPhase += step * 6.2;
      } else if (moveSpeed > 0) {
        const fwd = _tmpB.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).multiplyScalar(moveDir);
        const side = _tmpC.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.strafeDir * (visible ? 0.55 : 0.2));
        this.moveToward(_tmpD.copy(this.pos).addScaledVector(fwd, 1).addScaledVector(side, 1), moveSpeed, step);
        this.moving = true;
        this.walkPhase += step * 6.2 * (moveSpeed / 2.5);
      } else if (visible) {
        // Strafe in place.
        const side = _tmpC.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
        this.pos.x += side.x * this.strafeDir * 0.6 * step;
        this.pos.z += side.z * this.strafeDir * 0.6 * step;
        this.moving = false;
      } else {
        this.moving = false;
      }

      // Fire control.
      this.fireTimer -= step;
      if (visible && this.fireTimer <= 0 && this.reaction <= 0) {
        this.shoot(player, time);
      }
      if (visible) this.reaction = Math.max(0, this.reaction - step);
      if (!visible && time - Math.max(this.lastSeenTime, this.combatStart) > 6) {
        this.state = 'patrol';
        this.pickPatrol();
      }
      if (visible) this.lastSeenTime = time;
    }

    // Gravity + ground + colliders.
    const ground = this.hf.height(this.pos.x, this.pos.z);
    this.pos.y = Math.max(ground, this.collision.supportHeight(this.pos.x, this.pos.z, this.pos.y + 0.1, 0.6));
    this.collision.resolve(this.pos, 0.34, 1.7, this.vel, 0.5);
    this.group.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.group.rotation.y = this.yaw;

    // Aiming.
    this.upper.rotation.x = this.aimPitch * 0.8;
    this.upper.rotation.y = 0;
    this.rifle.rotation.x = this.aimPitch * 0.12;

    // Walk animation.
    const speed = this.moving ? 1 : 0;
    if (this.legs) {
      const sw = speed ? Math.sin(this.walkPhase) * 0.55 : 0;
      this.legs.thighL.rotation.x = damp(this.legs.thighL.rotation.x, sw, 12, dt);
      this.legs.thighR.rotation.x = damp(this.legs.thighR.rotation.x, -sw, 12, dt);
      this.legs.shinL.rotation.x = damp(this.legs.shinL.rotation.x, Math.max(0, -sw) * 0.8, 12, dt);
      this.legs.shinR.rotation.x = damp(this.legs.shinR.rotation.x, Math.max(0, sw) * 0.8, 12, dt);
    }
    if (this.arms) {
      const bob = speed ? Math.sin(this.walkPhase * 2) * 0.04 : 0;
      this.arms.armL.rotation.x = -1.4 + bob;
      this.arms.armR.rotation.x = -1.35 - bob;
    }
    // Head scan when idle.
    if (this.state !== 'combat') {
      this.headPivot.rotation.y = Math.sin(time * 0.6 + this.walkPhase) * 0.25;
      this.headPivot.rotation.x = 0;
    } else {
      this.headPivot.rotation.y = damp(this.headPivot.rotation.y, 0, 8, dt);
      this.headPivot.rotation.x = damp(this.headPivot.rotation.x, -this.aimPitch * 0.35, 8, dt);
    }
    this.upper.position.y = 1.18 + (this.moving ? Math.abs(Math.sin(this.walkPhase * 2)) * 0.02 : 0);

    this.group.updateMatrixWorld(true);

    // Muzzle flash + glint.
    const flash = (this as any).flash as THREE.Sprite;
    if (flash) {
      const ft = (this as any).flashT as number;
      if (ft > 0) {
        (this as any).flashT = ft - dt;
        flash.material.opacity = Math.max(0, ft / 0.05);
        if (ft <= dt) flash.material.opacity = 0;
      }
    }
    this.glintT = Math.max(0, this.glintT - dt);
    if (this.type === 'marksman' && this.state === 'combat' && this.alert > 0.5) {
      this.glint.material.opacity = 0.35 + Math.max(0, Math.sin(time * 4.2)) * 0.5;
    } else {
      this.glint.material.opacity = 0;
    }
    // Shadow follows the ground.
    this.shadow.position.y = (ground - this.pos.y) + 0.03;
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = ground > this.pos.y - 0.2 ? 0.45 : 0;
  }

  private lastSeenTime = 0;

  private moveToward(target: THREE.Vector3, speed: number, dt: number) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    this.vel.x = (dx / d) * speed;
    this.vel.z = (dz / d) * speed;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
  }

  /** Near-miss fire from the player: lose accuracy for a moment. */
  suppress() {
    this.suppressT = Math.max(this.suppressT, 1.6);
  }

  private shoot(player: Player, time: number) {
    const dist = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
    this.shots++;
    const origin = this.muzzleWorld(new THREE.Vector3());
    const target = new THREE.Vector3(
      player.pos.x + rand(-0.15, 0.15),
      player.pos.y + player.curEye - 0.25 + rand(-0.12, 0.12),
      player.pos.z + rand(-0.15, 0.15)
    );
    const dir = new THREE.Vector3().subVectors(target, origin).normalize();

    // Accuracy model: further, moving and crouched targets are harder to hit.
    const base = this.type === 'marksman' ? 0.5 : this.type === 'heavy' ? 0.32 : 0.36;
    const distFactor = clamp(1 - dist / 300, 0.16, 1);
    const speedFactor = player.onGround ? clamp(1 - Math.hypot(player.vel.x, player.vel.z) / 22, 0.5, 1) : 0.55;
    const crouch = player.crouching ? 0.78 : 1;
    const threatAcc = 0.9 + this.threat * 0.1;
    const hitChance = clamp(base * (0.3 + distFactor * 0.9) * speedFactor * crouch * threatAcc * (this.suppressT > 0 ? 0.45 : 1), 0.04, 0.7);

    const flash = (this as any).flash as THREE.Sprite;
    if (flash) {
      flash.material.opacity = 1;
      flash.material.rotation = Math.random() * Math.PI * 2;
      (this as any).flashT = 0.05;
    }
    const hit = this.rng() < hitChance;
    if (hit) {
      const baseDmg = this.type === 'marksman' ? 24 + this.rng() * 10 : this.type === 'heavy' ? 8 + this.rng() * 4 : 9 + this.rng() * 6;
      const dmg = baseDmg * (0.9 + this.threat * 0.1);
      this.onShoot(this, origin, dir, true, dmg);
    } else {
      // Near miss: aim slightly off the player.
      const off = new THREE.Vector3(this.rng() - 0.5, (this.rng() - 0.5) * 0.6, this.rng() - 0.5).multiplyScalar(1.4);
      const missTarget = target.clone().add(off);
      const missDir = new THREE.Vector3().subVectors(missTarget, origin).normalize();
      this.onShoot(this, origin, missDir, false, 0);
    }
    const rate = clamp(1 / (0.85 + this.threat * 0.15), 0.6, 1.1);
    this.fireTimer = (this.type === 'marksman'
      ? 2.8 + this.rng() * 2.2
      : this.type === 'heavy'
        ? 0.65 + this.rng() * 0.3
        : 1.4 + this.rng() * 1.4) * rate;
    // Burst handling for riflemen.
    if (this.type === 'grunt') {
      this.burst = 2 + Math.floor(this.rng() * 2);
      this.burstTimer = 0.12;
    }
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    if (this.lowMesh) {
      this.lowMesh.geometry.dispose();
      (this.lowMesh.material as THREE.Material).dispose();
      this.lowMesh = null;
    }
    for (const g of this.ownGeos) g.dispose();
    this.ownGeos = [];
    for (const m of this.ownMats) m.dispose();
    this.ownMats = [];
    this.removed = true;
  }
}

/**
 * Shared per-frame budget for distant line-of-sight raycasts. A cone of
 * enemies all checking LOS on the same frame is the one update spike that
 * shows up in traces; near enemies are never throttled, far ones retry a
 * frame or two later, which no one can see at that distance.
 */
const LOS_TOKENS_PER_WINDOW = 5;
const LOS_WINDOW_MS = 16;
let losTokens = LOS_TOKENS_PER_WINDOW;
let losWindowStart = -1e9;
function takeLosToken(): boolean {
  const now = performance.now();
  if (now - losWindowStart >= LOS_WINDOW_MS) {
    losWindowStart = now;
    losTokens = LOS_TOKENS_PER_WINDOW;
  }
  if (losTokens <= 0) return false;
  losTokens--;
  return true;
}

const _tmpA = new THREE.Vector3();
const _tmpB = new THREE.Vector3();
const _tmpC = new THREE.Vector3();
const _tmpD = new THREE.Vector3();

let _glintTex: THREE.Texture | null = null;
let _shadowTex: THREE.Texture | null = null;
export function contactShadowTexture() {
  return glintTexture('shadow');
}
function glintTexture(kind: 'glint' | 'shadow' | 'muzzle' = 'glint') {
  if (kind === 'shadow') {
    if (_shadowTex) return _shadowTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.7)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    _shadowTex = new THREE.CanvasTexture(c);
    return _shadowTex;
  }
  if (_glintTex) return _glintTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  if (kind === 'muzzle') {
    const g = ctx.createRadialGradient(64, 64, 1, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,230,1)');
    g.addColorStop(0.25, 'rgba(255,220,150,0.8)');
    g.addColorStop(1, 'rgba(255,160,60,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255,240,190,0.9)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(64, 64);
      ctx.lineTo(64 + Math.cos(a) * 55, 64 + Math.sin(a) * 55);
      ctx.stroke();
    }
  } else {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,250,235,0.8)');
    g.addColorStop(0.5, 'rgba(255,240,210,0.2)');
    g.addColorStop(1, 'rgba(255,240,210,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  _glintTex = new THREE.CanvasTexture(c);
  return _glintTex;
}
