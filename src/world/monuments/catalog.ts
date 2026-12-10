/**
 * The monument catalogue.
 *
 * Five entries are the old missions (Foothold, Conquest, Outpost raid, Relay
 * defense and the village depot that flags C lived at). The rest are
 * Rust-style points of interest that fill the open world: lighthouse, gas
 * station, supermarket, junkyard, mining outpost, satellite dish, warehouse,
 * harbour, airfield, power plant, water treatment and a military tunnel.
 *
 * Every entry is low-poly by construction: the builder only uses boxes,
 * cylinders, cones and the shared level materials.
 */
import type { MonumentDef, MonumentKind } from './types';
import { LANDMARK_DEFS, LANDMARK_ORDER } from './landmarks';

export const MONUMENT_CATALOG: Record<MonumentKind, MonumentDef> = {
  /* ---------------- the old missions, now places ---------------- */
  fob: {
    kind: 'fob',
    name: 'FORWARD OPERATING BASE',
    short: 'FOB',
    desc: 'Home ground. Build a camp here and survive the siege.',
    tier: 'home',
    radius: 26,
    activity: 'foothold',
    garrison: [],
    loot: [{ kind: 'crate', count: 1 }],
  },
  checkpoint: {
    kind: 'checkpoint',
    name: 'CHECKPOINT',
    short: 'CHK',
    desc: 'Flag A. The road in, sandbags and a guard shack.',
    tier: 'small',
    radius: 20,
    activity: 'conquest',
    flags: 1,
    garrison: [{ type: 'grunt', count: 2 }],
    loot: [{ kind: 'crate', count: 1 }],
  },
  'outpost-kilo': {
    kind: 'outpost-kilo',
    name: 'OUTPOST KILO',
    short: 'KILO',
    desc: 'Flag B. The garrison command post and the fuel cell.',
    tier: 'large',
    radius: 30,
    // The raid starts here; the flag is still part of the Conquest.
    activity: 'raid',
    flags: 1,
    garrison: [
      { type: 'grunt', count: 4 },
      { type: 'marksman', count: 1 },
      { type: 'heavy', count: 1 },
    ],
    loot: [
      { kind: 'military', count: 1 },
      { kind: 'medical', count: 1 },
      { kind: 'toolbox', count: 1 },
    ],
  },
  'village-depot': {
    kind: 'village-depot',
    name: 'VILLAGE DEPOT',
    short: 'VIL',
    desc: 'Flag C. A quiet depot with a stash worth finding.',
    tier: 'medium',
    radius: 22,
    // Flags C of the Conquest: the activity itself is started at the
    // checkpoint, so the depot is a place, not a second mission entry.
    flags: 1,
    garrison: [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
    ],
    loot: [
      { kind: 'crate', count: 2 },
      { kind: 'food', count: 1 },
    ],
  },
  'ridge-relay': {
    kind: 'ridge-relay',
    name: 'RIDGE RELAY',
    short: 'RLY',
    desc: 'The uplink mast. Install the fuel cell or hold the ridge.',
    tier: 'medium',
    radius: 24,
    activity: 'defense',
    hold: 90,
    garrison: [{ type: 'grunt', count: 2 }],
    loot: [{ kind: 'military', count: 1 }],
  },

  /* ---------------- extra open-world monuments ---------------- */
  lighthouse: {
    kind: 'lighthouse',
    name: 'LIGHTHOUSE',
    short: 'LTH',
    desc: 'A coastal tower. Worth climbing for the view and the cache.',
    tier: 'small',
    radius: 18,
    garrison: [{ type: 'marksman', count: 1 }],
    loot: [{ kind: 'crate', count: 1 }],
  },
  'gas-station': {
    kind: 'gas-station',
    name: 'GAS STATION',
    short: 'GAS',
    desc: 'Pumps, a canopy and a till that still has something in it.',
    tier: 'small',
    radius: 18,
    garrison: [{ type: 'grunt', count: 2 }],
    loot: [
      { kind: 'food', count: 1 },
      { kind: 'toolbox', count: 1 },
    ],
  },
  supermarket: {
    kind: 'supermarket',
    name: 'SUPERMARKET',
    short: 'MKT',
    desc: 'Aisle after aisle of shelves. Good food, bad cover.',
    tier: 'medium',
    radius: 22,
    garrison: [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
    ],
    loot: [
      { kind: 'food', count: 2 },
      { kind: 'medical', count: 1 },
      { kind: 'crate', count: 1 },
    ],
  },
  junkyard: {
    kind: 'junkyard',
    name: 'JUNKYARD',
    short: 'JNK',
    desc: 'Stacked wrecks and scrap. Tools, barrels and hiding spots.',
    tier: 'medium',
    radius: 20,
    garrison: [
      { type: 'grunt', count: 2 },
      { type: 'heavy', count: 1 },
    ],
    loot: [
      { kind: 'toolbox', count: 2 },
      { kind: 'fuel', count: 1 },
    ],
  },
  'mining-outpost': {
    kind: 'mining-outpost',
    name: 'MINING OUTPOST',
    short: 'MIN',
    desc: 'A cut in the rock, conveyors and a locked ore store.',
    tier: 'large',
    radius: 26,
    garrison: [
      { type: 'grunt', count: 4 },
      { type: 'heavy', count: 1 },
    ],
    loot: [
      { kind: 'military', count: 1 },
      { kind: 'toolbox', count: 2 },
    ],
  },
  'satellite-dish': {
    kind: 'satellite-dish',
    name: 'SATELLITE DISH',
    short: 'SAT',
    desc: 'A dish pointed at nothing. Electronics and a small garrison.',
    tier: 'medium',
    radius: 20,
    garrison: [
      { type: 'marksman', count: 2 },
      { type: 'grunt', count: 2 },
    ],
    loot: [
      { kind: 'military', count: 1 },
      { kind: 'toolbox', count: 1 },
    ],
  },
  warehouse: {
    kind: 'warehouse',
    name: 'WAREHOUSE',
    short: 'WHS',
    desc: 'Long racks, a loading bay and a lot of crate cover.',
    tier: 'large',
    radius: 24,
    garrison: [
      { type: 'grunt', count: 4 },
      { type: 'marksman', count: 1 },
    ],
    loot: [
      { kind: 'crate', count: 3 },
      { kind: 'toolbox', count: 1 },
    ],
  },
  harbor: {
    kind: 'harbor',
    name: 'HARBOR',
    short: 'HRB',
    desc: 'A pier, containers and the smell of the water.',
    tier: 'medium',
    radius: 22,
    garrison: [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
    ],
    loot: [
      { kind: 'crate', count: 2 },
      { kind: 'fuel', count: 1 },
    ],
  },
  airfield: {
    kind: 'airfield',
    name: 'AIRFIELD',
    short: 'AIR',
    desc: 'A hangar, a strip and a tower. The big one.',
    tier: 'large',
    radius: 30,
    garrison: [
      { type: 'grunt', count: 5 },
      { type: 'marksman', count: 1 },
      { type: 'heavy', count: 1 },
    ],
    loot: [
      { kind: 'military', count: 2 },
      { kind: 'medical', count: 1 },
      { kind: 'fuel', count: 1 },
    ],
  },
  'power-plant': {
    kind: 'power-plant',
    name: 'POWER PLANT',
    short: 'PWR',
    desc: 'Cooling stacks and a humming switchyard.',
    tier: 'large',
    radius: 28,
    garrison: [
      { type: 'grunt', count: 4 },
      { type: 'heavy', count: 1 },
    ],
    loot: [
      { kind: 'toolbox', count: 2 },
      { kind: 'military', count: 1 },
    ],
  },
  'water-treatment': {
    kind: 'water-treatment',
    name: 'WATER TREATMENT',
    short: 'WTR',
    desc: 'Settling tanks and catwalks. Clean water for the canteen.',
    tier: 'medium',
    radius: 22,
    garrison: [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
    ],
    loot: [
      { kind: 'medical', count: 1 },
      { kind: 'crate', count: 1 },
    ],
  },
  'military-tunnel': {
    kind: 'military-tunnel',
    name: 'MILITARY TUNNEL',
    short: 'TUN',
    desc: 'A bunker mouth in the rock. The best loot, the worst company.',
    tier: 'large',
    radius: 24,
    garrison: [
      { type: 'grunt', count: 4 },
      { type: 'heavy', count: 2 },
    ],
    loot: [
      { kind: 'military', count: 2 },
      { kind: 'medical', count: 1 },
    ],
  },

  /* ---------------- landmarks (original cross-game monuments) ---------------- */
  ...LANDMARK_DEFS,
};

