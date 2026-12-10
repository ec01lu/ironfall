import * as THREE from 'three';
import { WorldApi } from '../world/api';
import { Player } from '../entities/player';
import { Inventory } from '../items/inventory';
import { HUD } from '../ui/hud';
import { ItemId } from '../items/items';

/**
 * Supply drops: every few minutes a parachute crate falls near the player,
 * lands with a pulsing beacon and pays out when you walk up to it. Three cheap
 * meshes, no UI, no interaction key.
 */

export interface DropContext {
  player: Player;
  world: WorldApi;
  inventory: Inventory;
  hud: HUD;
}

const LOOT: { id: ItemId; min: number; max: number }[] = [
  { id: 'ammo44', min: 8, max: 16 },
  { id: 'ammo556', min: 24, max: 48 },
  { id: 'ammo12g', min: 6, max: 12 },
  { id: 'medkit', min: 1, max: 1 },
  { id: 'scrap', min: 6, max: 12 },
  { id: 'ration', min: 1, max: 2 },
  { id: 'bandage', min: 2, max: 4 },
];

const FIRST_DROP = 75;
const DROP_EVERY = 190;

export class SupplyDropSystem {
  private group: THREE.Group | null = null;
  private chute: THREE.Mesh | null = null;
  private ring: THREE.Mesh | null = null;
  private crate: THREE.Mesh | null = null;
  private pos = new THREE.Vector3();
  private groundY = 0;
  private y = 0;
  private falling = false;
  private time = 0;
  private timer = FIRST_DROP;
  /** Seconds the landed crate waits before giving up and leaving. */
  private life = 0;
  private mat = new THREE.MeshStandardMaterial({ color: 0x5d6642, roughness: 0.8, metalness: 0.1, flatShading: true });
  private bandMat = new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.55, metalness: 0.2 });
  private chuteMat = new THREE.MeshStandardMaterial({ color: 0xb8462f, roughness: 0.9, flatShading: true, side: THREE.DoubleSide });
  private ringMat = new THREE.MeshStandardMaterial({ color: 0xffc04a, emissive: 0xff9a1a, emissiveIntensity: 2.2, roughness: 0.5 });

  constructor(private scene: THREE.Scene) {}

  get landed() {
    return !!this.group && !this.falling;
  }

  get active() {
    return !!this.group;
  }

  update(dt: number, ctx: DropContext) {
    this.time += dt;
    if (!this.group) {
      this.timer -= dt;
      if (this.timer <= 0) this.spawnNow(ctx);
      return;
    }
    if (this.falling) {
      this.y -= dt * 8;
      this.group.position.y = this.y;
      this.group.rotation.y += dt * 0.35;
      if (this.y <= this.groundY) {
        this.y = this.groundY;
        this.group.position.y = this.y;
        this.group.rotation.y = 0;
        this.falling = false;
        this.life = 150;
        if (this.chute) this.chute.visible = false;
        ctx.hud.banner('SUPPLY DROP', 'CRATE LANDED NEARBY', 'FOLLOW THE BEACON', 2.8);
      }
      return;
    }
    this.life -= dt;
    if (this.ring) {
      this.ring.rotation.z += dt * 1.6;
      this.ring.position.y = 0.6 + Math.sin(this.time * 3) * 0.18;
      this.ringMat.emissiveIntensity = 1.6 + Math.sin(this.time * 4) * 0.7;
    }
    if (this.crate) this.crate.rotation.y += dt * 0.4;
    const d = Math.hypot(ctx.player.pos.x - this.pos.x, ctx.player.pos.z - this.pos.z);
    if (d < 2.9) {
      this.open(ctx);
    } else if (this.life <= 0) {
      this.despawn();
    }
  }

  /** Drop a crate right now; used by the timer and by regressions. */
  spawnNow(ctx: DropContext) {
    const { player, world } = ctx;
    let x = player.pos.x, z = player.pos.z;
    for (let tries = 0; tries < 10; tries++) {
      const a = Math.random() * Math.PI * 2;
      const r = 35 + Math.random() * 30;
      x = player.pos.x + Math.cos(a) * r;
      z = player.pos.z + Math.sin(a) * r;
      const ext = world.config.extent * 0.95;
      if (Math.abs(x) > ext || Math.abs(z) > ext) continue;
      if (world.isWater(x, z)) continue;
      break;
    }
    this.groundY = world.heightAt(x, z);
    this.y = this.groundY + 48;
    this.pos.set(x, this.groundY, z);
    this.falling = true;
    this.timer = DROP_EVERY;

    const g = new THREE.Group();
    g.position.set(x, this.y, z);
    g.name = 'supply-drop';
    const crate = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.95, 1.25), this.mat);
    crate.castShadow = true;
    crate.receiveShadow = true;
    g.add(crate);
    const band = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.18, 1.3), this.bandMat);
    band.position.y = 0.1;
    g.add(band);
    this.crate = crate;
    const chute = new THREE.Mesh(new THREE.ConeGeometry(1.7, 1.5, 8, 1, true), this.chuteMat);
    chute.position.y = 2.5;
    chute.rotation.x = Math.PI;
    g.add(chute);
    this.chute = chute;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.4, 0.055, 4, 20), this.ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.6;
    ring.visible = false;
    g.add(ring);
    this.ring = ring;
    this.scene.add(g);
    this.group = g;
  }

  private open(ctx: DropContext) {
    const lines: string[] = [];
    for (const l of LOOT) {
      if (Math.random() < 0.12 && l.id !== 'medkit') continue;
      const n = l.min + Math.floor(Math.random() * (l.max - l.min + 1));
      const left = ctx.inventory.add(l.id, n);
      const got = n - left;
      if (got > 0) lines.push(`${got} ${l.id.toUpperCase()}`);
    }
    ctx.hud.pickup('SUPPLY DROP LOOTED', 'good');
    ctx.hud.banner('SUPPLY DROP', 'CRATE SECURED', lines.slice(0, 4).join(' · ') || 'SALVAGE', 3);
    this.despawn();
  }

  private despawn() {
    if (!this.group) return;
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
    });
    this.group = null;
    this.crate = this.chute = this.ring = null;
    this.timer = DROP_EVERY;
  }

  /** Test/debug: clear the current drop and restart the timer. */
  reset() {
    this.despawn();
    this.timer = FIRST_DROP;
  }
}
