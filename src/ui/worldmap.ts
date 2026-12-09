import { ACTIVITIES, ActivityId, ActivityStates, MONUMENTS, MonumentDef, WORLD_MONUMENTS, activityById } from '../world/monuments';
import { PALETTE, withAlpha } from '../style/palette';
export interface WorldMapData {
  /** Half extent of the world in metres; the map scales to it. */
  extent: number;
  roads: [number, number][][];
  player: { x: number; z: number; yaw: number };
  enemies: { x: number; z: number }[];
  activities: ActivityStates;
  flags: { id: string; label: string; x: number; z: number; owner: string }[];
}

const STATE_LABEL: Record<string, string> = { idle: 'AVAILABLE', active: 'IN PROGRESS', complete: 'COMPLETE' };
const STATE_COLOR: Record<string, string> = { idle: PALETTE.accent, active: PALETTE.green, complete: PALETTE.dim2 };

/**
 * Full-screen monument map (M). The canvas draws the valley from above:
 * boundary, road, monuments with their activity rings, Conquest flags, every
 * live hostile and the player. The side list is the mission board; the sim is
 * frozen by the game while this is open.
 */
export class WorldMap {
  private root = document.getElementById('worldmap')!;
  private canvas = document.getElementById('map-canvas') as HTMLCanvasElement;
  private list = document.getElementById('map-list')!;
  private status = document.getElementById('map-status')!;
  private selected: ActivityId | null = null;
  private data: WorldMapData | null = null;
  private boxes: { m: MonumentDef; x: number; y: number; r: number }[] = [];

  constructor() {
    this.root.querySelector('#map-close')?.addEventListener('click', () => this.close());
    this.canvas.addEventListener('click', (ev) => {
      const hit = this.pick(ev);
      if (!hit?.activity) return;
      this.selected = hit.activity;
      this.renderList();
    });
    window.addEventListener('resize', () => {
      if (this.data && this.isOpen()) this.draw(this.data);
    });
  }

  isOpen() {
    return !this.root.classList.contains('hidden');
  }

  open(data: WorldMapData) {
    this.data = data;
    this.root.classList.remove('hidden');
    this.renderList();
    this.draw(data);
  }

  close() {
    this.root.classList.add('hidden');
    this.data = null;
  }

