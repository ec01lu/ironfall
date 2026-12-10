import * as THREE from 'three';
import { WorldApi } from '../../world/api';
import { Player } from '../../entities/player';
import { Input } from '../../core/input';
import { Inventory } from '../../items/inventory';
import { HUD } from '../../ui/hud';
import { Effects } from '../../fx/effects';
import { mulberry32 } from '../../core/utils';
import { AnimalBehavior, SPECIES, SpeciesDef, SpeciesId, speciesGeometry } from './species';

/**
 * Wildlife: a handful of low-poly animals around the player, each species one
 * InstancedMesh. Deer run, boars charge, wolves hunt, bears maul. Hunting them
 * with a gun or your fists pays out jerky and cloth.
 */

export interface WildlifeContext {
  player: Player;
  camera: THREE.PerspectiveCamera;
  input: Input;
  inventory: Inventory;
  hud: HUD;
  effects: Effects;
  world: WorldApi;
  buildMode: boolean;
}

interface Animal {
  key: number;
  species: SpeciesId;
  def: SpeciesDef;
  pos: THREE.Vector3;
  dir: THREE.Vector2;
  yaw: number;
  hp: number;
  maxHp: number;
  state: AnimalBehavior;
  stateT: number;
  attackT: number;
  hitT: number;
  dead: boolean;
  deathT: number;
  active: boolean;
  bob: number;
}

const MAX_ANIMALS = 9;
const SPAWN_MIN = 42;
const SPAWN_MAX = 105;
const DESPAWN = 150;

/** Which species a biome favors. Unknown/new biomes fall back to scrub. */
const BIOME_SPECIES: Record<string, [SpeciesId, number][]> = {
  forest: [['deer', 0.42], ['boar', 0.3], ['bear', 0.14], ['wolf', 0.14]],
  rock: [['wolf', 0.36], ['bear', 0.24], ['boar', 0.22], ['deer', 0.18]],
  scrub: [['boar', 0.38], ['deer', 0.4], ['wolf', 0.22]],
  sand: [['boar', 0.45], ['deer', 0.35], ['wolf', 0.2]],
  coast: [['deer', 0.42], ['boar', 0.38], ['wolf', 0.2]],
  water: [],
  // The late biomes keep their own character instead of falling back to scrub.
  tundra: [['wolf', 0.4], ['bear', 0.3], ['deer', 0.3]],
  badlands: [['boar', 0.42], ['wolf', 0.34], ['deer', 0.24]],
  marsh: [['boar', 0.44], ['deer', 0.34], ['wolf', 0.22]],
  ash: [['wolf', 0.44], ['bear', 0.34], ['boar', 0.22]],
  autumn: [['deer', 0.46], ['boar', 0.28], ['bear', 0.16], ['wolf', 0.1]],
};

const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

export class WildlifeSystem {
  private inst: Partial<Record<SpeciesId, THREE.InstancedMesh>> = {};
  private animals: Animal[] = [];
  private rng = mulberry32(0x51f0d);
  private spawnT = 1.5;
  private time = 0;
  private nextKey = 1;

