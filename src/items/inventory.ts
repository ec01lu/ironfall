import { ITEMS, ItemId } from '../items/items';

export interface Slot {
  id: ItemId;
  count: number;
  /** Canteen water level (sips). */
  meta?: number;
}

export const BAG_SIZE = 30;

export class Inventory {
  slots: (Slot | null)[];
  onChange: (() => void) | null = null;

  constructor(size = BAG_SIZE) {
    this.slots = new Array(size).fill(null);
  }

  private changed() {
    this.onChange?.();
  }

  count(id: ItemId): number {
    let n = 0;
    for (const s of this.slots) if (s && s.id === id) n += s.count;
    return n;
  }

  /** Canteen sips are stored in slot metadata; count() treats a canteen as 1. */
  canteenSips(): number {
    const s = this.slots.find((x) => x?.id === 'canteen');
    return s ? (s.meta ?? 3) : 0;
  }

  setCanteenSips(n: number) {
    const s = this.slots.find((x) => x?.id === 'canteen');
    if (s) {
      s.meta = Math.max(0, n);
      if (s.meta <= 0 && s.count <= 1) {
        // Keep an empty canteen so it can be refilled.
      }
      this.changed();
    }
  }

  has(id: ItemId, n = 1) {
    return this.count(id) >= n;
  }

  add(id: ItemId, count = 1, meta?: number): number {
    const def = ITEMS[id];
    let left = count;
    for (let i = 0; i < this.slots.length && left > 0; i++) {
      const s = this.slots[i];
      if (s && s.id === id && s.count < def.stack) {
        const take = Math.min(def.stack - s.count, left);
        s.count += take;
        left -= take;
      }
    }
    for (let i = 0; i < this.slots.length && left > 0; i++) {
      if (!this.slots[i]) {
        const take = Math.min(def.stack, left);
        this.slots[i] = { id, count: take, meta: id === 'canteen' ? (meta ?? 3) : undefined };
        left -= take;
      }
    }
    if (left !== count) this.changed();
    return left;
  }

  remove(id: ItemId, count = 1): boolean {
    if (this.count(id) < count) return false;
    let left = count;
    for (let i = this.slots.length - 1; i >= 0 && left > 0; i--) {
      const s = this.slots[i];
      if (s && s.id === id) {
        const take = Math.min(s.count, left);
        s.count -= take;
        left -= take;
        if (s.count <= 0) this.slots[i] = null;
      }
    }
    this.changed();
    return true;
  }

  consumeOne(id: ItemId): boolean {
    return this.remove(id, 1);
  }

  get free() {
    return this.slots.some((s) => !s);
  }

  serialize() {
    return this.slots.map((s) => (s ? { ...s } : null));
  }

  load(data: (Slot | null)[]) {
    this.slots = new Array(BAG_SIZE).fill(null);
    for (let i = 0; i < Math.min(data.length, BAG_SIZE); i++) {
      if (data[i]) this.slots[i] = { ...data[i]! };
    }
    this.changed();
  }

  /** First consumable of a kind, for quick-use keys. */
  bestFood(): ItemId | null {
    if (this.count('ration') > 0) return 'ration';
    if (this.count('jerky') > 0) return 'jerky';
    if (this.count('berry') > 0) return 'berry';
    return null;
  }

  bestHeal(): ItemId | null {
    if (this.count('medkit') > 0) return 'medkit';
    if (this.count('bandage') > 0) return 'bandage';
    return null;
  }
}
