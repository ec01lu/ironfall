import { AMMO_FOR, ITEMS, ItemId } from '../items/items';
import { Inventory, Slot } from '../items/inventory';
import { HotbarEntry, MeleeId } from '../items/hotbar';
import { iconSvg, WEAPON_ICON } from '../items/icons';
import { BUILD_DEFS, BuildType } from '../building/building';
import { RECIPES, Recipe, CraftCategory, canCraft } from '../items/crafting';
import { Weapon } from '../entities/weapon';
import { WEAPONS, WeaponId } from '../entities/weapon';
import { ACTIVITIES, MONUMENTS } from '../world/monuments';
import { clamp, clamp01, formatTime } from '../core/utils';

export interface GameSettings {
  sensitivity: number;
  fov: number;
  volume: number;
  quality: 'low' | 'medium' | 'high';
  invertY: boolean;
  cameraShake: boolean;
}

export interface MissionTask {
  label: string;
  done: boolean;
  progress?: string;
}

export interface MissionView {
  sector: string;
  name: string;
  desc: string;
  tasks: MissionTask[];
  progress: number;
  distance: number | null;
}

export interface HotSlot {
  key: string;
  kind: 'weapon' | 'melee' | 'item' | 'empty';
  icon: string;
  name: string;
  count?: string;
  selected: boolean;
  empty: boolean;
}

/** What the inventory panel needs to draw and edit the quick-select bar. */
export interface KitView {
  hotbar: (HotbarEntry | null)[];
  weapons: WeaponId[];
  melee: MeleeId[];
  mags: Partial<Record<WeaponId, number>>;
}

/** One hostile on the threat picture: bearing relative to the view (radians,
 *  0 ahead, positive to the left) and distance in metres. */
export interface ContactView {
  rel: number;
  dist: number;
  elite?: boolean;
}

/** Metres the compass notches and the radar show. Beyond it a hostile is
 *  simply not on the HUD; the M map still lists every one. */
export const CONTACT_RANGE = 60;

export interface HudCallbacks {
  onDeploy: () => void;
  onStart: () => void;
  onContinue: () => void;
  onResume: () => void;
  onAbort: () => void;
  onRedeploy: () => void;
  onMenu: () => void;
  onPanelClose: () => void;
  onUseItem: (id: ItemId) => void;
  onAssign: (slot: number, entry: HotbarEntry | null) => void;
  onCraft: (recipeId: string) => void;
  onBuildSelect: (type: BuildType) => void;
  onSettings: (s: GameSettings) => void;
}

const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1,
  fov: 80,
  volume: 0.8,
  quality: 'medium',
  invertY: false,
  cameraShake: true,
};

export class HUD {
  settings: GameSettings = { ...DEFAULT_SETTINGS };
  private cb: HudCallbacks;
  private toastTimer: { el: HTMLDivElement; t: number }[] = [];
  private feedEls: { el: HTMLDivElement; t: number }[] = [];
  private bannerT = 0;
  private flashT = 0;
  private hitT = 0;
  private dmgArrows: { el: HTMLDivElement; t: number }[] = [];
  private scopeAlpha = 0;
  private invOpen = false;
  private craftOpen = false;
  craftCat: CraftCategory = 'tools';
  buildDockTimer = 0;
  deployOpen = false;
  loadoutInfo: { primary: WeaponId; secondary: WeaponId; mags: Partial<Record<WeaponId, number>> } = { primary: 'rifle', secondary: 'pistol', mags: {} };
  private lastInventory: Inventory | null = null;
  private lastBenchNear = false;
  private kit: KitView | null = null;
  private assignSlot = 0;
  private pickups: { el: HTMLDivElement; t: number }[] = [];
  private scopeEl: HTMLElement;
  private compassTicks = false;
  private missionCache = '';
  private hotbarCache = '';
  private weaponCache = '';
  private operationCache = '';

