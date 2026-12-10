import * as THREE from 'three';
import { Heightfield } from '../world/heightfield';
import { CollisionWorld } from '../core/collision';
import { Player } from './player';
import { Enemy, contactShadowTexture } from './enemy';
import { clamp, damp, dampAngle } from '../core/utils';

export type SquadOrder = 'follow' | 'hold';

/** One round fired by a squadmate, resolved by the game. */
export interface SquadShot {
  from: THREE.Vector3;
  to: THREE.Vector3;
  enemy: Enemy | null;
  dmg: number;
  dist: number;
}

const _from = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _goal = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _shotFrom = new THREE.Vector3();
const _shotTo = new THREE.Vector3();
/** Reused candidate list for target picking (never grows across calls). */
const _cands: Enemy[] = [];

/**
 * A friendly soldier who shadows the player, takes a firing position and
 * engages hostiles with short bursts. Obeys FOLLOW / HOLD, and drops the
 * fight to revive a downed player. Mates themselves cannot be downed.
 */
export class SquadMate {
  group = new THREE.Group();
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  yaw = 0;
  hp = 100;
  maxHp = 100;
  order: SquadOrder = 'follow';
  holdSpot = new THREE.Vector3();
  target: Enemy | null = null;
  /** When set, the mate drops the fight and runs to revive the player. */
  reviveAt: THREE.Vector3 | null = null;
  moving = false;
  readonly name: string;

  private upper = new THREE.Group();
  private legs: THREE.Group[] = [];
  private arms: THREE.Group[] = [];
  private rifle = new THREE.Group();
  private muzzle = new THREE.Object3D();
  private head = new THREE.Group();
  private ownMats: THREE.Material[] = [];
  private ownGeos: THREE.BufferGeometry[] = [];
  private walkPhase = Math.random() * 6;
  private fireTimer = 1.4;
  private burst = 0;
  private burstTimer = 0;
  private scanTimer = Math.random() * 0.25;
  private strafeDir = 1;
  private strafeTimer = 0;
  private kick = 0;
  private seesTimer = 0;
  private seesTarget = false;
  private slot: number;

  constructor(
    private hf: Heightfield,
    private collision: CollisionWorld,
    x: number,
    z: number,
    slot: number,
    name: string
  ) {
    this.slot = slot;
    this.name = name;
    this.pos.set(x, hf.height(x, z) + 0.05, z);
    this.holdSpot.copy(this.pos);
    this.buildModel();
    this.group.position.copy(this.pos);
  }

  private mat(color: number, roughness = 0.9, metalness = 0) {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    this.ownMats.push(m);
    return m;
  }

