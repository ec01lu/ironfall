import { LOCATIONS } from './heightfield';

/** The four things there are to do in the valley. */
export type ActivityId = 'foothold' | 'conquest' | 'raid' | 'defense';
export type ActivityState = 'idle' | 'active' | 'complete';
export type ActivityStates = Record<ActivityId, ActivityState>;

export type MonumentId = 'fob' | 'checkpoint' | 'outpost' | 'village' | 'relay';

export interface ActivityDef {
  id: ActivityId;
  /** Short name for the mission panel and the map list. */
  name: string;
  /** One-line order shown on the map legend. */
  order: string;
  /** Longer field brief, shown when the activity starts. */
  brief: string;
  monument: MonumentId;
}

export interface MonumentDef {
  id: MonumentId;
  name: string;
  /** Three-letter tag for the compass and the map. */
  short: string;
  x: number;
  z: number;
  /** Interaction ring, in metres. */
  radius: number;
  activity?: ActivityId;
  desc: string;
}

/**
 * Every named place in the one open world. The FOB is home; the other four
 * carry an activity or loot. Positions come from the heightfield's landmark
 * table so the map, the compass and the 3D world agree.
 */
export const MONUMENTS: MonumentDef[] = [
  {
    id: 'fob',
    name: 'FORWARD OPERATING BASE',
    short: 'FOB',
    x: LOCATIONS.spawn.x,
    z: LOCATIONS.spawn.z,
    radius: 26,
    activity: 'foothold',
    desc: 'Your insertion point. Build a camp here and survive the siege.',
  },
  {
    id: 'checkpoint',
    name: 'CHECKPOINT',
    short: 'CHK',
    x: LOCATIONS.checkpoint.x,
    z: LOCATIONS.checkpoint.z,
    radius: 20,
    activity: 'conquest',
    desc: 'Flag A. The southern road in, and the first point of the Conquest.',
  },
  {
    id: 'outpost',
    name: 'OUTPOST KILO',
    short: 'KILO',
    x: LOCATIONS.compound.x,
    z: LOCATIONS.compound.z,
    radius: 24,
    activity: 'raid',
    desc: 'Flag B. The garrison command post and the fuel cell.',
  },
  {
    id: 'village',
    name: 'VILLAGE DEPOT',
    short: 'VIL',
    x: LOCATIONS.village.x,
    z: LOCATIONS.village.z,
    radius: 20,
    desc: 'Flag C. Loot, a stash and a hard place to be seen.',
  },
  {
    id: 'relay',
    name: 'RIDGE RELAY',
    short: 'RLY',
    x: LOCATIONS.relay.x,
    z: LOCATIONS.relay.z,
    radius: 22,
    activity: 'defense',
    desc: 'The uplink mast. Install the fuel cell or hold the ridge.',
  },
];

export const ACTIVITIES: ActivityDef[] = [
  {
    id: 'foothold',
    name: 'FOOTHOLD',
    order: 'Build a camp at the FOB and survive the siege.',
    brief: 'Gather 30 wood and 20 stone, craft a sleeping bag and a campfire, then hold the foothold when the garrison hits it.',
    monument: 'fob',
  },
  {
    id: 'conquest',
    name: 'CONQUEST',
    order: 'Take A, B and C. Held flags bleed their reinforcements.',
    brief: 'The checkpoint, Outpost Kilo and the village depot are contested. Capture all three and hold them to break the reinforcement pool.',
    monument: 'checkpoint',
  },
  {
    id: 'raid',
    name: 'OUTPOST RAID',
    order: 'Recover the fuel cell and install it at the ridge relay.',
    brief: 'Outpost Kilo is dug in. Take the command post, recover the fuel cell and carry it to the relay. The garrison will counterattack.',
    monument: 'outpost',
  },
  {
    id: 'defense',
    name: 'RELAY DEFENSE',
    order: 'Hold the ridge relay for 90 seconds.',
    brief: 'The relay is live and every hostile in the valley knows it. Hold the mast through five escalating waves while the uplink completes.',
    monument: 'relay',
  },
];

export function activityById(id: ActivityId): ActivityDef {
  return ACTIVITIES.find((a) => a.id === id) ?? ACTIVITIES[0];
}

export function monumentById(id: MonumentId): MonumentDef {
  return MONUMENTS.find((m) => m.id === id) ?? MONUMENTS[0];
}

export function freshActivities(): ActivityStates {
  return { foothold: 'idle', conquest: 'idle', raid: 'idle', defense: 'idle' };
}

export function activitiesComplete(states: ActivityStates): boolean {
  return ACTIVITIES.every((a) => states[a.id] === 'complete');
}
