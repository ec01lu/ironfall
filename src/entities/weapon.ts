import { clamp, clamp01, damp, lerp } from '../core/utils';
import { Input } from '../core/input';
import { Player } from './player';

export type WeaponId = 'sniper' | 'rifle' | 'smg' | 'shotgun' | 'dmr' | 'pistol' | 'revolver';
export type WeaponKind = 'bolt' | 'pump' | 'auto' | 'semi';
export type WeaponSlot = 'primary' | 'secondary';
export type WeaponSight = 'scope' | 'acog' | 'reddot' | 'bead' | 'iron';

export interface WeaponDef {
  id: WeaponId;
  name: string;
  caliber: string;
  role: string;
  slot: WeaponSlot;
  kind: WeaponKind;
  damage: number;
  pellets: number;
  falloffStart: number;
  falloffEnd: number;
  falloffMin: number;
  headMult: number;
  limbMult: number;
  rpm: number;
  magSize: number;
  reserveMax: number;
  reloadTime: number;
  boltTime: number;
  adsTime: number;
  hipSpread: number;
  adsSpread: number;
  moveSpread: number;
  recoilPitch: number;
  recoilYaw: number;
  recoilKick: number;
  /** Camera kick multiplier at full ADS (1 = no damping). */
  adsRecoil: number;
  /** Viewmodel recoil spring multiplier: heavier guns settle slower. */
  recoilRecovery: number;
  adsFov: number;
  sight: WeaponSight;
  scoped: boolean;
  zoom: number;
  projectile: boolean;
  bulletSpeed: number;
  tracerEvery: number;
  autoReload: boolean;
  switchTime: number;
  sway: number;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  sniper: {
    id: 'sniper',
    name: 'M40A5',
    caliber: '.308 WIN',
    role: 'BOLT-ACTION',
    slot: 'primary',
    kind: 'bolt',
    damage: 118,
    pellets: 1,
    falloffStart: 400,
    falloffEnd: 900,
    falloffMin: 0.85,
    headMult: 2.6,
    limbMult: 0.78,
    rpm: 42,
    magSize: 5,
    reserveMax: 30,
    reloadTime: 2.75,
    boltTime: 0.92,
    adsTime: 0.34,
    hipSpread: 0.05,
    adsSpread: 0.00022,
    moveSpread: 0.012,
    recoilPitch: 0.20,
    recoilYaw: 0.03,
    recoilKick: 1.1,
    adsRecoil: 0.45,
    recoilRecovery: 1.15,
    adsFov: 1,
    sight: 'scope',
    scoped: true,
    zoom: 8,
    projectile: true,
    bulletSpeed: 790,
    tracerEvery: 1,
    autoReload: false,
    switchTime: 0.55,
    sway: 1,
  },
  rifle: {
    id: 'rifle',
    name: 'M4A1',
    caliber: '5.56 NATO',
    role: 'ASSAULT RIFLE',
    slot: 'primary',
    kind: 'auto',
    damage: 33,
    pellets: 1,
    falloffStart: 90,
    falloffEnd: 280,
    falloffMin: 0.62,
    headMult: 2.1,
    limbMult: 0.8,
    rpm: 760,
    magSize: 30,
    reserveMax: 180,
    reloadTime: 2.15,
    boltTime: 0,
    adsTime: 0.19,
    hipSpread: 0.014,
    adsSpread: 0.0011,
    moveSpread: 0.007,
    recoilPitch: 0.12,
    recoilYaw: 0.022,
    recoilKick: 0.5,
    adsRecoil: 0.5,
    recoilRecovery: 1.0,
    adsFov: 66,
    sight: 'reddot',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 900,
    tracerEvery: 1,
    autoReload: true,
    switchTime: 0.45,
    sway: 0.5,
  },
  pistol: {
    id: 'pistol',
    name: 'M9',
    caliber: '9×19',
    role: 'SIDEARM',
    slot: 'secondary',
    kind: 'semi',
    damage: 27,
    pellets: 1,
    falloffStart: 35,
    falloffEnd: 110,
    falloffMin: 0.55,
    headMult: 2.2,
    limbMult: 0.82,
    rpm: 420,
    magSize: 15,
    reserveMax: 90,
    reloadTime: 1.85,
    boltTime: 0,
    adsTime: 0.16,
    hipSpread: 0.022,
    adsSpread: 0.004,
    moveSpread: 0.01,
    recoilPitch: 0.12,
    recoilYaw: 0.03,
    recoilKick: 0.7,
    adsRecoil: 0.55,
    recoilRecovery: 1.0,
    adsFov: 70,
    sight: 'iron',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 380,
    tracerEvery: 1,
    autoReload: true,
    switchTime: 0.35,
    sway: 0.4,
  },
  smg: {
    id: 'smg',
    name: 'MP5SD',
    caliber: '9×19',
    role: 'SUBMACHINE GUN',
    slot: 'primary',
    kind: 'auto',
    damage: 23,
    pellets: 1,
    falloffStart: 45,
    falloffEnd: 150,
    falloffMin: 0.5,
    headMult: 1.9,
    limbMult: 0.84,
    rpm: 860,
    magSize: 30,
    reserveMax: 240,
    reloadTime: 1.75,
    boltTime: 0,
    adsTime: 0.14,
    hipSpread: 0.021,
    adsSpread: 0.0024,
    moveSpread: 0.005,
    recoilPitch: 0.08,
    recoilYaw: 0.018,
    recoilKick: 0.4,
    adsRecoil: 0.5,
    recoilRecovery: 0.9,
    adsFov: 69,
    sight: 'reddot',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 430,
    tracerEvery: 2,
    autoReload: true,
    switchTime: 0.3,
    sway: 0.35,
  },
  shotgun: {
    id: 'shotgun',
    name: 'M870',
    caliber: '12 GAUGE',
    role: 'PUMP SHOTGUN',
    slot: 'primary',
    kind: 'pump',
    damage: 15,
    pellets: 9,
    falloffStart: 9,
    falloffEnd: 34,
    falloffMin: 0.18,
    headMult: 1.35,
    limbMult: 0.9,
    rpm: 75,
    magSize: 6,
    reserveMax: 60,
    reloadTime: 3.0,
    boltTime: 0.62,
    adsTime: 0.24,
    hipSpread: 0.072,
    adsSpread: 0.034,
    moveSpread: 0.012,
    recoilPitch: 0.30,
    recoilYaw: 0.05,
    recoilKick: 1.3,
    adsRecoil: 0.6,
    recoilRecovery: 1.3,
    adsFov: 72,
    sight: 'bead',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 320,
    tracerEvery: 3,
    autoReload: false,
    switchTime: 0.55,
    sway: 0.7,
  },
  dmr: {
    id: 'dmr',
    name: 'SCAR-H',
    caliber: '7.62 NATO',
    role: 'BATTLE RIFLE',
    slot: 'primary',
    kind: 'semi',
    damage: 57,
    pellets: 1,
    falloffStart: 130,
    falloffEnd: 420,
    falloffMin: 0.72,
    headMult: 2.3,
    limbMult: 0.8,
    rpm: 280,
    magSize: 20,
    reserveMax: 120,
    reloadTime: 2.25,
    boltTime: 0,
    adsTime: 0.22,
    hipSpread: 0.021,
    adsSpread: 0.0009,
    moveSpread: 0.009,
    recoilPitch: 0.18,
    recoilYaw: 0.03,
    recoilKick: 0.85,
    adsRecoil: 0.5,
    recoilRecovery: 1.1,
    adsFov: 54,
    sight: 'acog',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 800,
    tracerEvery: 1,
    autoReload: true,
    switchTime: 0.45,
    sway: 0.55,
  },
  revolver: {
    id: 'revolver',
    name: '.44 MAGNUM',
    caliber: '.44 MAG',
    role: 'HEAVY REVOLVER',
    slot: 'secondary',
    kind: 'semi',
    damage: 64,
    pellets: 1,
    falloffStart: 40,
    falloffEnd: 120,
    falloffMin: 0.6,
    headMult: 2.1,
    limbMult: 0.85,
    rpm: 170,
    magSize: 6,
    reserveMax: 48,
    reloadTime: 2.5,
    boltTime: 0,
    adsTime: 0.19,
    hipSpread: 0.03,
    adsSpread: 0.0045,
    moveSpread: 0.011,
    recoilPitch: 0.24,
    recoilYaw: 0.04,
    recoilKick: 1.1,
    adsRecoil: 0.55,
    recoilRecovery: 1.2,
    adsFov: 68,
    sight: 'iron',
    scoped: false,
    zoom: 1,
    projectile: false,
    bulletSpeed: 420,
    tracerEvery: 1,
    autoReload: true,
    switchTime: 0.42,
    sway: 0.5,
  },
};

