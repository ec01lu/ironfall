/**
 * Monument manager.
 *
 * Places the monuments, builds their low-poly footprints, streams their
 * garrisons by distance and owns the loot and capture flags they contain.
 *
 * Performance rules:
 *   - props are merged per monument (one mesh per material) and hidden past
 *     `viewRadius`, so off-screen monuments cost nothing to draw;
 *   - enemies only exist within `activateRadius` and are despawned past
 *     `sleepRadius`;
 *   - every garrison member is capped by the catalogue, not by the number of
 *     monuments in the world.
 */
import * as THREE from 'three';
import type { WorldApi } from '../api';
import type { CollisionWorld } from '../../core/collision';
import { LevelBuilder } from '../outpost';
import { monumentOwner, planMonuments, restorePlan } from './planner';
import { garrisonSize, lootCount, monumentDef } from './catalog';
import { buildMonument } from './builder';
import type {
  ActivityId,
  LootKind,
  MonumentDef,
  MonumentEvent,
  MonumentFlag,
  MonumentInstance,
  MonumentLoot,
  MonumentMarker,
  MonumentSave,
} from './types';
import type { EnemyType } from '../../entities/enemy';

/** Enemies wake inside this radius (metres); big monuments wake from further. */
export const ACTIVATE_RADIUS = 130;
export function activationRadius(m: MonumentInstance): number {
  return m.def.tier === 'large' ? ACTIVATE_RADIUS + 60 : m.def.tier === 'medium' ? ACTIVATE_RADIUS + 30 : ACTIVATE_RADIUS;
}
/** Enemies sleep outside this radius. Hysteresis keeps them from flickering. */
export const SLEEP_RADIUS = 230;
/** Props are hidden past this radius. */
export const VIEW_RADIUS = 360;
/** Hard cap on living monument soldiers, so a big world stays fast. */
export const MAX_ACTIVE_GARRISON = 24;

export interface MonumentHooks<E> {
  /** Spawn one hostile at a world position. */
  spawnEnemy: (x: number, z: number, type: EnemyType) => E;
  /** Remove a hostile the manager owns. */
  despawnEnemy: (e: E) => void;
  /** Has this hostile died? Polled each update, so no death hook is needed. */
  isEnemyDead?: (e: E) => boolean;
  /** The player entered or left a monument ring. */
  onEvent?: (ev: MonumentEvent) => void;
  /** The player opened a monument's loot container. */
  onLoot?: (m: MonumentInstance, loot: MonumentLoot) => void;
  /** Ground sampler for props (the WorldApi implements it). */
  ground: { height: (x: number, z: number) => number };
  /** Where the player starts; the FOB claims the nearest site. */
  spawn?: { x: number; z: number };
  /** Extra non-mission monuments. */
  maxExtra?: number;
  /** Saved layout/progress to restore. */
  save?: MonumentSave | null;
  /** Keep this monument's garrison awake (e.g. its activity is running). */
  shouldHold?: (m: MonumentInstance) => boolean;
  /**
   * The host still owns the five mission monuments' static props (the legacy
   * valley level). The manager then only places the extra monuments' meshes
   * and loot, while keeping the mission data, flags and garrisons.
   */
  skipMissionProps?: boolean;
}

interface MonumentVisual {
  group: THREE.Group;
  builder: LevelBuilder;
  lootMeshes: Map<string, THREE.Group>;
  colliders: { enabled: boolean }[];
}

const LOOT_LABEL: Record<LootKind, string> = {
  crate: 'SUPPLY CRATE',
  toolbox: 'TOOLBOX',
  military: 'MILITARY CRATE',
  medical: 'MEDICAL CACHE',
  food: 'FOOD CACHE',
  fuel: 'FUEL BARRELS',
};

const LOOT_COLOR: Record<LootKind, number> = {
  crate: 0x4d5a43,
  toolbox: 0x8a5a2a,
  military: 0x3d4438,
  medical: 0xb8c4bc,
  food: 0x6b7d4a,
  fuel: 0x9a4a2a,
};