  constructor() {
    this.cb = null as any;
    const saved = localStorage.getItem('ironfall.settings.v1');
    if (saved) {
      try { this.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(saved) }; } catch { /* ignore */ }
    }
    this.scopeEl = document.getElementById('scope')!;
    this.buildCompass();
    if (!document.getElementById('pickups')) {
      const p = document.createElement('div');
      p.id = 'pickups';
      document.getElementById('hud')!.appendChild(p);
    }
    this.bindSettings();
    this.bindMenu();
    this.bindDeploy();
    this.bindPanels();
  }

  init(cb: HudCallbacks) {
    this.cb = cb;
    this.applySettingsToUI();
    this.cb.onSettings(this.settings);
  }

  /* ------------------------------------------------------------------ */
  /* Compass                                                             */
  /* ------------------------------------------------------------------ */
  private buildCompass() {
    const strip = document.getElementById('compass-strip')!;
    const labels: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
    const frag = document.createDocumentFragment();
    for (let deg = -540; deg <= 900; deg += 5) {
      const tick = document.createElement('i');
      const norm = ((deg % 360) + 360) % 360;
      const major = norm % 30 === 0;
      tick.className = 'comp-tick' + (major ? ' major' : '');
      tick.style.left = `${deg * 4}px`;
      frag.appendChild(tick);
    }
    for (let deg = -540; deg <= 900; deg += 30) {
      const norm = ((deg % 360) + 360) % 360;
      if (norm % 30 !== 0) continue;
      const label = document.createElement('span');
      const cardinal = labels[norm];
      label.className = 'comp-label' + (cardinal ? ' cardinal' : '');
      label.textContent = cardinal ?? `${norm}`;
      label.style.left = `${deg * 4}px`;
      frag.appendChild(label);
    }
    strip.appendChild(frag);
    this.compassTicks = true;
  }

  setCompass(headingDeg: number, objBearing: number | null, objDist: number | null, label = 'KILO') {
    const strip = document.getElementById('compass-strip')!;
    strip.style.transform = `translateX(${-(headingDeg % 360) * 4}px)`;
    const mark = document.getElementById('compass-objective')!;
    if (objBearing === null || objDist === null) {
      mark.classList.add('hidden');
      return;
    }
    mark.classList.remove('hidden');
    let rel = ((objBearing - headingDeg + 540) % 360) - 180;
    // Keep the marker within the compass's visible arc by clamping.
    const clamped = clamp(rel, -55, 55);
    const x = (clamped / 57) * 210;
    mark.style.transform = `translateX(calc(-50% + ${x}px))`;
    (document.getElementById('obj-marker-label')!).textContent = label;
    (document.getElementById('obj-marker-dist')!).textContent = `${Math.round(objDist)}M`;
  }

  /* ------------------------------------------------------------------ */
  /* Threat picture: compass contacts + the round radar                  */
  /* ------------------------------------------------------------------ */
  private contactEls: HTMLDivElement[] = [];
  private contactCount = -1;
  private radarCtx: CanvasRenderingContext2D | null = null;
  private radarSig: string | null = null;

  /**
   * Nearby hostiles: bearing relative to the view in radians (0 ahead, +
   * left) and distance in metres. Red notches ride the compass strip and the
   * radar draws them on a rotating disc; both are clamped to `range`.
   */
  setContacts(contacts: ContactView[], range = CONTACT_RANGE) {
    const wrap = document.getElementById('compass-contacts');
    if (!wrap) return;
    if (contacts.length !== this.contactCount) {
      wrap.innerHTML = contacts.map(() => '<div class="comp-contact"></div>').join('');
      this.contactEls = Array.from(wrap.children) as HTMLDivElement[];
      this.contactCount = contacts.length;
    }
    contacts.forEach((c, i) => {
      const el = this.contactEls[i];
      if (!el) return;
      // Compass headings grow clockwise, so a hostile to the left (rel > 0)
      // sits at a negative offset from centre.
      const deg = (-c.rel * 180) / Math.PI;
      const clamped = clamp(deg, -57, 57);
      el.style.left = `calc(50% + ${clamped * 4}px)`;
      el.classList.toggle('edge', Math.abs(deg) > 57);
      el.classList.toggle('elite', !!c.elite);
    });
    this.drawRadar(contacts, range);
    const count = document.getElementById('radar-count');
    if (count) {
      const label = contacts.length ? `${contacts.length} HOSTILE${contacts.length > 1 ? 'S' : ''}` : 'CLEAR';
      if (count.textContent !== label) count.textContent = label;
      count.classList.toggle('hot', contacts.length > 0);
    }
  }

  private drawRadar(contacts: ContactView[], range: number) {
    const canvas = document.getElementById('radar-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    this.radarCtx ??= canvas.getContext('2d');
    const ctx = this.radarCtx;
    if (!ctx) return;
    // Cheap signature: a dot that barely moved does not cost a redraw.
    const sig = contacts.map((c) => `${Math.round(c.rel * 90)}:${Math.round(c.dist)}:${c.elite ? 1 : 0}`).join('|');
    if (sig === this.radarSig) return;
    this.radarSig = sig;
    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const rMax = size / 2 - 6;
    ctx.clearRect(0, 0, size, size);
    // Rings and the crosshair.
    ctx.strokeStyle = 'rgba(190, 210, 180, 0.10)';
    ctx.lineWidth = 1;
    for (const f of [0.35, 0.7, 1]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rMax * f, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - rMax, cy); ctx.lineTo(cx + rMax, cy);
    ctx.moveTo(cx, cy - rMax); ctx.lineTo(cx, cy + rMax);
    ctx.stroke();
    // View cone, pointing up: the disc turns with the player.
    ctx.fillStyle = 'rgba(235, 228, 210, 0.06)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rMax, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    ctx.closePath();
    ctx.fill();
    // Player.
    ctx.fillStyle = '#f4efe2';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
    ctx.fill();
    // Hostiles.
    for (const c of contacts) {
      const r = clamp01(c.dist / range) * (rMax - 3);
      const x = cx - Math.sin(c.rel) * r;
      const y = cy - Math.cos(c.rel) * r;
      ctx.fillStyle = c.elite ? 'rgba(255,138,58,0.22)' : 'rgba(255,74,58,0.20)';
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = c.elite ? '#ff8a3a' : '#ff4a3a';
      ctx.beginPath();
      ctx.arc(x, y, c.elite ? 3 : 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Mission / vitals / weapon                                           */
  /* ------------------------------------------------------------------ */
  setMission(m: MissionView) {
    const key = JSON.stringify({ s: m.sector, n: m.name, d: m.desc, t: m.tasks, p: Math.round(m.progress * 100) });
    if (key !== this.missionCache) {
      this.missionCache = key;
      document.getElementById('mission-sector')!.textContent = m.sector;
    document.getElementById('mission-name')!.textContent = m.name;
      document.getElementById('mission-desc')!.textContent = m.desc;
      const tasks = document.getElementById('mission-tasks')!;
      tasks.innerHTML = m.tasks
        .map((t) => `<div class="task ${t.done ? 'done' : 'progress'}"><span class="box"></span><span>${t.label}${t.progress ? ' — ' + t.progress : ''}</span></div>`)
        .join('');
      (document.getElementById('mission-bar-fill') as HTMLElement).style.width = `${Math.round(clamp01(m.progress) * 100)}%`;
    }
    document.getElementById('obj-marker-dist')!.textContent = m.distance !== null ? `${Math.round(m.distance)}M` : '—';
  }

  setOperation(name: string) {
    if (name === this.operationCache) return;
    this.operationCache = name;
    const el = document.querySelector('.mission-kicker');
    if (el) el.innerHTML = `<b>${name}</b>`;
  }

  setVitals(hp: number, stamina: number, hunger: number, thirst: number, dead: boolean) {    (document.getElementById('health-fill') as HTMLElement).style.transform = `scaleX(${clamp01(hp / 100)})`;
    (document.getElementById('stamina-fill') as HTMLElement).style.transform = `scaleX(${clamp01(stamina / 100)})`;
    (document.getElementById('hunger-fill') as HTMLElement).style.transform = `scaleX(${clamp01(hunger / 100)})`;
    (document.getElementById('thirst-fill') as HTMLElement).style.transform = `scaleX(${clamp01(thirst / 100)})`;
    document.getElementById('health-num')!.textContent = String(Math.ceil(hp));
    document.getElementById('stamina-num')!.textContent = String(Math.ceil(stamina));
    document.getElementById('hunger-num')!.textContent = String(Math.ceil(hunger));
    document.getElementById('thirst-num')!.textContent = String(Math.ceil(thirst));
    document.getElementById('low-health')!.style.opacity = hp < 35 && !dead ? '0.5' : '0';
  }

  setStance(stance: string, breath: string, breathLow = false) {
    document.getElementById('stance')!.textContent = stance;
    const b = document.getElementById('breath-label')!;
    b.textContent = breath;
    b.classList.toggle('low', breathLow);
  }

  setScore(score: number, kills: number) {
    document.getElementById('score')!.textContent = String(score);
    document.getElementById('kills')!.textContent = String(kills);
  }

  setLoadoutInfo(primary: WeaponId, secondary: WeaponId, mags: Partial<Record<WeaponId, number>>) {
    this.loadoutInfo = { primary, secondary, mags };
  }

  setWeapon(w: Weapon | null, meleeName: string | null, ammoReserve: number) {
    const key = w && !meleeName ? `${w.def.id}:${w.mag}:${ammoReserve}:${w.reloading}:${Math.round(w.reloadT * 20)}:${w.zero}:${w.zoom.toFixed(1)}` : `melee:${meleeName}`;
    if (key === this.weaponCache) return;
    this.weaponCache = key;
    const panel = document.getElementById('weapon-panel')!;
    if (!w || meleeName) {
      document.getElementById('weapon-name')!.textContent = meleeName ?? 'NO WEAPON';
      document.getElementById('weapon-top')!.innerHTML = '<span id="fire-mode">MELEE</span><span id="weapon-caliber">TOOL</span>';
      document.getElementById('ammo-mag')!.textContent = '—';
      document.getElementById('ammo-reserve')!.textContent = '—';
      document.getElementById('weapon-bottom')!.innerHTML = '';
      panel.classList.remove('reloading');
      return;
    }
    const def = w.def;
    document.getElementById('weapon-name')!.textContent = def.name;
    document.getElementById('weapon-top')!.innerHTML = `<span id="fire-mode">${def.kind === 'bolt' ? 'BOLT' : def.kind === 'pump' ? 'PUMP' : def.kind === 'auto' ? 'AUTO' : 'SEMI'}</span><span id="weapon-caliber">${def.caliber}</span>`;
    const mag = document.getElementById('ammo-mag')!;
    mag.textContent = String(w.mag).padStart(2, '0');
    mag.classList.toggle('low', w.mag <= Math.max(1, Math.floor(def.magSize * 0.25)));
    document.getElementById('ammo-reserve')!.textContent = String(ammoReserve);
    document.getElementById('weapon-bottom')!.innerHTML = def.scoped
      ? `<span id="weapon-zero">ZERO ${w.zero}M</span><span id="weapon-zoom">${w.zoom.toFixed(1)}×</span>`
      : `<span>${def.caliber}</span>`;
    (document.getElementById('reload-fill') as HTMLElement).style.width = w.reloading ? `${Math.round((w.reloadT / def.reloadTime) * 100)}%` : '0%';
    panel.classList.toggle('reloading', w.reloading);
  }

  setHotbar(slots: HotSlot[]) {
    const key = JSON.stringify(slots);
    if (key === this.hotbarCache) return;
    this.hotbarCache = key;
    const el = document.getElementById('hotbar')!;
    el.innerHTML = slots
      .map(
        (s, i) => `<div class="hot-slot ${s.selected ? 'selected' : ''} ${s.empty ? 'empty' : ''}">
          <span class="hk">${s.key}</span>
          ${s.icon || iconSvg('stone')}
          <span class="hn">${s.name}</span>
          ${s.count !== undefined ? `<span class="hc">${s.count}</span>` : ''}
        </div>`
      )
      .join('');
  }

  setCrosshair(spreadPx: number, visible: boolean) {
    const c = document.getElementById('crosshair')!;
    c.style.setProperty('--spread', `${spreadPx.toFixed(1)}px`);
    c.style.opacity = visible ? '1' : '0';
  }

  setScope(alpha: number, w: Weapon | null, wind: number, windDir: number, breath: number, range: number | null) {
    this.scopeAlpha = clamp01(alpha);
    this.scopeEl.style.opacity = String(this.scopeAlpha);
    this.scopeEl.classList.toggle('active', this.scopeAlpha > 0.12);
    document.getElementById('hud')!.classList.toggle('scoped', this.scopeAlpha > 0.3);
    if (w) {
      (document.getElementById('scope-mag')!).textContent = `${w.zoom.toFixed(1)}×`;
      (document.getElementById('scope-zero')!).textContent = `ZERO ${w.zero}M`;
      const dir = windDir >= 0 ? '→' : '←';
      (document.getElementById('scope-wind')!).textContent = `WIND ${wind.toFixed(1)} ${dir}`;
      (document.getElementById('scope-range-val')!).textContent = range !== null ? String(Math.round(range)) : '---';
      (document.getElementById('scope-breath-fill') as HTMLElement).style.transform = `scaleX(${clamp01(breath)})`;
    }
    if (this.flashT > 0) this.scopeEl.classList.add('flash');
    else this.scopeEl.classList.remove('flash');
    // Lens sizing adapts to the viewport.
    const sr = Math.min(window.innerHeight * 0.425, window.innerWidth * 0.4);
    this.scopeEl.style.setProperty('--sr', `${sr}px`);
  }

  flash() {
    this.flashT = 0.06;
    const f = document.getElementById('flash')!;
    f.style.opacity = '0.5';
  }

  hitmarker(kill = false, head = false) {
    const el = document.getElementById('hitmarker')!;
    el.classList.toggle('kill', kill);
    el.classList.toggle('head', head);
    el.style.opacity = '1';
    this.hitT = kill ? 0.28 : 0.16;
  }

  private capSig = '';
  private capBars: HTMLElement[] = [];
  /**
   * Conquest strip: one chip per flag (owner colour plus a capture bar), a
   * CONTESTED warning and the enemy reinforcement count. Passing null hides
   * it. The chip markup is rebuilt only when a flag changes hands; the bars
   * and the ticket count are updated in place so the strip costs no DOM
   * rewrite while tickets bleed.
   */
  setCapture(points: { id: string; label: string; owner: string; value: number; contested?: boolean }[] | null, tickets = 0) {
    const strip = document.getElementById('capture-strip');
    const flags = document.getElementById('cap-flags');
    const count = document.getElementById('cap-ticket-count');
    const status = document.getElementById('cap-status');
    if (!strip || !flags || !count) return;
    if (!points) {
      strip.classList.add('hidden');
      this.capSig = '';
      this.capBars = [];
      return;
    }
    strip.classList.remove('hidden');
    const shown = Math.ceil(tickets);
    const contested = points.some((p) => p.contested);
    const sig = points.map((p) => `${p.id}${p.owner}`).join('');
    if (sig !== this.capSig) {
      this.capSig = sig;
      flags.innerHTML = points
        .map((p) => `<div class="cap-flag ${p.owner}" title="${p.label}"><b>${p.id}</b><i></i></div>`)
        .join('');
      this.capBars = points.map((_, i) => (flags.children[i] as HTMLElement).querySelector('i') as HTMLElement);
    }
    points.forEach((p, i) => {
      const chip = flags.children[i] as HTMLElement | undefined;
      if (chip) {
        const cls = `cap-flag ${p.owner}${p.contested ? ' contested' : ''}`;
        if (chip.className !== cls) chip.className = cls;
      }
      const bar = this.capBars[i];
      if (bar) bar.style.width = `${Math.round(((p.value + 1) / 2) * 100)}%`;
    });
    if (status) {
      status.classList.toggle('hidden', !contested);
      if (contested) {
        status.textContent = `${points.filter((p) => p.contested).map((p) => p.id).join(' ')} CONTESTED`;
      }
    }
    if (count.textContent !== String(shown)) count.textContent = String(shown);
  }

  /** Edge darkening that tracks the player's suppression level (0..1). */
  private downedHintBandages = -1;

  /** Downed overlay: bleed is 0-1 of the bleed-out clock, progress is the
      revive or self patch-up fraction, status is the one-line instruction. */
  setDowned(bleed: number | null, progress = 0, status = '', bandages = -1) {
    const el = document.getElementById('downed');
    if (!el) return;
    if (bleed === null) {
      el.classList.add('hidden');
      // Never leave stale bars or text behind for the next down.
      const b = document.getElementById('downed-bleed');
      const p = document.getElementById('downed-revive');
      const s = document.getElementById('downed-status');
      if (b) b.style.width = '0%';
      if (p) p.style.width = '0%';
      if (s) s.textContent = '';
      this.downedHintBandages = -1;
      return;
    }
    el.classList.remove('hidden');
    const b = document.getElementById('downed-bleed');
    const p = document.getElementById('downed-revive');
    const s = document.getElementById('downed-status');
    if (b) b.style.width = `${(Math.max(0, Math.min(1, bleed)) * 100).toFixed(1)}%`;
    if (p) p.style.width = `${(Math.max(0, Math.min(1, progress)) * 100).toFixed(1)}%`;
    if (s && s.textContent !== status) s.textContent = status;
    if (bandages >= 0 && bandages !== this.downedHintBandages) {
      this.downedHintBandages = bandages;
      const hint = document.getElementById('downed-hint');
      if (hint) {
        hint.innerHTML = bandages > 0
          ? `<kbd>E</kbd> HOLD TO PATCH UP (${bandages}) · <kbd>WASD</kbd> CRAWL · <kbd>ESC</kbd> PAUSE`
          : `<kbd>WASD</kbd> CRAWL · NO BANDAGES · <kbd>ESC</kbd> PAUSE`;
      }
    }
  }

  setSuppression(level: number) {
    const el = document.getElementById('suppression');
    if (el) el.style.opacity = String(Math.min(1, level * 1.15).toFixed(3));
  }

  damage(angleRad: number) {
    let entry = this.dmgArrows.find((d) => d.t <= 0);
    if (!entry) {
      if (this.dmgArrows.length >= 4) entry = this.dmgArrows[0];
      else {
        const el = document.createElement('div');
        el.className = 'dmg-arrow';
        document.getElementById('damage-arrows')!.appendChild(el);
        entry = { el, t: 0 };
        this.dmgArrows.push(entry);
      }
    }
    entry.t = 1.4;
    entry.el.style.transform = `rotate(${angleRad}rad) translateX(160px)`;
    entry.el.classList.add('show');
  }

  killfeed(killer: string, weapon: string, victim: string, head: boolean, kill = true) {
    const el = document.createElement('div');
    el.className = `feed-row ${kill ? 'kill' : ''} ${head ? 'head' : ''}`;
    el.innerHTML = `<b>${killer}</b><span class="wep">${weapon}</span><b>${victim}</b>`;
    const feed = document.getElementById('killfeed')!;
    feed.prepend(el);
    this.feedEls.push({ el, t: 5 });
    while (feed.children.length > 5) feed.lastChild!.remove();
  }

  pickup(text: string, kind: 'good' | 'bad' | '' = '') {
    const el = document.createElement('div');
    el.className = `pickup ${kind}`;
    el.textContent = text;
    document.getElementById('pickups')!.appendChild(el);
    this.pickups.push({ el, t: 1.5 });
    while (document.getElementById('pickups')!.children.length > 5) {
      (document.getElementById('pickups')!.firstChild as HTMLElement).remove();
    }
  }

  toast(text: string, kind: 'good' | 'bad' | '' = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    document.getElementById('toasts')!.appendChild(el);
    this.toastTimer.push({ el, t: 2.4 });
    while (document.getElementById('toasts')!.children.length > 4) {
      (document.getElementById('toasts')!.firstChild as HTMLElement).remove();
    }
  }

  /** Called when a new operation starts so no old toast bleeds into it. */
  clearToasts() {
    document.getElementById('toasts')?.replaceChildren();
    this.toastTimer = [];
  }

  banner(kicker: string, title: string, sub: string, duration = 2.6) {
    (document.getElementById('banner-kicker')!).textContent = kicker;
    (document.getElementById('banner-title')!).textContent = title;
    (document.getElementById('banner-sub')!).textContent = sub;
    document.getElementById('banner')!.classList.add('show');
    this.bannerT = duration;
  }

  setInteraction(text: string | null) {
    const el = document.getElementById('interaction')!;
    if (!text) {
      el.classList.remove('show');
      return;
    }
    el.classList.add('show');
    el.innerHTML = text;
  }

  setRespawn(seconds: number | null, where = 'FORWARD OPERATING BASE') {
    const el = document.getElementById('respawn')!;
    if (seconds === null) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    document.getElementById('respawn-count')!.textContent = String(Math.ceil(seconds));
    document.getElementById('respawn-sub')!.textContent = `RESPAWNING AT ${where}`;
  }

  /* ------------------------------------------------------------------ */
  /* Screens                                                             */
  /* ------------------------------------------------------------------ */
  showMenu(show: boolean) {
    document.getElementById('menu')!.classList.toggle('hidden', !show);
  }

  showHUD(show: boolean) {
    document.getElementById('hud')!.classList.toggle('hidden', !show);
  }

  showPause(show: boolean) {
    document.getElementById('pause')!.classList.toggle('hidden', !show);
  }

  showEnd(show: boolean) {
    document.getElementById('end')!.classList.toggle('hidden', !show);
  }

  showLoading(show: boolean) {
    document.getElementById('loading')!.classList.toggle('hidden', !show);
  }

  setLoading(pct: number, text: string) {
    (document.getElementById('load-fill') as HTMLElement).style.width = `${Math.round(pct * 100)}%`;
    document.getElementById('load-text')!.textContent = text;
  }

  setClickPrompt(show: boolean) {
    document.getElementById('click-prompt')!.classList.toggle('hidden', !show);
  }

  setMenuStats(bestScore: number | null, bestTime: number | null, bestShot: number | null, canContinue: boolean) {
    document.getElementById('best-score')!.textContent = bestScore ? String(bestScore) : '—';
    document.getElementById('best-time')!.textContent = bestTime ? formatTime(bestTime) : '—';
    document.getElementById('best-shot')!.textContent = bestShot ? `${Math.round(bestShot)} M` : '—';
    document.getElementById('btn-continue')!.classList.toggle('hidden', !canContinue);
  }

  showEndScreen(victory: boolean, stats: { score: number; kills: number; heads: number; acc: number; shot: number; time: number }, title?: string, sub?: string) {
    document.getElementById('end-kicker')!.innerHTML = `<span></span>${victory ? 'RUN COMPLETE' : 'RUN FAILED'}`;
    document.getElementById('end-title')!.textContent = title ?? (victory ? 'RELAY ONLINE' : 'SIGNAL LOST');
    document.getElementById('end-sub')!.textContent = sub ?? (victory ? 'EXTRACTION INBOUND — OUTPOST KILO SECURED' : 'THE VALLEY KEEPS WHAT IT TAKES');
    document.getElementById('end-score')!.textContent = String(stats.score);
    document.getElementById('end-kills')!.textContent = String(stats.kills);
    document.getElementById('end-heads')!.textContent = String(stats.heads);
    document.getElementById('end-acc')!.textContent = `${Math.round(stats.acc)}%`;
    document.getElementById('end-shot')!.textContent = `${Math.round(stats.shot)}M`;
    document.getElementById('end-time')!.textContent = formatTime(stats.time);
    this.showEnd(true);
  }

  setPauseStats(score: number, kills: number, acc: number) {
    document.getElementById('pause-score')!.textContent = String(score);
    document.getElementById('pause-kills')!.textContent = String(kills);
    document.getElementById('pause-acc')!.textContent = `${Math.round(acc)}%`;
  }

  /* ------------------------------------------------------------------ */
  /* Inventory / crafting                                                */
  /* ------------------------------------------------------------------ */
  openInventory(inv: Inventory, kit?: KitView) {
    this.invOpen = true;
    this.lastInventory = inv;
    if (kit) this.kit = kit;
    this.renderInventory(inv);
    document.getElementById('inventory')!.classList.remove('hidden');
  }

  closePanels() {
    this.invOpen = false;
    this.craftOpen = false;
    document.getElementById('inventory')!.classList.add('hidden');
    document.getElementById('crafting')!.classList.add('hidden');
  }

  get panelOpen() {
    return this.invOpen || this.craftOpen;
  }

  private renderInventory(inv: Inventory) {
    const grid = document.getElementById('inv-grid')!;
    grid.innerHTML = inv.slots
      .map((s, i) => {
        if (!s) return `<div class="inv-slot"></div>`;
        const def = ITEMS[s.id];
        return `<div class="inv-slot filled" data-slot="${i}" data-item="${s.id}" title="${def.name} — ${def.desc}">
          ${iconSvg(s.id)}
          ${s.count > 1 ? `<span class="cnt">${s.count}</span>` : ''}
          <span class="nm">${def.short}</span>
          <button type="button" class="inv-assign" data-assign="${s.id}" title="Assign to quick slot">+</button>
        </div>`;
      })
      .join('');
    const filled = inv.slots.filter(Boolean).length;
    document.getElementById('inv-count')!.textContent = `${filled} / ${inv.slots.length}`;
    const quick = document.getElementById('inv-quick')!;
    const kit = this.kit;
    if (kit) {
      const rows = kit.hotbar.map((entry, i) => {
        const label = entry ? entryLabel(entry) : 'EMPTY';
        return `<button type="button" class="quick-row ${i === this.assignSlot ? 'sel' : ''} ${entry ? '' : 'empty'}" data-quickslot="${i}">
          <span class="tag">${i + 1}</span><span>${label}</span><b>${i === this.assignSlot ? 'EDITING' : entry ? 'SET' : 'EMPTY'}</b></button>`;
      }).join('');
      const chips = [
        ...kit.melee.map((m) => ({ kind: 'melee', id: m as string, label: m.toUpperCase() })),
        ...kit.weapons.map((w) => ({ kind: 'weapon', id: w as string, label: WEAPONS[w].name })),
      ]
        .map((c) => `<button type="button" class="kit-chip" data-kind="${c.kind}" data-id="${c.id}">${c.label}</button>`)
        .join('');
      quick.innerHTML = rows +
        `<div class="kit-chips-label">KIT TO SLOT ${this.assignSlot + 1}</div><div class="kit-chips">${chips}</div>` +
        `<button type="button" class="quick-clear" data-clear="1">CLEAR SLOT ${this.assignSlot + 1}</button>`;
    } else {
      quick.innerHTML = '';
    }
    const stats = document.getElementById('inv-stats')!;
    stats.innerHTML = [
      ['CANTEEN', `${inv.canteenSips()} / 3 SIPS`],
      ['.308 WIN', String(inv.count('ammo308'))],
      ['5.56 NATO', String(inv.count('ammo556'))],
      ['9×19 MM', String(inv.count('ammo9'))],
      ['12 GAUGE', String(inv.count('ammo12g'))],
      ['.44 MAG', String(inv.count('ammo44'))],
      ['OBJECTIVE', inv.count('fuelcell') ? 'FUEL CELL CARRIED' : 'FUEL CELL AT OUTPOST'],
    ].map(([a, b]) => `<div><span>${a}</span><b>${b}</b></div>`).join('');
    this.lastBenchNear = false;
  }

  openCrafting(inv: Inventory, benchNear: boolean) {
    this.craftOpen = true;
    this.lastInventory = inv;
    this.lastBenchNear = benchNear;
    document.getElementById('crafting')!.classList.remove('hidden');
    this.renderCrafting(inv, benchNear);
  }

  refreshCrafting(inv: Inventory) {
    if (!this.craftOpen) return;
    this.lastInventory = inv;
    this.renderCrafting(inv, this.lastBenchNear);
  }

  private renderCrafting(inv: Inventory, benchNear: boolean) {
    const cats: { id: CraftCategory; label: string }[] = [
      { id: 'tools', label: 'TOOLS' },
      { id: 'ammo', label: 'AMMUNITION' },
      { id: 'medical', label: 'MEDICAL' },
      { id: 'survival', label: 'SURVIVAL' },
    ];
    document.getElementById('craft-cats')!.innerHTML = cats
      .map((c) => `<button class="craft-cat ${c.id === this.craftCat ? 'on' : ''}" data-cat="${c.id}">${c.label}</button>`)
      .join('');
    const list = RECIPES.filter((r) => r.category === this.craftCat);
    const listEl = document.getElementById('craft-list')!;
    document.getElementById('craft-cat-label')!.textContent = cats.find((c) => c.id === this.craftCat)?.label ?? '';
    listEl.innerHTML = list
      .map((r) => {
        const ok = canCraft(r, inv, benchNear);
        const locked = r.bench && !benchNear;
        const costs = r.cost
          .map((c) => `<span class="${inv.count(c.id) >= c.count ? 'ok' : 'no'}">${ITEMS[c.id].short} ${inv.count(c.id)}/${c.count}</span>`)
          .join('');
        return `<div class="craft-row ${locked ? 'locked' : ''}">
          <div class="craft-icon">${iconSvg(r.out.id)}</div>
          <div class="craft-info"><div class="cn">${r.name}</div><div class="cd">${locked ? 'REQUIRES WORKBENCH' : r.desc}</div><div class="craft-cost">${costs}</div></div>
          <button class="craft-do" data-craft="${r.id}" ${ok ? '' : 'disabled'}>CRAFT</button>
        </div>`;
      })
      .join('');
    const mats = document.getElementById('craft-mats')!;
    const ids: ItemId[] = ['wood', 'stone', 'metal', 'sulfur', 'cloth', 'scrap'];
    mats.innerHTML = ids.map((id) => `<div class="mat-row">${iconSvg(id)}<span>${ITEMS[id].short}</span><b>${inv.count(id)}</b></div>`).join('');
    const bench = document.getElementById('craft-bench')!;
    bench.textContent = benchNear ? 'WORKBENCH IN RANGE — ADVANCED RECIPES UNLOCKED' : 'BASIC CRAFTING — NO WORKBENCH NEARBY';
    bench.classList.toggle('on', benchNear);
  }

  refreshInventory(inv: Inventory, kit?: KitView) {
    if (kit) this.kit = kit;
    if (this.invOpen) this.renderInventory(inv);
  }

  openBuildDock(selected: BuildType | null, inv: Inventory) {
    const dock = document.getElementById('build-dock')!;
    dock.classList.remove('hidden');
    document.getElementById('hud')!.classList.add('build-open');
    const items = document.getElementById('build-items')!;
    const types = Object.keys(BUILD_DEFS) as BuildType[];
    items.innerHTML = types
      .map((t, i) => {
        const d = BUILD_DEFS[t];
        const afford = Object.entries(d.cost).every(([k, v]) => inv.count(k as ItemId) >= (v as number));
        const cost = Object.entries(d.cost).map(([k, v]) => `${(ITEMS[k as ItemId] ?? { short: k }).short} ${v}`).join(' · ');
        return `<div class="build-card ${selected === t ? 'on' : ''} ${afford ? 'afford' : ''}" data-build="${t}">
          <span class="bk">${i + 1}</span>
          ${iconForBuild(t)}
          <span class="bn">${d.label}</span>
          <span class="bc">${cost}</span>
        </div>`;
      })
      .join('');
    if (selected) {
      const d = BUILD_DEFS[selected];
      document.getElementById('build-cost')!.textContent = Object.entries(d.cost).map(([k, v]) => `${k.toUpperCase()} ${v}`).join(' · ');
    } else {
      document.getElementById('build-cost')!.textContent = 'SELECT A PIECE';
    }
  }

  closeBuildDock() {
    document.getElementById('build-dock')!.classList.add('hidden');
    document.getElementById('hud')!.classList.remove('build-open');
  }

  setBuildDockVisible(show: boolean) {
    document.getElementById('build-dock')!.classList.toggle('hidden', !show);
    document.getElementById('hud')!.classList.toggle('build-open', show);
  }

  /* ------------------------------------------------------------------ */
  /* Settings & wiring                                                   */
  /* ------------------------------------------------------------------ */
  private applySettingsToUI() {
    (document.getElementById('sens') as HTMLInputElement).value = String(this.settings.sensitivity);
    (document.getElementById('fov') as HTMLInputElement).value = String(this.settings.fov);
    (document.getElementById('vol') as HTMLInputElement).value = String(Math.round(this.settings.volume * 100));
    document.getElementById('sens-out')!.textContent = this.settings.sensitivity.toFixed(2);
    document.getElementById('fov-out')!.textContent = String(this.settings.fov);
    document.getElementById('vol-out')!.textContent = String(Math.round(this.settings.volume * 100));
    document.querySelectorAll('#quality button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.q === this.settings.quality));
    document.getElementById('invert')!.classList.toggle('on', this.settings.invertY);
    document.getElementById('shake-toggle')!.classList.toggle('on', this.settings.cameraShake);
  }

  private saveSettings() {
    localStorage.setItem('ironfall.settings.v1', JSON.stringify(this.settings));
    this.cb?.onSettings(this.settings);
  }

  private bindSettings() {
    const sens = document.getElementById('sens') as HTMLInputElement;
    const fov = document.getElementById('fov') as HTMLInputElement;
    const vol = document.getElementById('vol') as HTMLInputElement;
    sens.addEventListener('input', () => {
      this.settings.sensitivity = Number(sens.value);
      document.getElementById('sens-out')!.textContent = this.settings.sensitivity.toFixed(2);
      this.saveSettings();
    });
    fov.addEventListener('input', () => {
      this.settings.fov = Number(fov.value);
      document.getElementById('fov-out')!.textContent = String(this.settings.fov);
      this.saveSettings();
    });
    vol.addEventListener('input', () => {
      this.settings.volume = Number(vol.value) / 100;
      document.getElementById('vol-out')!.textContent = vol.value;
      this.saveSettings();
    });
    document.querySelectorAll('#quality button').forEach((b) => {
      b.addEventListener('click', () => {
        this.settings.quality = ((b as HTMLElement).dataset.q as GameSettings['quality']) ?? 'high';
        this.applySettingsToUI();
        this.saveSettings();
      });
    });
    document.getElementById('invert')!.addEventListener('click', () => {
      this.settings.invertY = !this.settings.invertY;
      this.applySettingsToUI();
      this.saveSettings();
    });
    document.getElementById('shake-toggle')!.addEventListener('click', () => {
      this.settings.cameraShake = !this.settings.cameraShake;
      this.applySettingsToUI();
      this.saveSettings();
    });
    document.querySelectorAll('[data-close]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = (b as HTMLElement).dataset.close!;
        document.getElementById(id)!.classList.add('hidden');
        if (id === 'inventory' || id === 'crafting') {
          this.invOpen = false;
          this.craftOpen = false;
        }
        this.cb?.onPanelClose();
      });
    });
  }

  private bindMenu() {
    document.getElementById('btn-deploy')!.addEventListener('click', () => this.cb.onDeploy());
    document.getElementById('btn-continue')!.addEventListener('click', () => this.cb.onContinue());
    document.getElementById('btn-settings')!.addEventListener('click', () => document.getElementById('settings')!.classList.remove('hidden'));
    document.getElementById('btn-controls')!.addEventListener('click', () => document.getElementById('controls')!.classList.remove('hidden'));
    document.getElementById('btn-resume')!.addEventListener('click', () => this.cb.onResume());
    document.getElementById('btn-pause-settings')!.addEventListener('click', () => document.getElementById('settings')!.classList.remove('hidden'));
    document.getElementById('btn-abort')!.addEventListener('click', () => this.cb.onAbort());
    document.getElementById('btn-redeploy')!.addEventListener('click', () => this.cb.onRedeploy());
    document.getElementById('btn-menu')!.addEventListener('click', () => this.cb.onMenu());
    document.getElementById('click-prompt')!.addEventListener('click', () => this.cb.onResume());
  }

  private bindDeploy() {
    document.getElementById('deploy-close')!.addEventListener('click', () => this.closeDeploy());
    document.getElementById('btn-start')!.addEventListener('click', () => {
      this.closeDeploy();
      this.cb.onStart();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this.deployOpen) this.closeDeploy();
    });
  }

  openDeploy() {
    this.deployOpen = true;
    this.showMenu(false);
    const el = document.getElementById('deploy')!;
    el.classList.remove('hidden');
    // Keep the current loadout if it came from the last operation.
    this.renderDeploy();
  }

  closeDeploy() {
    this.deployOpen = false;
    document.getElementById('deploy')!.classList.add('hidden');
    if (!this.deployOpen) this.showMenu(true);
  }

  /** A non-selectable kit card: the fixed starter kit, not a choice. */
  private lockedWeaponCard(icon: WeaponId, name: string, cal: string, role: string) {
    return `<div class="weapon-card locked">
      <span class="w-icon">${WEAPON_ICON[icon]}</span>
      <span class="w-name">${name}</span><span class="w-cal">${cal}</span>
      <span class="w-role">${role}</span>
    </div>`;
  }

  /**
   * Deployment is a briefing, not a shop: one open world, a fixed starter kit
   * and the monument board. Everything better is scavenged in the valley.
   */
  private renderDeploy() {
    document.getElementById('deploy-ops')!.innerHTML = MONUMENTS.map((m) => {
      const act = m.activity ? ACTIVITIES.find((a) => a.id === m.activity) : null;
      return `<div class="op-card static">
        <span class="op-tag">${act ? act.name : 'SCAVENGE'}</span><span class="op-mode">${m.short}</span>
        <span class="op-name">${m.name}</span><span class="op-sector">${Math.round(m.x)}, ${Math.round(m.z)}</span>
        <span class="op-desc">${m.desc}</span>
      </div>`;
    }).join('');
    document.getElementById('deploy-primary')!.innerHTML =
      this.lockedWeaponCard('revolver', WEAPONS.revolver.name, WEAPONS.revolver.caliber, 'STARTER SIDEARM');
    document.getElementById('deploy-secondary')!.innerHTML = `<div class="weapon-card locked">
      <span class="w-icon">${iconSvg('stone')}</span>
      <span class="w-name">ROCK</span><span class="w-cal">MELEE</span><span class="w-role">STARTER TOOL</span>
    </div>`;
    document.getElementById('deploy-summary')!.innerHTML =
      `<b>KILO VALLEY</b> // OPEN WORLD<br/>START WITH <b>.44 MAGNUM</b> · <b>ROCK</b> · <b>18 ROUNDS</b><br/>Every weapon and tool comes from the valley or the garrisons. Assign what you find to the quick bar from the inventory panel.<br/><b>M</b> OPENS THE MONUMENT MAP`;
  }

  /* ------------------------------------------------------------------ */
  /* Screens                                                             */
  /* ------------------------------------------------------------------ */
  private bindPanels() {
    document.getElementById('inv-grid')!.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest('.inv-slot') as HTMLElement | null;
      if (!target || !target.dataset.item) return;
      const id = target.dataset.item as ItemId;
      // The corner + assigns to the quick bar instead of using the item.
      if ((e.target as HTMLElement).closest('.inv-assign')) {
        this.cb.onAssign(this.assignSlot, { kind: 'item', id });
        return;
      }
      const def = ITEMS[id];
      if (def.heal || def.food || def.water || id === 'canteen') this.cb.onUseItem(id);
      else this.toast(`${def.name.toUpperCase()} — RESOURCE`, '');
    });
    document.getElementById('inv-quick')!.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const slotBtn = target.closest('[data-quickslot]') as HTMLElement | null;
      if (slotBtn) {
        this.assignSlot = Number(slotBtn.dataset.quickslot ?? 0);
        if (this.lastInventory) this.renderInventory(this.lastInventory);
        return;
      }
      if (target.closest('[data-clear]')) {
        this.cb.onAssign(this.assignSlot, null);
        return;
      }
      const chip = target.closest('.kit-chip') as HTMLElement | null;
      if (chip) {
        this.cb.onAssign(this.assignSlot, { kind: chip.dataset.kind, id: chip.dataset.id } as HotbarEntry);
      }
    });
    document.getElementById('craft-cats')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.craft-cat') as HTMLElement | null;
      if (!btn) return;
      this.craftCat = (btn.dataset.cat as CraftCategory) ?? 'tools';
      if (this.lastInventory) this.renderCrafting(this.lastInventory, this.lastBenchNear);
    });
    document.getElementById('craft-list')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('.craft-do') as HTMLButtonElement | null;
      if (!btn || btn.disabled) return;
      this.cb.onCraft(btn.dataset.craft!);
    });
  }

  update(dt: number) {
    if (this.hitT > 0) {
      this.hitT -= dt;
      const el = document.getElementById('hitmarker')!;
      el.style.opacity = String(clamp01(this.hitT * 7));
      if (this.hitT <= 0) el.style.opacity = '0';
    }
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) document.getElementById('banner')!.classList.remove('show');
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      const f = document.getElementById('flash')!;
      f.style.opacity = String(clamp01(this.flashT / 0.06) * 0.5);
      if (this.flashT <= 0) f.style.opacity = '0';
    }
    for (let i = this.toastTimer.length - 1; i >= 0; i--) {
      const t = this.toastTimer[i];
      t.t -= dt;
      if (t.t <= 0) {
        t.el.style.opacity = '0';
        t.el.style.transition = 'opacity 0.3s';
        setTimeout(() => t.el.remove(), 320);
        this.toastTimer.splice(i, 1);
      }
    }
    for (let i = this.feedEls.length - 1; i >= 0; i--) {
      const f = this.feedEls[i];
      f.t -= dt;
      if (f.t <= 0) {
        f.el.remove();
        this.feedEls.splice(i, 1);
      }
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      p.t -= dt;
      if (p.t <= 0) {
        p.el.style.opacity = '0';
        p.el.style.transition = 'opacity 0.3s';
        setTimeout(() => p.el.remove(), 320);
        this.pickups.splice(i, 1);
      }
    }
    for (const a of this.dmgArrows) {
      if (a.t > 0) {
        a.t -= dt;
        if (a.t <= 0) a.el.classList.remove('show');
      }
    }
  }
}

