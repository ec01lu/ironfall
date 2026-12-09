import * as THREE from 'three';
import { WorldApi } from '../world/api';
import { Player } from '../entities/player';
import { Input } from '../core/input';
import { Inventory } from '../items/inventory';
import { HUD } from '../ui/hud';
import { Effects } from '../fx/effects';
import { BuildingSystem } from '../building/building';
import { WildlifeContext, WildlifeSystem } from './wildlife/wildlife';
import { DropContext, SupplyDropSystem } from './supplydrop';

/**
 * Survival systems that need the live game: wildlife, supply drops and the
 * campfire comfort trickle. One update hook drives all of them.
 */

export interface SurvivalContext {
  player: Player;
  camera: THREE.PerspectiveCamera;
  input: Input;
  inventory: Inventory;
  hud: HUD;
  effects: Effects;
  building: BuildingSystem;
  world: WorldApi;
  buildMode: boolean;
}

export class SurvivalSystem {
  readonly wildlife: WildlifeSystem;
  readonly drops: SupplyDropSystem;

  constructor(scene: THREE.Scene) {
    this.wildlife = new WildlifeSystem(scene);
    this.drops = new SupplyDropSystem(scene);
  }

  update(dt: number, ctx: SurvivalContext) {
    this.wildlife.update(dt, ctx as WildlifeContext);
    this.drops.update(dt, ctx as DropContext);
    this.comfort(dt, ctx);
  }

  /** A lit campfire in reach slowly mends you. No UI, no cooking menu. */
  private comfort(dt: number, ctx: SurvivalContext) {
    const p = ctx.player;
    if (p.dead || p.health >= 100) return;
    if (!ctx.building.nearCampfire(p.pos, 5)) return;
    p.health = Math.min(100, p.health + 2.5 * dt);
  }
}
