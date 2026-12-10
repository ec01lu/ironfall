/**
 * Monument placement.
 *
 * The world owns the ground: it offers candidate `MonumentSite`s. This module
 * claims them through `WorldApi.claimSite` - one owner per monument - and
 * assigns catalogue entries to them. When a world runs out of offered sites
 * (the current single valley only has five) the remaining monuments fall back
 * to deterministic flat ground around spawn, still sampled through the world
 * API, so the open world fills up as the terrain grows.
 */
import type { MonumentSite, WorldApi } from '../api';
import { EXTRA_MONUMENTS, MISSION_MONUMENTS, monumentDef } from './catalog';
import { LANDMARK_ORDER } from './landmarks';
import type { MonumentDef, MonumentSave } from './types';

export interface PlannedMonument {
  def: MonumentDef;
  site: MonumentSite;
}

export interface PlanOptions {
  /** Where the player starts. The FOB claims the nearest site to it. */
  spawn?: { x: number; z: number };
  /** How many extra (non-mission) monuments to place. */
  maxExtra?: number;
  /** Minimum metres between monument centres. */
  clearance?: number;
}

const OWNER = 'monument:';

/**
 * Owner keys for the five mission monuments. They keep the legacy names the
 * rest of the game still asks for (`world.siteFor('ridge')` is the relay)
 * while the sites themselves come from the open world.
 */
const MISSION_OWNER: Partial<Record<string, string>> = {
  fob: 'spawn',
  checkpoint: 'checkpoint',
  'outpost-kilo': 'compound',
  'ridge-relay': 'ridge',
  'village-depot': 'village',
};

function dist(ax: number, az: number, bx: number, bz: number) {
  return Math.hypot(ax - bx, az - bz);
}

/** Deterministic pseudo-random from an integer seed (avoids Math.random). */
function hash(n: number) {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/**
 * A flat, dry patch of invented ground for worlds that offer too few sites.
 * It still asks the world API for height, slope and water, so it lands on
 * real terrain rather than a hard-coded coordinate.
 */
function syntheticSite(world: WorldApi, id: string, x: number, z: number, radius: number): MonumentSite | null {
  if (world.isWater(x, z)) return null;
  const slope = world.slopeAt(x, z);
  if (slope > 0.45) return null;
  return {
    id,
    x,
    z,
    h: world.heightAt(x, z),
    radius,
    flatness: Math.max(0, 1 - slope),
    biome: world.biomeAt(x, z).id,
  };
}

/**
 * Plan the monument layout for a world. Stable for a given world + spawn:
 * sites are claimed in a fixed order and the fallback ring is seeded by the
 * world seed, so the same save reopens the same places.
 */
export function planMonuments(world: WorldApi, opts: PlanOptions = {}): PlannedMonument[] {
  const spawn = opts.spawn ?? { x: 0, z: 0 };
  // Density follows the world: a bigger map offers more monuments, up to the
  // catalogue's variety. A small valley stays around seven.
  const maxExtra = opts.maxExtra ?? Math.min(EXTRA_MONUMENTS.length, Math.max(6, Math.round(world.config.extent / 70)));
  const clearance = opts.clearance ?? 40;
  const planned: PlannedMonument[] = [];
  const taken = (x: number, z: number) => planned.some((p) => dist(x, z, p.site.x, p.site.z) < clearance);

  const claim = (def: MonumentDef): MonumentSite | null => {
    const site = world.claimSite(monumentOwner(def.kind), def.radius * 0.75);
    if (!site || taken(site.x, site.z)) return null;
    return site;
  };

  // Home comes first and is pinned to the player's spawn: the FOB is where a
  // fresh run starts, whatever site the world would have handed out.
  const fob = monumentDef('fob');
  planned.push({
    def: fob,
    site: {
      id: 'home',
      x: spawn.x,
      z: spawn.z,
      h: world.heightAt(spawn.x, spawn.z),
      radius: fob.radius,
      flatness: Math.max(0, 1 - world.slopeAt(spawn.x, spawn.z)),
      biome: world.biomeAt(spawn.x, spawn.z).id,
    },
  });

  // The other four mission monuments claim next: they are the old missions.
  for (const kind of MISSION_MONUMENTS) {
    if (kind === 'fob') continue;
    const def = monumentDef(kind);
    const site = claim(def);
    if (site) planned.push({ def, site });
  }

  // Then the open-world monuments. Every kind gets a turn before any repeats,
  // so a big world is varied rather than eight lighthouses.
  let fallbackRing = 0;
  const extras = EXTRA_MONUMENTS.slice(0, Math.max(0, maxExtra));
  for (let i = 0; i < extras.length; i++) {
    const def = monumentDef(extras[i]);
    const site = claim(def);
    if (site) {
      planned.push({ def, site });
      continue;
    }
    // No offered site left: invent one on flat, dry ground.
    const baseAngle = hash(world.config.seed + i * 131) * Math.PI * 2;
    let found: MonumentSite | null = null;
    for (let tries = 0; tries < 12 && !found; tries++) {
      const isLandmark = LANDMARK_ORDER.includes(def.kind);
      // Landmarks start outside the spawn view radius, so the home ring keeps
      // its original draw-call budget.
      const ring = (isLandmark ? 400 : 110) + fallbackRing * 46 + Math.floor(tries / 4) * 28;
      const a = baseAngle + tries * 0.7;
      const maxR = Math.max(80, world.config.extent * 0.82);
      const r = Math.min(ring, maxR);
      const x = spawn.x + Math.cos(a) * r;
      const z = spawn.z + Math.sin(a) * r;
      if (taken(x, z)) continue;
      // Keep the new landmarks out of the spawn view: the home monument and
      // the first extramural POI already fill the near ring.
      if (isLandmark && dist(x, z, spawn.x, spawn.z) < 320) continue;
      const s = syntheticSite(world, `fallback:${def.kind}`, x, z, Math.max(14, def.radius * 0.8));
      if (s) found = s;
    }
    fallbackRing++;
    if (found) planned.push({ def, site: found });
  }

  return planned;
}

/**
 * Apply a saved layout on top of a fresh plan. A monument whose saved site
 * still exists keeps its place; otherwise it stands exactly where the save
 * says, so an old save never teleports the player's landmarks.
 */
export function restorePlan(world: WorldApi, plan: PlannedMonument[], save: MonumentSave | null | undefined): PlannedMonument[] {
  if (!save?.layout?.length) return plan;
  const out = plan.map((p) => ({ ...p }));
  for (const rec of save.layout) {
    const hit = out.find((p) => p.def.kind === rec.kind);
    if (!hit) continue;
    const site = world.sites().find((s) => s.id === rec.siteId) ?? world.siteFor(monumentOwner(rec.kind));
    if (site && site.id === rec.siteId) continue;
    hit.site = {
      id: rec.siteId,
      x: rec.x,
      z: rec.z,
      h: rec.h,
      radius: rec.radius,
      flatness: 0.8,
      biome: world.biomeAt(rec.x, rec.z).id,
    };
  }
  return out;
}

/** The owner key a monument claims its site with. */
export function monumentOwner(kind: string) {
  return MISSION_OWNER[kind] ?? OWNER + kind;
}
