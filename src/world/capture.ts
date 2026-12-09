import * as THREE from 'three';
import { Heightfield, LOCATIONS } from './heightfield';
import { MONUMENTS } from './monuments';

export type CaptureOwner = 'player' | 'enemy';

export interface CaptureDef {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
}

const OWNER_COLOR: Record<CaptureOwner, number> = {
  player: 0xe0a24a,
  enemy: 0xc0392b,
};

/** Enemy reinforcement pool at the start of Night Raid. */
export const CAPTURE_TICKETS = 300;
/**
 * Tickets bled per second by one fully held flag. Three flags at full control
 * cost 2.1 tickets/s, so a clean hold takes roughly 2.5 minutes instead of the
 * 43 seconds a flat 2/s-per-flag drain gave.
 */
const BLEED_PER_FLAG = 0.7;
/** Game seconds needed to swing a flag from one end of the bar to the other. */
const CAPTURE_SECONDS = 10;

/**
 * Conquest flags, read from the live monument layout: every monument that
 * carries flags contributes its own (checkpoint, Outpost Kilo, village depot).
 * Nothing here is a fixed coordinate any more.
 */
export function conquestFlags(): CaptureDef[] {
  return MONUMENTS.filter((m) => m.flags?.length).flatMap((m) => m.flags!);
}

/** Kept for the old call sites while the rebuild lands. */
export const NIGHT_RAID_FLAGS: CaptureDef[] = [
  { id: 'A', label: 'CHECKPOINT', x: 68, z: -8, radius: 18 },
  { id: 'B', label: 'OUTPOST KILO', x: 0, z: -60, radius: 22 },
  { id: 'C', label: 'VILLAGE DEPOT', x: 160, z: -48, radius: 18 },
];

/**
 * Ground ring that follows the heightfield instead of floating on one plane.
 * Two thin bands in one geometry: a wide outer band plus an inner tick line.
 */
function groundRing(hf: Heightfield, def: CaptureDef, baseY: number): THREE.BufferGeometry {
  const segs = 72;
  const bands: [number, number][] = [
    [def.radius - 1.25, def.radius - 0.45],
    [def.radius - 0.3, def.radius],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  let base = 0;
  for (const [r0, r1] of bands) {
    const start = base;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      for (const r of [r0, r1]) {
        const x = ca * r, z = sa * r;
        positions.push(x, hf.height(def.x + x, def.z + z) - baseY + 0.07, z);
        base++;
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = start + i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * One Conquest-style flag: stand inside with no hostiles to push it to the
 * player, hostiles inside with you absent push it back. Ownership only flips
 * when the bar fills, like Battlefield.
 */
export class CapturePoint {
  owner: CaptureOwner = 'enemy';
  /** -1 fully enemy, +1 fully player. */
  value = -1;
  /** Player and at least one hostile are both inside the ring. */
  contested = false;
  readonly def: CaptureDef;
  private group = new THREE.Group();
  private flagMat: THREE.MeshBasicMaterial;
  private ringMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, hf: Heightfield, def: CaptureDef) {
    this.def = def;
    const y = hf.height(def.x, def.z);
    this.group.position.set(def.x, y, def.z);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3a3630, roughness: 0.8, metalness: 0.4 });
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 6.4, 6), poleMat);
    pole.position.y = 3.2;
    pole.castShadow = true;
    this.group.add(pole);

    this.flagMat = new THREE.MeshBasicMaterial({ color: OWNER_COLOR.enemy, side: THREE.DoubleSide, toneMapped: false });
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 1.35), this.flagMat);
    flag.position.set(1.3, 5.6, 0);
    this.group.add(flag);

    this.ringMat = new THREE.MeshBasicMaterial({
      color: OWNER_COLOR.enemy,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });
    const ring = new THREE.Mesh(groundRing(hf, def, y), this.ringMat);
    this.group.add(ring);
    scene.add(this.group);
  }

  private repaint() {
    this.flagMat.color.setHex(OWNER_COLOR[this.owner]);
    this.ringMat.color.setHex(OWNER_COLOR[this.owner]);
  }

  /** Flags stay hidden until the Conquest activity begins. */
  setVisible(v: boolean) {
    this.group.visible = v;
  }

  /** Restore captured progress from a save without re-awarding any score. */
  setState(owner: CaptureOwner, value: number) {
    this.owner = owner;
    this.value = Math.min(1, Math.max(-1, value));
    this.contested = false;
    this.repaint();
  }

  /** Push the bar for one step; returns true when ownership flips. */
  update(dt: number, playerInside: boolean, enemiesInside: number): boolean {
    this.contested = playerInside && enemiesInside > 0;
    if (playerInside && enemiesInside === 0) this.value = Math.min(1, this.value + dt / (CAPTURE_SECONDS / 2));
    else if (enemiesInside > 0 && !playerInside) this.value = Math.max(-1, this.value - dt / (CAPTURE_SECONDS / 2));
    const next: CaptureOwner = this.value >= 1 ? 'player' : this.value <= -1 ? 'enemy' : this.owner;
    if (next === this.owner) return false;
    this.owner = next;
    this.repaint();
    return true;
  }

  dispose(scene: THREE.Scene) {
    scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((mat) => mat.dispose());
    });
  }
}