/** Extra monuments the planner places once the five mission ones exist. */
export const EXTRA_MONUMENTS: MonumentKind[] = [
  'lighthouse',
  'gas-station',
  'supermarket',
  'junkyard',
  'mining-outpost',
  'satellite-dish',
  'warehouse',
  'harbor',
  'airfield',
  'power-plant',
  'water-treatment',
  'military-tunnel',
  ...LANDMARK_ORDER,
];

/**
 * The five mission monuments, in the order they claim sites. The order also
 * keeps the legacy valley's landmarks where they were (the world offers its
 * sites in a fixed order and claimSite takes the first free one): FOB at
 * spawn, checkpoint next, Outpost Kilo at the compound, the relay on the
 * ridge, the village depot last.
 */
export const MISSION_MONUMENTS: MonumentKind[] = [
  'fob',
  'checkpoint',
  'outpost-kilo',
  'ridge-relay',
  'village-depot',
];

export function monumentDef(kind: MonumentKind): MonumentDef {
  return MONUMENT_CATALOG[kind];
}

export function garrisonSize(def: MonumentDef): number {
  return def.garrison.reduce((n, g) => n + g.count, 0);
}

export function lootCount(def: MonumentDef): number {
  return def.loot.reduce((n, l) => n + l.count, 0);
}