export const PRIMARY_WEAPONS: WeaponId[] = ['rifle', 'sniper', 'smg', 'shotgun', 'dmr'];
export const SECONDARY_WEAPONS: WeaponId[] = ['pistol', 'revolver'];

export interface FireEvent {
  weapon: Weapon;
  /** True when the shot must be simulated as a projectile. */
  projectile: boolean;
  spread: number;
}

export class Weapon {
  def: WeaponDef;
  mag: number;
  reserve: number;
  ammoInMag: number = 0;
  adsT = 0;
  scoped = false;
  zoom = 8;
  zero = 200;
  reloading = false;
  reloadT = 0;
  cycling = false;
  cycleT = 0;
  nextFire = 0;
  bloom = 0;
  raised = 1;
  switching = 0;
  dryT = 0;
  shotsFired = 0;
  shotsHit = 0;
  altSight = false;

  onFire: ((e: FireEvent) => void) | null = null;
  onAmmoChange: (() => void) | null = null;
  onReloadStep: ((step: number) => void) | null = null;
  onBoltCycle: (() => void) | null = null;
  onScopedChange: ((scoped: boolean) => void) | null = null;
  onDryFire: (() => void) | null = null;
  onCycle: (() => void) | null = null;
  onZoomChange: (() => void) | null = null;
  /** Pulls rounds from the inventory; returns how many were available. */
  onTakeAmmo: ((n: number) => number) | null = null;