export interface CaptureTick {
  captured: CapturePoint | null;
  lost: CapturePoint | null;
  victory: boolean;
}

/** Serialised Conquest state so a save/continue keeps the flags and tickets. */
export interface CaptureSave {
  t: number;
  p: { id: string; owner: CaptureOwner; value: number }[];
}

/**
 * The flag network and the enemy reinforcement pool. Holding flags bleeds the
 * pool; at zero the assault is won even with hostiles left alive.
 */
export class CaptureNetwork {
  readonly points: CapturePoint[];
  tickets = CAPTURE_TICKETS;

  constructor(scene: THREE.Scene, hf: Heightfield, defs: CaptureDef[]) {
    this.points = defs.map((d) => new CapturePoint(scene, hf, d));
  }

  update(dt: number, player: { x: number; z: number; dead: boolean }, enemies: { pos: { x: number; z: number }; dead: boolean }[]): CaptureTick {
    const tick: CaptureTick = { captured: null, lost: null, victory: false };
    // Squared-distance checks: no hypot, no per-point closure, no reduce.
    for (const p of this.points) {
      const r2 = p.def.radius * p.def.radius;
      let enemiesInside = 0;
      for (const e of enemies) {
        if (e.dead) continue;
        const dx = e.pos.x - p.def.x, dz = e.pos.z - p.def.z;
        if (dx * dx + dz * dz <= r2) enemiesInside++;
      }
      const px = player.x - p.def.x, pz = player.z - p.def.z;
      const playerInside = !player.dead && px * px + pz * pz <= r2;
      const flipped = p.update(dt, playerInside, enemiesInside);
      if (flipped) {
        if (p.owner === 'player') tick.captured = p;
        else tick.lost = p;
      }
    }
    // Bleed by actual control, not by ownership: a flag being retaken bleeds
    // only for the part of the bar still under our control, and none at all
    // once it reaches neutral.
    let drain = 0;
    for (const p of this.points) if (p.owner === 'player') drain += BLEED_PER_FLAG * Math.max(0, p.value);
    this.tickets = Math.max(0, this.tickets - drain * dt);
    tick.victory = this.tickets <= 0;
    return tick;
  }

  /** A kill thins the reinforcement pool too. */
  addKill() {
    this.tickets = Math.max(0, this.tickets - 3);
  }

  snapshot() {
    return this.points.map((p) => ({ id: p.def.id, label: p.def.label, owner: p.owner, value: p.value, contested: p.contested }));
  }

  setVisible(v: boolean) {
    for (const p of this.points) p.setVisible(v);
  }

  serialize(): CaptureSave {
    return { t: this.tickets, p: this.points.map((p) => ({ id: p.def.id, owner: p.owner, value: p.value })) };
  }

  restore(save: CaptureSave | null | undefined) {
    if (!save) return;
    if (typeof save.t === 'number') this.tickets = Math.min(CAPTURE_TICKETS, Math.max(0, save.t));
    for (const point of this.points) {
      const saved = save.p?.find((s) => s.id === point.def.id);
      if (saved) point.setState(saved.owner === 'player' ? 'player' : 'enemy', saved.value);
    }
  }

  dispose(scene: THREE.Scene) {
    for (const p of this.points) p.dispose(scene);
  }
}
