export * from './types';
export { MONUMENT_CATALOG, EXTRA_MONUMENTS, MISSION_MONUMENTS, monumentDef, garrisonSize, lootCount } from './catalog';
export { planMonuments, restorePlan, monumentOwner } from './planner';
export type { PlannedMonument, PlanOptions } from './planner';
export { buildMonument } from './builder';
export {
  MonumentManager,
  ACTIVATE_RADIUS,
  activationRadius,
  SLEEP_RADIUS,
  VIEW_RADIUS,
  MAX_ACTIVE_GARRISON,
  garrisonTypes,
} from './manager';
export type { MonumentHooks } from './manager';
