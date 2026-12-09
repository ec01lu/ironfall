/**
 * Monument data model.
 *
 * A monument is a named place in the open world: a low-poly footprint, a
 * garrison and loot. Every mission the game used to offer from a menu is now
 * one of these, and the rest are Rust-style points of interest.
 *
 * Nothing here reaches into heightfield/terrain directly - placement goes
 * through the shared `WorldApi` contract in `../api`.
 */
import type { MonumentSite } from '../api';
import type { EnemyType } from '../../entities/enemy';

/* ------------------------------------------------------------------ */
/* Activities (the old missions, now monument-driven)                  */
/* ------------------------------------------------------------------ */

export type ActivityId = 'foothold' | 'conquest' | 'raid' | 'defense';
export type ActivityState = 'idle' | 'active' | 'complete';
export type ActivityStates = Record<ActivityId, ActivityState>;

/* ------------------------------------------------------------------ */
/* Monument catalogue                                                  */
/* ------------------------------------------------------------------ */

export type MonumentKind =
  // The five places the old mission select used to list.
  | 'fob'
  | 'checkpoint'
  | 'outpost-kilo'
  | 'village-depot'
  | 'ridge-relay'
  // Extra open-world monuments.
  | 'lighthouse'
  | 'gas-station'
  | 'supermarket'
  | 'junkyard'
  | 'mining-outpost'
  | 'satellite-dish'
  | 'warehouse'
  | 'harbor'
  | 'airfield'
  | 'power-plant'
  | 'water-treatment'
  | 'military-tunnel'
  // Landmarks: original monuments mixing several games' ideas (landmarks.ts).
  | 'tide-rig'
  | 'crash-site'
  | 'salt-mine'
  | 'signal-garden'
  | 'quarry-fort'
  | 'grave-ferry'
  | 'firewatch'
  | 'sawmill'
  | 'sub-pen'
  | 'dead-eye'
  | 'amber-temple'
  | 'wind-orchard'
  | 'prison-block'
  | 'stilt-village'
  | 'ammo-dump';

export type MonumentTier = 'home' | 'small' | 'medium' | 'large';

/** What kind of loot container a monument carries. */
export type LootKind = 'crate' | 'toolbox' | 'military' | 'medical' | 'food' | 'fuel';

export interface LootSpawn {
  kind: LootKind;
  count: number;
}

export interface GarrisonEntry {
  type: EnemyType;
  count: number;
}

export interface MonumentDef {
  kind: MonumentKind;
  name: string;
  /** Three-letter tag for the compass and the map. */
  short: string;
  desc: string;
  tier: MonumentTier;
  /** Footprint and interaction radius in metres. */
  radius: number;
  /** The mission activity this monument hosts, if any. */
  activity?: ActivityId;
  garrison: GarrisonEntry[];
  loot: LootSpawn[];
  /** Capture flags inside this monument (Conquest). */
  flags?: number;
  /** Seconds to hold, for the relay defense. */
  hold?: number;
}

/* ------------------------------------------------------------------ */
/* Placed instances                                                    */
/* ------------------------------------------------------------------ */

/** A loot container placed inside a monument. */
export interface MonumentLoot {
  id: string;
  kind: LootKind;
  x: number;
  z: number;
  /** Player-facing name, e.g. "MILITARY CRATE". */
  label: string;
  looted: boolean;
}

/** A capture flag placed inside a monument (Conquest). */
export interface MonumentFlag {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
}

/**
 * One monument placed in the world. `site` is the patch of ground the world
 * offered; the position is fixed for the session and the save.
 */
export interface MonumentInstance {
  id: string;
  def: MonumentDef;
  site: MonumentSite;
  x: number;
  z: number;
  h: number;
  radius: number;
  /** Enemies are awake and streamed in. */
  active: boolean;
  /** The garrison has been wiped (or the activity is complete). */
  cleared: boolean;
  /** Living garrison members not yet spawned back in. */
  garrisonRemaining: number;
  /** Handles returned by the host's spawnEnemy callback. */
  spawned: unknown[];
  loot: MonumentLoot[];
  flags: MonumentFlag[];
  /** True once the player has been inside the ring. */
  discovered: boolean;
}

/** What the manager reports to the host when the player crosses a ring. */
export interface MonumentEvent {
  type: 'enter' | 'leave' | 'cleared';
  monument: MonumentInstance;
}

/** What the map and HUD need to draw a monument. */
export interface MonumentMarker {
  id: MonumentKind;
  kind: MonumentKind;
  name: string;
  short: string;
  desc: string;
  x: number;
  z: number;
  radius: number;
  activity?: ActivityId;
  flags: MonumentFlag[];
  cleared: boolean;
}

/** Serialised layout + progress, for the save file. */
export interface MonumentSave {
  /** Save shape version; absent means the first shape. */
  v?: number;
  layout: { kind: MonumentKind; siteId: string; x: number; z: number; h: number; radius: number }[];
  cleared: string[];
  looted: string[];
  /** Monuments the player has walked into (map reveal). */
  discovered?: string[];
}