  constructor(private scene: THREE.Scene) {
    for (const id of Object.keys(SPECIES) as SpeciesId[]) {
      const def = SPECIES[id];
      const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.02, flatShading: true });
      const inst = new THREE.InstancedMesh(speciesGeometry(id), mat, 6);
      inst.castShadow = false;
      inst.receiveShadow = true;
      inst.frustumCulled = false;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      inst.count = 0;
      inst.name = `wildlife-${id}`;
      this.scene.add(inst);
      this.inst[id] = inst;
      void def;
    }
  }

  /** Live animals, for the HUD or a regression check. */
  get alive() {
    return this.animals.filter((a) => a.active && !a.dead);
  }

  update(dt: number, ctx: WildlifeContext) {
    this.time += dt;
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 2.2;
      this.trySpawn(ctx);
    }
    if (ctx.input.locked && ctx.input.mousePressed[0] && !ctx.buildMode) this.tryHit(ctx);
    for (const a of this.animals) this.updateAnimal(a, dt, ctx);
    this.writeInstances();
  }

  /* --------------------------- spawning --------------------------- */

  private trySpawn(ctx: WildlifeContext) {
    if (this.alive.length >= MAX_ANIMALS) return;
    const { player, world } = ctx;
    for (let tries = 0; tries < 8; tries++) {
      const a = this.rng() * Math.PI * 2;
      const r = SPAWN_MIN + this.rng() * (SPAWN_MAX - SPAWN_MIN);
      const x = player.pos.x + Math.cos(a) * r;
      const z = player.pos.z + Math.sin(a) * r;
      const extent = world.config.extent * 0.96;
      if (Math.abs(x) > extent || Math.abs(z) > extent) continue;
      if (world.isWater(x, z)) continue;
      if (world.slopeAt(x, z) > 0.6) continue;
      const biome = world.biomeAt(x, z).id;
      const table = BIOME_SPECIES[biome] ?? BIOME_SPECIES.scrub;
      if (table.length === 0) continue;
      let roll = this.rng();
      let species: SpeciesId = table[table.length - 1][0];
      for (const [id, w] of table) {
        roll -= w;
        if (roll <= 0) { species = id; break; }
      }
      const def = SPECIES[species];
      this.animals.push({
        key: this.nextKey++,
        species,
        def,
        pos: new THREE.Vector3(x, world.heightAt(x, z), z),
        dir: new THREE.Vector2(0, 1),
        yaw: this.rng() * Math.PI * 2,
        hp: def.hp,
        maxHp: def.hp,
        state: 'wander',
        stateT: this.rng() * 4,
        attackT: 0,
        hitT: 0,
        dead: false,
        deathT: 0,
        active: true,
        bob: this.rng() * 10,
      });
      return;
    }
  }

  /* ----------------------------- AI ------------------------------- */

  private updateAnimal(a: Animal, dt: number, ctx: WildlifeContext) {
    if (!a.active) return;
    const { player, world, hud } = ctx;
    if (a.dead) {
      a.deathT -= dt;
      a.pos.y -= dt * 0.25;
      if (a.deathT <= 0) a.active = false;
      return;
    }
    const dx = player.pos.x - a.pos.x;
    const dz = player.pos.z - a.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > DESPAWN) {
      a.active = false;
      return;
    }
    a.attackT = Math.max(0, a.attackT - dt);
    a.hitT = Math.max(0, a.hitT - dt);
    a.stateT -= dt;

    const behavior = a.def.behavior;
    let state: AnimalBehavior = 'wander';
    if (behavior === 'skittish') {
      if (dist < a.def.aggro) state = 'flee';
    } else if (behavior === 'defensive') {
      if (dist < a.def.aggro || (a.hitT > 0 && dist < 30)) state = 'charge';
    } else if (behavior === 'predator') {
      if (dist < a.def.aggro) state = 'hunt';
    } else {
      if (dist < a.def.aggro || (a.hitT > 0 && dist < 40)) state = 'charge';
    }
    if (state === 'wander' && a.state !== 'wander' && a.stateT > 0) state = a.state;
    if (state !== a.state) {
      a.state = state;
      a.stateT = state === 'wander' ? 2 + this.rng() * 4 : 4 + this.rng() * 3;
    }

    // Pick a heading for the current state.
    let speed = a.def.walk;
    if (a.state === 'wander') {
      if (a.stateT <= 0) {
        a.stateT = 2 + this.rng() * 5;
        a.dir.set(this.rng() * 2 - 1, this.rng() * 2 - 1);
        if (a.dir.lengthSq() < 1e-4) a.dir.set(0, 1);
        a.dir.normalize();
      }
    } else {
      speed = a.def.run;
      const toward = a.state !== 'flee';
      const len = Math.max(0.001, dist);
      a.dir.set((dx / len) * (toward ? 1 : -1), (dz / len) * (toward ? 1 : -1));
    }

    // Move, but never into water or up a cliff.
    const nx = a.pos.x + a.dir.x * speed * dt;
    const nz = a.pos.z + a.dir.y * speed * dt;
    if (!world.isWater(nx, nz) && world.slopeAt(nx, nz) < 0.75) {
      a.pos.x = nx;
      a.pos.z = nz;
      a.yaw = Math.atan2(a.dir.x, a.dir.y);
      a.bob += dt * speed * 2.4;
    } else {
      a.dir.negate();
      a.stateT = 0;
    }
    a.pos.y = world.heightAt(a.pos.x, a.pos.z);

    // Bite / gore the player when close enough.
    if (a.def.attack > 0 && dist < 1.9 + a.def.scale * 0.6 && a.attackT <= 0 && !player.dead) {
      a.attackT = 1.5;
      player.damage(a.def.attack);
      hud.toast(`${a.def.name.toUpperCase()} ${a.def.behavior === 'predator' || a.def.behavior === 'apex' ? 'MAULED' : 'GORED'} YOU`, 'bad');
    }
  }

  /* --------------------------- combat ----------------------------- */

  /** Ray from the camera against every animal; nearest hit takes damage. */
  private tryHit(ctx: WildlifeContext) {
    const { camera, player, effects } = ctx;
    const origin = camera.position;
    const dir = camera.getWorldDirection(_v);
    let best: Animal | null = null;
    let bestT = 140;
    for (const a of this.animals) {
      if (!a.active || a.dead) continue;
      const cy = a.pos.y + 0.7 * a.def.scale;
      const ox = a.pos.x - origin.x, oy = cy - origin.y, oz = a.pos.z - origin.z;
      const t = ox * dir.x + oy * dir.y + oz * dir.z;
      if (t <= 0 || t >= bestT) continue;
      const d2 = ox * ox + oy * oy + oz * oz - t * t;
      const r = a.def.radius * a.def.scale + 0.35;
      if (d2 > r * r) continue;
      best = a;
      bestT = t;
    }
    if (!best) return;
    const melee = bestT < 3.2;
    const dmg = melee ? 42 : 55;
    best.hp -= dmg;
    best.hitT = 1.2;
    best.state = best.def.behavior === 'skittish' ? 'flee' : 'charge';
    best.stateT = 5;
    const point = new THREE.Vector3(best.pos.x, best.pos.y + 0.8, best.pos.z);
    effects.bloodBurst(point, dir);
    this.rng(); // keep the stream moving with the fight
    if (best.hp <= 0) this.kill(best, ctx);
    void player;
  }

  private kill(a: Animal, ctx: WildlifeContext) {
    a.dead = true;
    a.deathT = 3.5;
    a.state = 'wander';
    for (const d of a.def.drops) {
      const n = d.min + Math.floor(this.rng() * (d.max - d.min + 1));
      if (n <= 0) continue;
      const left = ctx.inventory.add(d.id, n);
      const got = n - left;
      if (got > 0) ctx.hud.pickup(`+${got} ${d.id === 'jerky' ? 'JERKY' : 'CLOTH'}`);
    }
  }

  /* -------------------------- rendering --------------------------- */

  private writeInstances() {
    const per: Partial<Record<SpeciesId, number>> = {};
    for (const a of this.animals) {
      if (!a.active) continue;
      const inst = this.inst[a.species];
      if (!inst) continue;
      const i = per[a.species] ?? 0;
      if (i >= inst.instanceMatrix.count) continue;
      per[a.species] = i + 1;
      const moving = a.state !== 'wander' || a.stateT > 0;
      const bob = a.dead ? -0.25 * (3.5 - a.deathT) : moving ? Math.sin(a.bob) * 0.035 : 0;
      _e.set(a.dead ? Math.PI / 2.2 : 0, a.yaw, a.dead ? 0.4 : Math.sin(a.bob * 0.5) * 0.03);
      _q.setFromEuler(_e);
      const s = a.def.scale * (a.hitT > 0 ? 1 + a.hitT * 0.04 : 1);
      _s.set(s, s, s);
      _m.compose(_v.set(a.pos.x, a.pos.y + bob, a.pos.z), _q, _s);
      inst.setMatrixAt(i, _m);
    }
    for (const id of Object.keys(this.inst) as SpeciesId[]) {
      const inst = this.inst[id]!;
      inst.count = per[id] ?? 0;
      inst.instanceMatrix.needsUpdate = true;
    }
    // Drop long-gone animals so the list cannot grow without bound.
    if (this.animals.length > MAX_ANIMALS * 3) this.animals = this.animals.filter((a) => a.active);
  }

  /** Test/debug: remove every animal. */
  clear() {
    for (const a of this.animals) a.active = false;
    this.animals = [];
    this.writeInstances();
  }
}

void UP;