export class MonumentManager<E = unknown> {
  readonly world: WorldApi;
  readonly monuments: MonumentInstance[] = [];
  private hooks: MonumentHooks<E>;
  private scene: THREE.Scene;
  private collision: CollisionWorld;
  private visuals = new Map<string, MonumentVisual>();
  private inside = new Set<string>();
  private lootMats = new Map<LootKind, THREE.Material>();
  private lootGlowMat: THREE.MeshBasicMaterial;

  constructor(world: WorldApi, scene: THREE.Scene, collision: CollisionWorld, hooks: MonumentHooks<E>) {
    this.world = world;
    this.scene = scene;
    this.collision = collision;
    this.hooks = hooks;
    const plan = restorePlan(
      world,
      planMonuments(world, { spawn: hooks.spawn, maxExtra: hooks.maxExtra }),
      hooks.save
    );
    this.createInstances(plan);
    this.lootGlowMat = new THREE.MeshBasicMaterial({ color: 0xffc063, toneMapped: false });
    this.build();
    if (hooks.save) this.restoreState(hooks.save);
  }

  /* ---------------- construction ---------------- */

  private createInstances(plan: ReturnType<typeof planMonuments>) {
    let flagIndex = 0;
    for (const p of plan) {
      const def = p.def;
      const site = p.site;
      const id = `${def.kind}@${site.id}`;
      const loot: MonumentLoot[] = [];
      let li = 0;
      const legacyProps = this.hooks.skipMissionProps && !!def.activity;
      for (const spawn of legacyProps ? [] : def.loot) {
        for (let i = 0; i < spawn.count; i++) {
          const a = hashAngle(id, li++);
          const d = p.site.radius * (0.25 + (li % 3) * 0.12);
          loot.push({
            id: `${id}#loot${li}`,
            kind: spawn.kind,
            x: site.x + Math.cos(a) * d,
            z: site.z + Math.sin(a) * d,
            label: LOOT_LABEL[spawn.kind],
            looted: false,
          });
        }
      }
      const flags: MonumentFlag[] = [];
      for (let i = 0; i < (def.flags ?? 0); i++) {
        const letter = String.fromCharCode(65 + flagIndex++);
        flags.push({
          id: letter,
          label: def.name,
          x: site.x,
          z: site.z,
          radius: Math.max(14, def.radius * 0.7),
        });
      }
      this.monuments.push({
        id,
        def,
        site,
        x: site.x,
        z: site.z,
        h: site.h,
        radius: def.radius,
        active: false,
        cleared: false,
        garrisonRemaining: garrisonSize(def),
        spawned: [],
        loot,
        flags,
        discovered: false,
      });
    }
  }

  private build() {
    const spawn = this.hooks.spawn;
    for (const m of this.monuments) {
      // Mission monuments keep their props resident everywhere: the raid
      // looks up the fuel cell in the scene by name. Everything else is built
      // lazily when it first comes inside the view radius (see update), which
      // keeps a 30-monument world's heap close to the five-mission baseline.
      if (m.def.activity || !spawn || Math.hypot(spawn.x - m.x, spawn.z - m.z) <= VIEW_RADIUS) {
        this.buildOne(m);
      }
    }
  }

  /** Build one monument's merged meshes, colliders and loot containers. */
  private buildOne(m: MonumentInstance) {
    if (this.visuals.has(m.id)) return;
    const group = new THREE.Group();
    group.name = `monument:${m.def.kind}`;
    group.position.set(0, 0, 0);
    this.scene.add(group);
    const colliderStart = this.collision.colliders.length;
    const builder = new LevelBuilder(this.hooks.ground, this.collision, group);
    if (!(this.hooks.skipMissionProps && m.def.activity)) buildMonument(builder, m);
    builder.finalize();
    const lootMeshes = new Map<string, THREE.Group>();
    for (const loot of m.loot) lootMeshes.set(loot.id, this.buildLootMesh(group, loot));
    this.visuals.set(m.id, {
      group,
      builder,
      lootMeshes,
      colliders: this.collision.colliders.slice(colliderStart),
    });
  }