  draw(data: WorldMapData) {
    this.data = data;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = rect.width;
    const h = rect.height;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const span = data.extent + 25;
    const scale = Math.min(w, h) / (span * 2);
    const sx = (x: number) => cx + x * scale;
    const sy = (z: number) => cy + z * scale;

    // Ground: a soft valley glow fading to ink.
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, Math.max(w, h) * 0.72);
    bg.addColorStop(0, PALETTE.ink3);
    bg.addColorStop(0.55, PALETTE.ink2);
    bg.addColorStop(1, PALETTE.ink);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Grid.
    ctx.strokeStyle = withAlpha(PALETTE.signal, 0.07);
    ctx.lineWidth = 1;
    const grid = data.extent;
    for (let g = -grid; g <= grid; g += 100) {
      ctx.beginPath();
      ctx.moveTo(sx(g), sy(-grid));
      ctx.lineTo(sx(g), sy(grid));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sx(-grid), sy(g));
      ctx.lineTo(sx(grid), sy(g));
      ctx.stroke();
    }

    // Range rings and the playable boundary.
    ctx.setLineDash([4, 8]);
    ctx.strokeStyle = withAlpha(PALETTE.accent, 0.1);
    for (let r = 100; r < data.extent; r += 100) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = withAlpha(PALETTE.accent, 0.28);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, data.extent * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Dirt tracks and roads across the world.
    for (const road of data.roads) {
      if (road.length < 2) continue;
      ctx.strokeStyle = withAlpha(PALETTE.dim, 0.32);
      ctx.lineWidth = Math.max(1.5, 5 * scale);
      ctx.beginPath();
      ctx.moveTo(sx(road[0][0]), sy(road[0][1]));
      for (const [x, z] of road) ctx.lineTo(sx(x), sy(z));
      ctx.stroke();
    }

    // Conquest flags, only once that activity is running.
    for (const f of data.flags) {
      const x = sx(f.x);
      const y = sy(f.z);
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = f.owner === 'player' ? PALETTE.accent : PALETTE.dangerDeep;
      ctx.fillRect(x - 7, y - 7, 14, 14);
      ctx.globalAlpha = 1;
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '700 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(f.id, x, y + 0.5);
    }

    // Monuments: a ring the size of the interaction zone plus a marker.
    this.boxes = [];
    for (const m of MONUMENTS) {
      const state = m.activity ? data.activities[m.activity] : null;
      const col = state ? STATE_COLOR[state] ?? PALETTE.accent : PALETTE.dim2;
      const x = sx(m.x);
      const y = sy(m.z);
      const r = Math.max(6, m.radius * scale);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.globalAlpha = state === 'complete' ? 0.05 : 0.1;
      ctx.fillStyle = col;
      ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      if (this.selected === m.activity) {
        ctx.beginPath();
        ctx.arc(x, y, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = PALETTE.text;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = col;
      ctx.fillRect(-4.5, -4.5, 9, 9);
      ctx.restore();
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = state === 'complete' ? PALETTE.dim : PALETTE.text;
      ctx.fillText(m.activity ? activityById(m.activity).name : 'LOOT', x, y - 12);
      ctx.fillStyle = withAlpha(PALETTE.dim, 0.55);
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(m.short, x, y + 18);
      this.boxes.push({ m, x, y, r: Math.max(12, r) });
    }

    // landmarks-hook (LANDMARKS lane): the open-world monuments that carry no
    // activity are small dots, so new landmarks are visible on the map without
    // touching the activity board above. Remove if the board learns to list them.
    for (const m of WORLD_MONUMENTS) {
      if (m.activity) continue;
      const lx = sx(m.x);
      const ly = sy(m.z);
      ctx.globalAlpha = 0.75;
      ctx.fillStyle = '#8a8f7a';
      ctx.beginPath();
      ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = 'rgba(200,198,180,0.8)';
      ctx.font = '8px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(m.short, lx, ly + 11);
      ctx.globalAlpha = 1;
    }

    // Hostiles: red dots with a faint bloom.
    for (const e of data.enemies) {
      const x = sx(e.x);
      const y = sy(e.z);
      if (x < -8 || y < -8 || x > w + 8 || y > h + 8) continue;
      ctx.fillStyle = withAlpha(PALETTE.danger, 0.16);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.danger;
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player: view cone plus an arrow pointing where the camera looks.
    const px = sx(data.player.x);
    const py = sy(data.player.z);
    const look = -Math.PI / 2 - data.player.yaw;
    const cone = ctx.createRadialGradient(px, py, 2, px, py, 46);
    cone.addColorStop(0, withAlpha(PALETTE.text, 0.22));
    cone.addColorStop(1, withAlpha(PALETTE.text, 0));
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, 46, look - 0.5, look + 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-data.player.yaw);
    ctx.fillStyle = PALETTE.text;
    ctx.strokeStyle = PALETTE.ink2;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // North.
    ctx.fillStyle = withAlpha(PALETTE.accent, 0.8);
    ctx.font = '700 11px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 18);
    ctx.beginPath();
    ctx.moveTo(cx, 23);
    ctx.lineTo(cx - 4, 31);
    ctx.lineTo(cx + 4, 31);
    ctx.closePath();
    ctx.fill();
  }

  private pick(ev: MouseEvent): MonumentDef | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    let best: MonumentDef | null = null;
    let bd = Infinity;
    for (const b of this.boxes) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d <= b.r && d < bd) {
        bd = d;
        best = b.m;
      }
    }
    return best;
  }

  private renderList() {
    const data = this.data;
    if (!data) return;
    const rows = MONUMENTS.filter((m) => m.activity).sort(
      (a, b) => activityById(a.activity!).name.localeCompare(activityById(b.activity!).name)
    );
    this.list.innerHTML = rows
      .map((m) => {
        const id = m.activity!;
        const def = activityById(id);
        const state = data.activities[id];
        return `<button type="button" class="map-entry ${state} ${this.selected === id ? 'sel' : ''}" data-id="${id}">
          <span class="map-entry-top"><b>${def.name}</b><em>${STATE_LABEL[state] ?? state}</em></span>
          <span class="map-entry-where">${m.name.toUpperCase()} · ${Math.round(m.x)}, ${Math.round(m.z)}</span>
          <span class="map-entry-brief">${def.brief}</span>
        </button>`;
      })
      .join('');
    for (const el of this.list.querySelectorAll<HTMLElement>('.map-entry')) {
      el.addEventListener('click', () => {
        this.selected = el.dataset.id as ActivityId;
        this.renderList();
      });
    }
    const done = ACTIVITIES.filter((a) => data.activities[a.id] === 'complete').length;
    this.status.textContent = `${done}/${rows.length} ACTIVITIES COMPLETE · ${data.enemies.length} HOSTILES ON THE MAP`;
  }
}