function iconForBuild(t: BuildType) {
  const map: Record<BuildType, string> = {
    foundation: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 9h18v12H3Z"/><path d="M3 13h18M3 17h18"/></svg>',
    wall: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="4" y="3" width="16" height="18"/><path d="M4 9h16M4 15h16M12 3v6M8 9v6M16 9v6M12 15v6"/></svg>',
    doorway: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M5 21V3h14v18"/><path d="M9 21V9h6v12"/></svg>',
    ceiling: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="m12 3 9 5-9 5-9-5Z"/><path d="M3 8v8l9 5 9-5V8"/></svg>',
    barricade: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 9h18M3 13h18M3 17h18"/><path d="M6 9v8M18 9v8"/></svg>',
    campfire: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M12 20c4 0 6-2.6 6-5.4 0-3.4-3.4-5.3-3.4-9.6-3.6 2.6-4.4 5.4-4.4 8-1.8-1-2.6-2.6-2.6-4.4C5.6 12 5 17 12 20Z"/><path d="M4 21h16"/></svg>',
    sleeping_bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 8c5-2 13-2 18 0v10H3Z"/><path d="M7 8v10M13 8v10"/></svg>',
    workbench: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M3 8h18v4H3Z"/><path d="M5 12v9M19 12v9M5 17h14"/><path d="M8 8V5h8v3"/></svg>',
  };
  return map[t];
}

/** One-line name for a quick-bar entry. */
function entryLabel(entry: HotbarEntry): string {
  if (entry.kind === 'weapon') return WEAPONS[entry.id].name;
  if (entry.kind === 'melee') return entry.id.toUpperCase();
  return ITEMS[entry.id].short;
}
