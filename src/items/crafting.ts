import { ItemId } from './items';
import { Inventory } from './inventory';

export type CraftCategory = 'tools' | 'ammo' | 'survival' | 'medical';

export interface Recipe {
  id: string;
  name: string;
  desc: string;
  out: { id: ItemId; count: number };
  cost: { id: ItemId; count: number }[];
  category: CraftCategory;
  bench?: boolean;
}

export const RECIPES: Recipe[] = [
  { id: 'hatchet', name: 'Stone Hatchet', desc: 'Fast wood harvesting. Also a weapon.', out: { id: 'hatchet', count: 1 }, cost: [{ id: 'wood', count: 30 }, { id: 'stone', count: 20 }], category: 'tools' },
  { id: 'pickaxe', name: 'Stone Pickaxe', desc: 'Breaks boulders and ore veins.', out: { id: 'pickaxe', count: 1 }, cost: [{ id: 'wood', count: 35 }, { id: 'stone', count: 30 }], category: 'tools' },
  { id: 'bandage', name: 'Bandage', desc: 'Restores 30 health.', out: { id: 'bandage', count: 1 }, cost: [{ id: 'cloth', count: 10 }], category: 'medical' },
  { id: 'medkit', name: 'Field Medkit', desc: 'Restores 80 health.', out: { id: 'medkit', count: 1 }, cost: [{ id: 'cloth', count: 20 }, { id: 'scrap', count: 5 }], category: 'medical', bench: true },
  { id: 'ammo308', name: '.308 WIN ×4', desc: 'Precision rifle rounds.', out: { id: 'ammo308', count: 4 }, cost: [{ id: 'metal', count: 18 }, { id: 'sulfur', count: 12 }, { id: 'scrap', count: 4 }], category: 'ammo', bench: true },
  { id: 'ammo556', name: '5.56 NATO ×20', desc: 'Service-rifle ammunition.', out: { id: 'ammo556', count: 20 }, cost: [{ id: 'metal', count: 24 }, { id: 'sulfur', count: 15 }], category: 'ammo', bench: true },
  { id: 'ammo9', name: '9×19 MM ×24', desc: 'Sidearm and SMG ammunition.', out: { id: 'ammo9', count: 24 }, cost: [{ id: 'metal', count: 16 }, { id: 'sulfur', count: 10 }], category: 'ammo', bench: true },
  { id: 'ammo12g', name: '12 Gauge ×8', desc: 'Buckshot shells.', out: { id: 'ammo12g', count: 8 }, cost: [{ id: 'metal', count: 20 }, { id: 'sulfur', count: 8 }], category: 'ammo', bench: true },
  { id: 'ammo44', name: '.44 Magnum ×12', desc: 'Heavy revolver rounds.', out: { id: 'ammo44', count: 12 }, cost: [{ id: 'metal', count: 20 }, { id: 'sulfur', count: 10 }], category: 'ammo', bench: true },
];

// The campfire/sleeping bag/workbench recipes are build pieces, not items.

export function canCraft(r: Recipe, inv: Inventory, benchNear: boolean) {
  if (r.bench && !benchNear) return false;
  return r.cost.every((c) => inv.count(c.id) >= c.count);
}

export function payCost(r: Recipe, inv: Inventory) {
  for (const c of r.cost) inv.remove(c.id, c.count);
}