  private buildLootMesh(parent: THREE.Group, loot: MonumentLoot): THREE.Group {
    const g = new THREE.Group();
    const y = this.hooks.ground.height(loot.x, loot.z);
    g.position.set(loot.x, y, loot.z);
    let bodyMat = this.lootMats.get(loot.kind);
    if (!bodyMat) {
      bodyMat = new THREE.MeshStandardMaterial({ color: LOOT_COLOR[loot.kind], roughness: 0.6, metalness: 0.3 });
      this.lootMats.set(loot.kind, bodyMat);
    }
    // One mesh per container: a closed crate reads fine at this poly count.
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.7, 0.78), bodyMat);
    body.position.y = 0.38;
    body.castShadow = true;
    body.receiveShadow = true;
    g.add(body);
    const glow = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.05), this.lootGlowMat);
    glow.position.set(0.4, 0.4, 0.4);
    glow.name = 'loot-glow';
    // A monument built after a save load must not re-light an emptied box.
    glow.visible = !loot.looted;
    g.add(glow);
    parent.add(g);
    return g;
  }

  /* ---------------- per-frame streaming ---------------- */

  update(_dt: number, playerPos: { x: number; y?: number; z: number }) {
    // Reap dead garrison members first so a cleared monument frees its slot.
    for (const m of this.monuments) {
      if (!m.spawned.length) continue;
      const keep: unknown[] = [];
      for (const e of m.spawned as E[]) {
        if (this.hooks.isEnemyDead?.(e)) m.garrisonRemaining = Math.max(0, m.garrisonRemaining - 1);
        else keep.push(e);
      }
      m.spawned = keep;
      if (m.garrisonRemaining <= 0 && !m.cleared) {
        m.cleared = true;
        this.hooks.onEvent?.({ type: 'cleared', monument: m });
      }
    }
    for (const m of this.monuments) {
      const d = Math.hypot(playerPos.x - m.x, playerPos.z - m.z);
      // Lazy build: the first frame a monument is inside the view radius.
      if (d <= VIEW_RADIUS && !this.visuals.has(m.id)) this.buildOne(m);
      const vis = this.visuals.get(m.id);
      if (vis) vis.group.visible = d <= VIEW_RADIUS;
      // A running activity keeps its monument manned even from far away;
      // everything else streams purely on distance.
      const hold = this.hooks.shouldHold?.(m) ?? false;
      if ((d <= activationRadius(m) || hold) && !m.active) this.activate(m);
      else if (d > SLEEP_RADIUS && m.active && !hold) this.sleep(m);
      if (d <= m.radius && !this.inside.has(m.id)) {
        this.inside.add(m.id);
        m.discovered = true;
        this.hooks.onEvent?.({ type: 'enter', monument: m });
      } else if (d > m.radius + 6 && this.inside.has(m.id)) {
        this.inside.delete(m.id);
        this.hooks.onEvent?.({ type: 'leave', monument: m });
      }
    }
  }

  /** Wake one monument's garrison. */
  activate(m: MonumentInstance) {
    if (m.active || m.cleared || m.garrisonRemaining <= 0) return;
    m.active = true;
    const living = m.spawned.length;
    const budget = Math.min(m.garrisonRemaining - living, MAX_ACTIVE_GARRISON - this.livingGarrison());
    if (budget <= 0) return;
    const types: EnemyType[] = [];
    for (const g of m.def.garrison) for (let i = 0; i < g.count; i++) types.push(g.type);
    for (let i = 0; i < budget; i++) {
      const a = (i / Math.max(1, budget)) * Math.PI * 2 + hashAngle(m.id, i) * 0.4;
      // Two thirds guard the ring from inside the capture flags; every third
      // soldier stands just outside as a reaction force that marches back in
      // when a flag is lost.
      const d = i % 3 === 0
        ? m.radius * (1.02 + (i % 2) * 0.08)
        : m.radius * (0.18 + ((i * 0.37) % 0.24));
      const x = m.x + Math.cos(a) * d;
      const z = m.z + Math.sin(a) * d;
      m.spawned.push(this.hooks.spawnEnemy(x, z, types[i % Math.max(1, types.length)] ?? 'grunt'));
    }
  }

  /** Send a monument's living garrison back to the pool. */
  sleep(m: MonumentInstance) {
    if (!m.active) return;
    m.active = false;
    for (const e of m.spawned as E[]) this.hooks.despawnEnemy(e);
    m.spawned = [];
  }

  private livingGarrison() {
    let n = 0;
    for (const m of this.monuments) n += m.spawned.length;
    return n;
  }

  /** A kill reported by the host's damage code. */
  notifyKilled(e: E) {
    for (const m of this.monuments) {
      const i = (m.spawned as E[]).indexOf(e);
      if (i < 0) continue;
      m.spawned.splice(i, 1);
      m.garrisonRemaining = Math.max(0, m.garrisonRemaining - 1);
      if (m.garrisonRemaining <= 0 && !m.cleared) {
        m.cleared = true;
        this.hooks.onEvent?.({ type: 'cleared', monument: m });
      }
      return;
    }
  }

  /* ---------------- queries ---------------- */

  /** The monument nearest a point, or null. */
  nearest(x: number, z: number, max = Infinity): MonumentInstance | null {
    let best: MonumentInstance | null = null;
    let bd = max;
    for (const m of this.monuments) {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    return best;
  }

  /**
   * HUD/map intel: the nearest monument, how much of the world is discovered
   * and how many garrisons are awake right now.
   */
  intel(pos: { x: number; z: number }) {
    const nearest = this.nearest(pos.x, pos.z);
    const bearing = nearest
      ? ((Math.atan2(nearest.x - pos.x, -(nearest.z - pos.z)) * 180) / Math.PI + 360) % 360
      : null;
    return {
      nearest: nearest
        ? {
            kind: nearest.def.kind,
            name: nearest.def.name,
            short: nearest.def.short,
            x: nearest.x,
            z: nearest.z,
            distance: Math.round(Math.hypot(nearest.x - pos.x, nearest.z - pos.z)),
            bearing: bearing === null ? null : Math.round(bearing),
            active: nearest.active,
            cleared: nearest.cleared,
            discovered: nearest.discovered,
          }
        : null,
      discovered: this.monuments.filter((m) => m.discovered).length,
      total: this.monuments.length,
      active: this.monuments.filter((m) => m.active).length,
      cleared: this.monuments.filter((m) => m.cleared).length,
    };
  }

  byKind(kind: string): MonumentInstance | undefined {
    return this.monuments.find((m) => m.def.kind === kind);
  }

  byActivity(activity: ActivityId): MonumentInstance | undefined {
    return this.monuments.find((m) => m.def.activity === activity);
  }

  /** All capture flags, in monument order (Conquest uses three). */
  flags(): MonumentFlag[] {
    return this.monuments.flatMap((m) => m.flags);
  }

  /** A stable world position for an objective, e.g. the relay mast. */
  anchor(kind: string): { x: number; z: number; h: number; radius: number } | null {
    const m = this.byKind(kind);
    return m ? { x: m.x, z: m.z, h: m.h, radius: m.radius } : null;
  }

  /** The nearest unopened loot container within reach. */
  nearestLoot(pos: { x: number; z: number }, max = 2.8): { monument: MonumentInstance; loot: MonumentLoot } | null {
    let best: { monument: MonumentInstance; loot: MonumentLoot } | null = null;
    let bd = max;
    for (const m of this.monuments) {
      for (const loot of m.loot) {
        if (loot.looted) continue;
        const d = Math.hypot(pos.x - loot.x, pos.z - loot.z);
        if (d < bd) {
          bd = d;
          best = { monument: m, loot };
        }
      }
    }
    return best;
  }

  /** Open one container: hides its glow and reports the contents to the host. */
  openLoot(m: MonumentInstance, loot: MonumentLoot) {
    if (loot.looted) return;
    loot.looted = true;
    const mesh = this.visuals.get(m.id)?.lootMeshes.get(loot.id);
    const glow = mesh?.getObjectByName('loot-glow');
    if (glow) glow.visible = false;
    this.hooks.onLoot?.(m, loot);
  }

  /** The UI-facing list: one entry per monument, with its world position. */
  layout(): MonumentMarker[] {
    return this.monuments.map((m) => ({
      id: m.def.kind,
      kind: m.def.kind,
      name: m.def.name,
      short: m.def.short,
      desc: m.def.desc,
      x: m.x,
      z: m.z,
      radius: m.radius,
      activity: m.def.activity,
      flags: m.flags,
      cleared: m.cleared,
    }));
  }

  /* ---------------- save / load ---------------- */

  serialize(): MonumentSave {
    return {
      v: 2,
      layout: this.monuments.map((m) => ({
        kind: m.def.kind,
        siteId: m.site.id,
        x: +m.x.toFixed(2),
        z: +m.z.toFixed(2),
        h: +m.h.toFixed(2),
        radius: m.radius,
      })),
      cleared: this.monuments.filter((m) => m.cleared).map((m) => m.id),
      looted: this.monuments.flatMap((m) => m.loot.filter((l) => l.looted).map((l) => l.id)),
      discovered: this.monuments.filter((m) => m.discovered).map((m) => m.id),
    };
  }

  restoreState(save: MonumentSave | null | undefined) {
    if (!save) return;
    const cleared = new Set(save.cleared ?? []);
    const looted = new Set(save.looted ?? []);
    const discovered = new Set(save.discovered ?? []);
    for (const m of this.monuments) {
      if (discovered.has(m.id)) m.discovered = true;
      if (cleared.has(m.id)) {
        m.cleared = true;
        m.garrisonRemaining = 0;
      }
      for (const loot of m.loot) {
        if (!looted.has(loot.id)) continue;
        loot.looted = true;
        const glow = this.visuals.get(m.id)?.lootMeshes.get(loot.id)?.getObjectByName('loot-glow');
        if (glow) glow.visible = false;
      }
    }
  }

  /* ---------------- teardown / stats ---------------- */

  /** Remove every monument mesh from the scene and disable its colliders. */
  dispose() {
    for (const m of this.monuments) {
      for (const e of m.spawned as E[]) this.hooks.despawnEnemy(e);
      m.spawned = [];
      const vis = this.visuals.get(m.id);
      if (!vis) continue;
      vis.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry?.dispose();
      });
      vis.group.removeFromParent();
    }
    for (const vis of this.visuals.values()) for (const c of vis.colliders) c.enabled = false;
    this.visuals.clear();
  }

  /** Render cost of the monument layer, for the perf table. */
  stats() {
    let meshes = 0;
    let triangles = 0;
    for (const m of this.monuments) {
      const vis = this.visuals.get(m.id);
      if (!vis?.group.visible) continue;
      vis.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        meshes++;
        const geo = mesh.geometry;
        const index = geo.getIndex();
        triangles += (index ? index.count : geo.attributes.position?.count ?? 0) / 3;
      });
    }
    return { monuments: this.monuments.length, visibleMonuments: this.monuments.filter((m) => this.visuals.get(m.id)?.group.visible).length, meshes, triangles: Math.round(triangles), activeGarrison: this.livingGarrison() };
  }
}

/** Deterministic angle from a string id and an index. */
function hashAngle(id: string, i: number): number {
  let h = 2166136261;
  const s = id + ':' + i;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

/** Convenience: a monument's garrison entries, flattened. */
export function garrisonTypes(def: MonumentDef): EnemyType[] {
  const out: EnemyType[] = [];
  for (const g of def.garrison) for (let i = 0; i < g.count; i++) out.push(g.type);
  return out;
}

export { monumentDef, garrisonSize, lootCount, monumentOwner };
