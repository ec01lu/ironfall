export type ItemId =
  | 'wood' | 'stone' | 'metal' | 'sulfur' | 'cloth' | 'scrap'
  | 'berry' | 'ration' | 'jerky' | 'canteen'
  | 'bandage' | 'medkit'
  | 'ammo308' | 'ammo556' | 'ammo9' | 'ammo12g' | 'ammo44'
  | 'fuelcell'
  | 'hatchet' | 'pickaxe';

export type ItemKind = 'resource' | 'consumable' | 'ammo' | 'tool' | 'quest';

export interface ItemDef {
  id: ItemId;
  name: string;
  short: string;
  desc: string;
  kind: ItemKind;
  stack: number;
  color: string;
  /** Consumable effects. */
  heal?: number;
  food?: number;
  water?: number;
  /** Canteen sips remaining (canteen only). */
  sips?: number;
}

export const ITEMS: Record<ItemId, ItemDef> = {
  wood: { id: 'wood', name: 'Wood', short: 'Wood', desc: 'Cut from dead trees and scrub. The backbone of shelter.', kind: 'resource', stack: 500, color: '#a5794a' },
  stone: { id: 'stone', name: 'Stone', short: 'Stone', desc: 'Broken from boulders. Sharp, heavy, dependable.', kind: 'resource', stack: 500, color: '#94908a' },
  metal: { id: 'metal', name: 'Metal Fragments', short: 'Metal', desc: 'Salvaged steel. Needed for tools, rounds and reinforcements.', kind: 'resource', stack: 400, color: '#a9b1b6' },
  sulfur: { id: 'sulfur', name: 'Sulfur', short: 'Sulfur', desc: 'Yellow ore. The powder in every cartridge.', kind: 'resource', stack: 400, color: '#cbb85a' },
  cloth: { id: 'cloth', name: 'Cloth', short: 'Cloth', desc: 'Hemp fibre and torn uniform. Bandages and padding.', kind: 'resource', stack: 300, color: '#c0b49c' },
  scrap: { id: 'scrap', name: 'Scrap', short: 'Scrap', desc: 'Gears, wire, circuit boards. Precision junk.', kind: 'resource', stack: 200, color: '#8f9aa2' },
  berry: { id: 'berry', name: 'Desert Berries', short: 'Berries', desc: 'Tart and watery. Better than an empty stomach.', kind: 'consumable', stack: 40, color: '#a4455a', food: 14, water: 7 },
  ration: { id: 'ration', name: 'Field Ration', short: 'Ration', desc: 'Vacuum-sealed military food. Tastes like a decision.', kind: 'consumable', stack: 20, color: '#8b8a58', food: 48, water: 6 },
  jerky: { id: 'jerky', name: 'Dried Meat', short: 'Jerky', desc: 'Salted protein. Keeps for weeks.', kind: 'consumable', stack: 20, color: '#8b533a', food: 34 },
  canteen: { id: 'canteen', name: 'Canteen', short: 'Water', desc: 'Three sips of clean water. Refill at a well or water tank.', kind: 'consumable', stack: 1, color: '#5a6a72', water: 32 },
  bandage: { id: 'bandage', name: 'Bandage', short: 'Bandage', desc: 'Stops the bleeding. Restores 30 health.', kind: 'consumable', stack: 10, color: '#d6cdbc', heal: 30 },
  medkit: { id: 'medkit', name: 'Field Medkit', short: 'Medkit', desc: 'Needle, gauze, morphine. Restores 80 health.', kind: 'consumable', stack: 5, color: '#b4433d', heal: 80 },
  ammo308: { id: 'ammo308', name: '.308 WIN', short: '.308', desc: 'Precision rifle rounds. Scarce.', kind: 'ammo', stack: 120, color: '#c8a45c' },
  ammo556: { id: 'ammo556', name: '5.56 NATO', short: '5.56', desc: 'Standard service-rifle ammunition.', kind: 'ammo', stack: 300, color: '#b08a4a' },
  ammo9: { id: 'ammo9', name: '9×19 MM', short: '9mm', desc: 'Sidearm and submachine gun ammunition.', kind: 'ammo', stack: 200, color: '#b79a55' },
  ammo12g: { id: 'ammo12g', name: '12 Gauge', short: '12ga', desc: 'Buckshot. Nine pellets of close-range persuasion.', kind: 'ammo', stack: 80, color: '#b46a4a' },
  ammo44: { id: 'ammo44', name: '.44 Magnum', short: '.44', desc: 'Heavy revolver rounds. Slow, loud, final.', kind: 'ammo', stack: 80, color: '#c4a04a' },
  fuelcell: { id: 'fuelcell', name: 'Fuel Cell', short: 'Cell', desc: 'A sealed power unit from the outpost command post. Heavy.', kind: 'quest', stack: 1, color: '#7fb6a0' },
  hatchet: { id: 'hatchet', name: 'Stone Hatchet', short: 'Hatchet', desc: 'Fells trees, cracks skulls.', kind: 'tool', stack: 1, color: '#9a8560' },
  pickaxe: { id: 'pickaxe', name: 'Stone Pickaxe', short: 'Pickaxe', desc: 'Breaks boulders and ore veins.', kind: 'tool', stack: 1, color: '#8a8a84' },
};

export const START_INVENTORY: { id: ItemId; count: number }[] = [
  { id: 'wood', count: 12 },
  { id: 'stone', count: 8 },
  { id: 'cloth', count: 12 },
  { id: 'berry', count: 4 },
  { id: 'bandage', count: 3 },
  { id: 'canteen', count: 1 },
  { id: 'ammo308', count: 20 },
  { id: 'ammo556', count: 60 },
  { id: 'ammo9', count: 45 },
  { id: 'ammo12g', count: 24 },
  { id: 'ammo44', count: 18 },
  { id: 'hatchet', count: 1 },
  { id: 'pickaxe', count: 1 },
];

export const AMMO_FOR = {
  sniper: 'ammo308',
  rifle: 'ammo556',
  smg: 'ammo9',
  shotgun: 'ammo12g',
  dmr: 'ammo308',
  pistol: 'ammo9',
  revolver: 'ammo44',
} as const;

export type AmmoItem = 'ammo308' | 'ammo556' | 'ammo9' | 'ammo12g' | 'ammo44';
