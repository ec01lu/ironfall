import type { WeaponId } from '../entities/weapon';
import type { ItemId } from './items';

/** Melee tools are carried, not consumed, so they are their own kind. */
export type MeleeId = 'bare' | 'rock' | 'hatchet' | 'pickaxe';

export type HotbarEntry =
  | { kind: 'weapon'; id: WeaponId }
  | { kind: 'melee'; id: MeleeId }
  | { kind: 'item'; id: ItemId };

export function sameEntry(a: HotbarEntry | null, b: HotbarEntry | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.id === b.id;
}

/**
 * Six quick-select slots, Rust style: a weapon, a melee tool or a usable item.
 * The game owns one of these; the inventory panel assigns entries to slots.
 */
export class Hotbar {
  static readonly SIZE = 6;
  slots: (HotbarEntry | null)[] = new Array(Hotbar.SIZE).fill(null);
  onChange: (() => void) | null = null;

  assign(index: number, entry: HotbarEntry | null) {
    if (index < 0 || index >= Hotbar.SIZE) return;
    // An entry lives in one slot only: assigning it elsewhere moves it.
    if (entry) {
      const at = this.indexOf(entry);
      if (at >= 0 && at !== index) this.slots[at] = null;
    }
    this.slots[index] = entry;
    this.onChange?.();
  }

  clear(index: number) {
    this.assign(index, null);
  }

  indexOf(entry: HotbarEntry): number {
    return this.slots.findIndex((s) => sameEntry(s, entry));
  }

  firstFree(): number {
    return this.slots.findIndex((s) => s === null);
  }

  firstOfKind(kind: HotbarEntry['kind']): number {
    return this.slots.findIndex((s) => s?.kind === kind);
  }

  get(index: number): HotbarEntry | null {
    return this.slots[index] ?? null;
  }

  serialize(): (HotbarEntry | null)[] {
    return this.slots.map((s) => (s ? { ...s } : null));
  }

  restore(data: (HotbarEntry | null)[] | undefined) {
    if (!Array.isArray(data)) return;
    this.slots = new Array(Hotbar.SIZE).fill(null);
    for (let i = 0; i < Math.min(Hotbar.SIZE, data.length); i++) {
      const e = data[i];
      if (e && (e.kind === 'weapon' || e.kind === 'melee' || e.kind === 'item') && typeof e.id === 'string') {
        this.slots[i] = { ...e } as HotbarEntry;
      }
    }
  }
}