  constructor(def: WeaponDef) {
    this.def = def;
    this.mag = 0;
    this.reserve = 0;
    this.zoom = def.zoom;
  }

  get isScoped() {
    return this.scoped;
  }

  get spread() {
    const move = clamp01(Math.hypot(this.velX, this.velZ) / 8.4) * this.def.moveSpread;
    const ads = lerp(1, 0.12, this.adsT);
    const base = lerp(this.def.hipSpread, this.def.adsSpread, this.adsT) * ads;
    return base + move * (1 - this.adsT * 0.8) + this.bloom;
  }

  /** Set by the game each frame for spread calculations. */
  velX = 0;
  velZ = 0;
  crouchFactor = 0;

  update(dt: number, input: Input, player: Player, canAct: boolean) {
    const d = this.def;
    this.velX = player.vel.x;
    this.velZ = player.vel.z;
    this.crouchFactor = player.crouching ? 1 : 0;
    this.bloom = Math.max(0, this.bloom - dt * 0.08);
    this.raised = clamp01(this.raised);
    this.switching = Math.max(0, this.switching - dt);

    // Zoom while scoped.
    if (this.scoped) {
      if (input.wheel !== 0) {
        this.zoom = clamp(this.zoom + input.wheel * 2, 3, 12);
        this.onZoomChange?.();
      }
    }

    const wantAds = canAct && input.mouse[2] && this.raised > 0.9 && !player.sprinting && !this.reloading && this.switching <= 0;
    const adsRate = 1 / d.adsTime;
    this.adsT = clamp01(this.adsT + (wantAds ? adsRate : -adsRate * 1.35) * dt);

    const wasScoped = this.scoped;
    this.scoped = d.scoped && this.adsT > 0.82 && wantAds;
    if (wasScoped !== this.scoped) this.onScopedChange?.(this.scoped);

    if (this.dryT > 0) this.dryT -= dt;

    // Reload.
    if (this.reloading) {
      const prev = this.reloadT;
      this.reloadT += dt;
      if (prev < d.reloadTime * 0.18 && this.reloadT >= d.reloadTime * 0.18) this.onReloadStep?.(0);
      if (prev < d.reloadTime * 0.62 && this.reloadT >= d.reloadTime * 0.62) this.onReloadStep?.(1);
      if (prev < d.reloadTime * 0.82 && this.reloadT >= d.reloadTime * 0.82) this.onReloadStep?.(2);
      if (this.reloadT >= d.reloadTime) {
        this.reloading = false;
        const need = d.magSize - this.mag;
        const take = this.onTakeAmmo ? this.onTakeAmmo(need) : 0;
        this.mag += Math.min(need, take);
        this.onReloadStep?.(3);
        this.onAmmoChange?.();
      }
    }

    // Bolt cycle.
    if (this.cycling) {
      this.cycleT += dt;
      if (this.cycleT >= d.boltTime) {
        this.cycling = false;
      }
    }

    const trigger = d.kind === 'auto' ? input.mouse[0] : input.mousePressed[0];
    if (canAct && trigger && this.raised > 0.92 && !this.reloading && !this.cycling && this.switching <= 0) {
      if (this.mag <= 0) {
        if (this.dryT <= 0) {
          this.dryT = 0.25;
          this.onDryFire?.();
          if (d.autoReload) this.reload();
        }
      } else if (player.time >= this.nextFire) {
        this.fire(player);
      }
    }

    // Auto reload when empty and the trigger is held.
    if (d.autoReload && this.mag <= 0 && !this.reloading && input.mouse[0] && this.dryT <= 0) {
      this.dryT = 0.3;
      this.reload();
    }
  }