  private box(parent: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    const geo = new THREE.BoxGeometry(w, h, d);
    this.ownGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private buildModel() {
    const uniform = this.mat(0x4d5a45, 0.94);
    const uniformDark = this.mat(0x3c4636, 0.95);
    const gear = this.mat(0x2c2e27, 0.8, 0.1);
    const skin = this.mat(0x8d6449, 0.9);
    const black = this.mat(0x191a18, 0.7);
    const metal = this.mat(0x2a2b2c, 0.45, 0.8);
    const accent = this.mat(0x3f7fb5, 0.7, 0.2);

    // Legs: one swinging group per side, boot included.
    for (const s of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(s * 0.11, 0.9, 0);
      this.group.add(leg);
      this.box(leg, 0.16, 0.48, 0.18, uniform, 0, -0.24, 0);
      this.box(leg, 0.14, 0.42, 0.16, uniformDark, 0, -0.66, 0.01);
      this.box(leg, 0.16, 0.12, 0.3, black, 0, -0.85, 0.05);
      this.legs.push(leg);
    }
    this.box(this.group, 0.34, 0.2, 0.22, uniformDark, 0, 0.98, 0);

    // Upper body.
    this.upper.position.set(0, 1.18, 0);
    this.group.add(this.upper);
    this.box(this.upper, 0.43, 0.56, 0.25, uniform, 0, 0.2, 0);
    this.box(this.upper, 0.47, 0.4, 0.31, gear, 0, 0.2, 0.005);
    this.box(this.upper, 0.33, 0.4, 0.18, gear, 0, 0.22, -0.21);
    this.box(this.upper, 0.12, 0.06, 0.02, accent, -0.16, 0.34, 0.16);

    // Head + helmet.
    this.head.position.set(0, 0.46, 0);
    this.upper.add(this.head);
    this.box(this.head, 0.09, 0.1, 0.09, skin, 0, 0.03, 0);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.125, 10, 8), skin);
    this.ownGeos.push(skull.geometry);
    skull.position.y = 0.12;
    this.head.add(skull);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 10, 7, 0, Math.PI * 2, 0, Math.PI * 0.6), uniformDark);
    this.ownGeos.push(helmet.geometry);
    helmet.position.y = 0.16;
    this.head.add(helmet);

    // Arms: right hand on the grip, left under the barrel.
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 0.26, 0.4, 0);
      this.upper.add(arm);
      this.box(arm, 0.11, 0.32, 0.13, uniform, 0, -0.16, 0, s * 0.5, 0, 0);
      this.box(arm, 0.1, 0.26, 0.11, skin, 0, -0.36, s * 0.14);
      this.arms.push(arm);
    }

    // Rifle held across the chest; the muzzle marks where rounds leave.
    this.rifle.position.set(0.1, 0.26, -0.12);
    this.upper.add(this.rifle);
    this.box(this.rifle, 0.06, 0.09, 0.62, black, 0, 0, -0.12);
    this.box(this.rifle, 0.05, 0.17, 0.09, metal, 0, -0.1, -0.05);
    this.box(this.rifle, 0.055, 0.11, 0.24, uniformDark, 0, -0.01, 0.28);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.5, 8), metal);
    this.ownGeos.push(barrel.geometry);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.01, -0.55);
    this.rifle.add(barrel);
    this.muzzle.position.set(0, 0.01, -0.8);
    this.rifle.add(this.muzzle);

    // Friend-or-foe marker: a small blue chevron over the helmet.
    const marker = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.09),
      new THREE.MeshBasicMaterial({ color: 0x59a8ff, transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false })
    );
    this.ownGeos.push(marker.geometry);
    this.ownMats.push(marker.material as THREE.Material);
    marker.position.set(0, 2.0, 0);
    this.group.add(marker);

    const blobMat = new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.45, depthWrite: false, color: 0x000000 });
    this.ownMats.push(blobMat);
    const blobGeo = new THREE.PlaneGeometry(1.4, 1.4);
    this.ownGeos.push(blobGeo);
    const blob = new THREE.Mesh(blobGeo, blobMat);
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.03;
    this.group.add(blob);
  }

  /** World-space muzzle position. */
  muzzleWorld(out = new THREE.Vector3()) {
    this.group.updateMatrixWorld(true);
    return this.muzzle.getWorldPosition(out);
  }

  setOrder(order: SquadOrder) {
    this.order = order;
    if (order === 'hold') this.holdSpot.copy(this.pos);
  }

  private canSee(e: Enemy) {
    const from = _from.set(this.pos.x, this.pos.y + 1.5, this.pos.z);
    e.chest(_aim);
    _dir.copy(_aim).sub(from);
    const dist = _dir.length();
    if (dist < 0.5) return true;
    _dir.divideScalar(dist);
    if (this.hf.raycast(from.x, from.y, from.z, _dir.x, _dir.y, _dir.z, dist - 0.4) < dist - 0.4) return false;
    return !this.collision.raycast(from, _dir, dist - 0.4);
  }

  private pickTarget(enemies: Enemy[]) {
    _cands.length = 0;
    for (const e of enemies) {
      if (e.dead || e.removed || e.dormant) continue;
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      if (dx * dx + dz * dz > 46 * 46) continue;
      _cands.push(e);
    }
    if (!_cands.length) return null;
    const px = this.pos.x, pz = this.pos.z;
    _cands.sort((a, b) => (a.pos.x - px) ** 2 + (a.pos.z - pz) ** 2 - ((b.pos.x - px) ** 2 + (b.pos.z - pz) ** 2));
    // Nearest visible wins; a hidden one only ever beats a visible target
    // 100 m further away, which cannot happen inside 46 m. Cap the raycasts
    // so a full garrison never turns one scan into dozens of LOS checks.
    const fallback: Enemy | null = _cands[0];
    for (let i = 0; i < _cands.length && i < 4; i++) {
      const e = _cands[i];
      if (this.canSee(e)) return e;
    }
    return fallback;
  }

  update(dt: number, player: Player, enemies: Enemy[], fire: (shot: SquadShot) => void) {
    const revive = this.reviveAt;
    if (revive) {
      this.target = null;
    } else {
      this.scanTimer -= dt;
      if (this.scanTimer <= 0) {
        this.scanTimer = 0.24 + Math.random() * 0.12;
        const prev = this.target;
        this.target = this.pickTarget(enemies);
        if (this.target !== prev) this.seesTimer = 0;
      }
      if (this.target && (this.target.dead || this.target.removed || this.target.dormant)) this.target = null;
    }
    const t = this.target;
    const distT = t ? Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z) : Infinity;
    // LOS is a raycast pair; refresh it a few times a second, not every frame.
    this.seesTimer -= dt;
    if (!t) this.seesTarget = false;
    else if (this.seesTimer <= 0) {
      this.seesTimer = 0.12 + Math.random() * 0.06;
      this.seesTarget = this.canSee(t);
    }
    const seesT = t ? this.seesTarget : false;

    // ---- movement: revive, engage, follow the player, or hold ------------
    let goal: THREE.Vector3 | null = null;
    let speed = 0;
    if (revive) {
      const dd = Math.hypot(revive.x - this.pos.x, revive.z - this.pos.z);
      if (dd > 1.3) {
        goal = _goal.copy(revive);
        speed = dd > 8 ? 6 : 3.2;
      }
    } else if (t && distT < 42) {
      if (distT > 30) {
        goal = _goal.copy(t.pos);
        speed = 3;
      } else if (distT < 10) {
        goal = _goal.copy(this.pos).addScaledVector(_dir.set(this.pos.x - t.pos.x, 0, this.pos.z - t.pos.z).normalize(), 2);
        speed = 2.2;
      }
    }
    if (!goal && !revive) {
      if (this.order === 'follow') {
        const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
        const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
        const side = this.slot === 0 ? -1.8 : 1.8;
        _goal.set(player.pos.x - fx * 3 + rx * side, 0, player.pos.z - fz * 3 + rz * side);
        const dd = Math.hypot(_goal.x - this.pos.x, _goal.z - this.pos.z);
        if (dd > 2.2) {
          goal = _goal;
          speed = dd > 14 ? 5.6 : dd > 6 ? 3.4 : 2;
        }
      } else {
        const dd = Math.hypot(this.holdSpot.x - this.pos.x, this.holdSpot.z - this.pos.z);
        if (dd > 1.2) {
          goal = this.holdSpot;
          speed = dd > 10 ? 4.4 : 2.4;
        }
      }
    }
    this.moving = !!goal && speed > 0;
    if (goal) {
      const dx = goal.x - this.pos.x;
      const dz = goal.z - this.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      this.pos.x += (dx / len) * speed * dt;
      this.pos.z += (dz / len) * speed * dt;
      this.collision.resolve(this.pos, 0.4, 1.7, this.vel, 0.5);
      this.pos.y = this.hf.height(this.pos.x, this.pos.z);
      this.walkPhase += dt * (3 + speed * 1.4);
    }
    // Never lose the player behind a wall or a long drive: catch up.
    if (this.order === 'follow') {
      const gap = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
      if (gap > 70) {
        this.pos.set(player.pos.x + (this.slot === 0 ? -2 : 2), 0, player.pos.z + 2);
        this.collision.resolve(this.pos, 0.4, 1.7, this.vel, 0.5);
        this.pos.y = this.hf.height(this.pos.x, this.pos.z);
      }
    }

    // ---- facing ----------------------------------------------------------
    let faceYaw: number;
    if (revive) faceYaw = Math.atan2(-(revive.x - this.pos.x), -(revive.z - this.pos.z));
    else if (t) faceYaw = Math.atan2(-(t.pos.x - this.pos.x), -(t.pos.z - this.pos.z));
    else if (this.moving && goal) faceYaw = Math.atan2(-(goal.x - this.pos.x), -(goal.z - this.pos.z));
    else faceYaw = player.yaw;
    this.yaw = dampAngle(this.yaw, faceYaw, t || revive ? 9 : 5, dt);

    // ---- firing ----------------------------------------------------------
    this.fireTimer -= dt;
    if (!revive && t && seesT && distT < 46) {
      if (this.burst > 0) {
        this.burstTimer -= dt;
        if (this.burstTimer <= 0) {
          this.burstTimer = 0.14;
          this.burst--;
          this.shoot(t, distT, fire);
        }
      } else if (this.fireTimer <= 0) {
        this.burst = 3;
        this.burstTimer = 0;
        this.fireTimer = 1.2 + Math.random() * 1.1;
      }
    }

    // ---- pose ------------------------------------------------------------
    const swing = this.moving ? Math.sin(this.walkPhase) * 0.55 : 0;
    this.legs[0].rotation.x = damp(this.legs[0].rotation.x, swing, 12, dt);
    this.legs[1].rotation.x = damp(this.legs[1].rotation.x, -swing, 12, dt);
    this.arms[0].rotation.x = damp(this.arms[0].rotation.x, -swing * 0.25, 10, dt);
    this.arms[1].rotation.x = damp(this.arms[1].rotation.x, swing * 0.25, 10, dt);
    this.kick = damp(this.kick, 0, 14, dt);
    this.rifle.position.z = -0.12 + this.kick * 0.05;
    const kneel = revive ? clamp(1.6 - Math.hypot(revive.x - this.pos.x, revive.z - this.pos.z), 0, 1) * 0.9 : 0;
    const aimPitch = t ? Math.atan2(t.pos.y + 1.2 - (this.pos.y + 1.55), Math.max(2, distT)) : 0;
    this.upper.rotation.x = damp(this.upper.rotation.x, -aimPitch - kneel, 8, dt);
    this.head.rotation.y = damp(this.head.rotation.y, t ? 0 : Math.sin(this.walkPhase * 0.3) * 0.2, 4, dt);

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
  }

  private shoot(t: Enemy, dist: number, fire: (shot: SquadShot) => void) {
    const from = this.muzzleWorld(_muzzle);
    t.chest(_aim);
    const dir = _dir.copy(_aim).sub(from).normalize();
    const spread = clamp(0.16 + dist / 160, 0.16, 0.6);
    const hit = Math.random() < clamp(0.92 - dist / 55, 0.2, 0.85);
    const to = _shotTo.copy(_aim);
    if (hit) {
      to.x += (Math.random() - 0.5) * 0.3;
      to.y += (Math.random() - 0.5) * 0.3;
      to.z += (Math.random() - 0.5) * 0.3;
    } else {
      to.addScaledVector(dir, 30);
      to.x += (Math.random() - 0.5) * spread * 20;
      to.y += (Math.random() - 0.5) * spread * 8;
      to.z += (Math.random() - 0.5) * spread * 20;
    }
    this.kick = 1;
    // The game clones from/to before the next frame, so scratch vectors are safe.
    fire({ from: _shotFrom.copy(from), to, enemy: hit ? t : null, dmg: hit ? 9 + Math.random() * 5 : 0, dist });
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    for (const g of this.ownGeos) g.dispose();
    for (const m of this.ownMats) m.dispose();
    this.ownGeos = [];
    this.ownMats = [];
  }
}