  fire(player: Player) {
    const d = this.def;
    this.mag--;
    this.shotsFired++;
    // Bloom is a hip-fire penalty: bracing the weapon on the sights keeps
    // sustained fire far tighter, and it bleeds off quickly.
    this.bloom = Math.min(0.02, this.bloom + d.hipSpread * 0.25 * (1 - this.adsT * 0.6));
    this.nextFire = player.time + 60 / d.rpm;
    // Aiming soaks up part of the kick, more so for the heavier optics.
    const adsRecoil = lerp(1, d.adsRecoil, this.adsT);
    player.addRecoil(d.recoilPitch * adsRecoil, (Math.random() - 0.5) * 2 * d.recoilYaw * adsRecoil);
    this.onFire?.({
      weapon: this,
      projectile: d.projectile,
      spread: this.spread * (player.crouching ? 0.82 : 1),
    });
    if (d.kind === 'bolt' || d.kind === 'pump') {
      this.cycling = true;
      this.cycleT = 0;
      this.onBoltCycle?.();
    }
    this.onAmmoChange?.();
  }

  reload() {
    if (this.reloading || this.mag >= this.def.magSize || this.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    this.scoped = false;
    this.onCycle?.();
  }

  refill() {
    this.mag = this.def.magSize;
    this.onAmmoChange?.();
  }

  get isLow() {
    return this.mag <= Math.max(1, Math.floor(this.def.magSize * 0.25));
  }
}

export class Arsenal {
  weapons: Record<WeaponId, Weapon>;
  /** Every weapon once, so per-frame loops never allocate an array. */
  readonly all: Weapon[] = [];
  current: Weapon;
  currentIndex = 0;
  primary: WeaponId = 'rifle';
  secondary: WeaponId = 'pistol';
  /** When set, only these weapons can be equipped (survival starts with the M9). */
  allowed: Set<WeaponId> | null = null;
  private order: WeaponId[] = ['rifle', 'pistol'];
  onChange: ((w: Weapon) => void) | null = null;

  constructor(primary: WeaponId = 'rifle', secondary: WeaponId = 'pistol') {
    this.weapons = {} as Record<WeaponId, Weapon>;
    for (const def of Object.values(WEAPONS)) {
      this.weapons[def.id] = new Weapon(def);
      this.all.push(this.weapons[def.id]);
    }
    this.primary = WEAPONS[primary] ? primary : 'rifle';
    this.secondary = WEAPONS[secondary] ? secondary : 'pistol';
    this.order = [this.primary, this.secondary];
    this.current = this.weapons[this.primary];
    this.wire();
  }

  private wire() {
    for (const w of Object.values(this.weapons)) {
      w.onAmmoChange = () => this.onChange?.(this.current);
    }
  }

  canSelect(id: WeaponId) {
    return !!this.weapons[id] && (!this.allowed || this.allowed.has(id));
  }

  /** Change the primary and/or secondary without rebuilding the run. */
  setLoadout(primary: WeaponId, secondary: WeaponId) {
    if (!WEAPONS[primary] || !WEAPONS[secondary]) return;
    if (WEAPONS[primary].slot !== 'primary' || WEAPONS[secondary].slot !== 'secondary') return;
    if (!this.canSelect(primary) || !this.canSelect(secondary)) return;
    const changed = primary !== this.primary || secondary !== this.secondary;
    this.primary = primary;
    this.secondary = secondary;
    this.order = [primary, secondary];
    if (!changed) return;
    this.select(primary);
    this.onChange?.(this.current);
  }

  select(id: WeaponId) {
    if (this.current.def.id === id) return;
    const w = this.weapons[id];
    if (!w || !this.canSelect(id)) return;
    const old = this.current;
    w.raised = 0;
    w.switching = 0.25;
    w.scoped = false;
    w.adsT = 0;
    this.current = w;
    this.currentIndex = this.order.indexOf(id);
    old.scoped = false;
    old.adsT = 0;
    old.reloading = false;
    this.onChange?.(w);
  }

  /** 2 = secondary, 3 = primary. */
  selectSlot(slot: number) {
    const id = slot === 3 ? this.primary : this.secondary;
    if (id) this.select(id);
  }

  selectIndex(i: number) {
    const id = this.order[(i + this.order.length) % this.order.length];
    if (id) this.select(id);
  }

  cycle(dir: number) {
    this.selectIndex(this.currentIndex + (dir > 0 ? 1 : -1));
  }

  update(dt: number, input: Input, player: Player, canAct: boolean) {
    // Raise the active weapon smoothly.
    const w = this.current;
    if (w.raised < 1) {
      w.raised = clamp01(w.raised + dt / w.def.switchTime);
    }
    w.update(dt, input, player, canAct);
    // Keep the defs' sway fields live.
    for (const other of this.all) {
      if (other !== w) {
        other.adsT = damp(other.adsT, 0, 20, dt);
        other.raised = 0;
      }
    }
    player.adsT = w.adsT;
  }

  refillAll() {
    for (const w of Object.values(this.weapons)) w.refill();
  }
}
