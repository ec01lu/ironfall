/**
 * Frame probe: per-frame and per-subsystem CPU timings for the perf gate.
 *
 * Installed by the F3 / ?perf=1 overlay (src/perf/overlay.ts) and by
 * scripts/perf-budget-regression.mjs. It wraps the game's own update methods
 * and subsystem update() calls in User Timing marks, and splits every frame
 * into the game's own CPU time ("update") and the rasteriser ("render"), so
 * the numbers still mean something on a machine without a GPU.
 *
 * Nothing here changes game behaviour: every wrapper calls the original with
 * the original arguments and returns its result.
 */

export interface PerfStat {
  n: number;
  avg: number;
  p50: number;
  p95: number;
  max: number;
}

export interface PerfSnapshot {
  /** Frames recorded since the last reset. */
  frames: number;
  /** Measured from frame spacing - meaningless on a software rasteriser. */
  fps: number;
  frameMs: PerfStat;
  /** The game's own CPU time per frame (everything except the rasteriser). */
  updateMs: PerfStat;
  renderMs: PerfStat;
  /** Draw calls and triangles submitted per frame (p95 is the budget value). */
  drawCalls: PerfStat;
  triangleCount: PerfStat;
  geometries: number;
  textures: number;
  programs: number;
  /** JS heap in MB (Chrome's performance.memory). */
  heapMB: number;
  /** Per-subsystem CPU ms, inclusive of nested systems, keyed by label. */
  subsystems: Record<string, PerfStat>;
}

type Owner = Record<string, any>;

/**
 * What gets wrapped, in display order. A path resolves against the game, so
 * ['survival', 'wildlife', 'update'] times wildlife.update inside survival.
 * Nested entries are inclusive: wildlife is also part of survival.
 */
const TARGETS: { path: string[]; label: string }[] = [
  { path: ['updatePlaying'], label: 'sim' },
  { path: ['updateEnemies'], label: 'ai' },
  { path: ['updateSquad'], label: 'squad' },
  { path: ['updateBullets'], label: 'bullets' },
  { path: ['updateEnemyTracers'], label: 'tracers' },
  { path: ['updateActivities'], label: 'activities' },
  { path: ['updateDefense'], label: 'defense' },
  { path: ['player', 'update'], label: 'player' },
  { path: ['arsenal', 'update'], label: 'arsenal' },
  { path: ['viewmodel', 'update'], label: 'viewmodel' },
  { path: ['terrain', 'update'], label: 'terrain' },
  { path: ['world', 'update'], label: 'worldApi' },
  { path: ['monuments', 'update'], label: 'monuments' },
  { path: ['resources', 'update'], label: 'resources' },
  { path: ['survival', 'update'], label: 'survival' },
  { path: ['survival', 'wildlife', 'update'], label: 'wildlife' },
  { path: ['level', 'update'], label: 'level' },
  { path: ['sky', 'update'], label: 'sky' },
  { path: ['effects', 'update'], label: 'effects' },
  { path: ['hud', 'update'], label: 'ui' },
  { path: ['audio', 'update'], label: 'audio' },
  { path: ['building', 'updateAnim'], label: 'building' },
];

/** Time one call between a mark and a measure, then record the duration. */
function timed(probe: PerfProbe, label: string, fn: () => unknown): unknown {
  const start = `${label}:start`;
  performance.mark(start);
  try {
    return fn();
  } finally {
    const entry = performance.measure(label, start);
    performance.clearMarks(start);
    performance.clearMeasures(label);
    probe.record(label, entry.duration);
  }
}

class PerfProbe {
  /** Frames kept per series; older samples roll off. */
  window = 240;
  private game: Owner | null = null;
  private samples = new Map<string, number[]>();
  private wrapped = new WeakMap<object, Set<string>>();
  private frameWrapped = new WeakSet<object>();
  private frameStarts: number[] = [];
  private intervals: number[] = [];
  private frameCount = 0;
  private inFrame = false;
  private renderAccum = 0;
  private counters = { geometries: 0, textures: 0, programs: 0 };

  /** Wrap whatever exists on the game right now. Safe to call every frame. */
  install(game: Owner): void {
    this.game = game;
    const probe = this;
    for (const { path, label } of TARGETS) {
      let owner: Owner | undefined = game;
      for (let i = 0; i < path.length - 1 && owner; i++) owner = owner[path[i]];
      const name = path[path.length - 1];
      if (!owner || typeof owner[name] !== 'function') continue;
      if (this.markWrapped(owner, label)) continue;
      const original = owner[name];
      owner[name] = function (this: Owner, ...args: unknown[]) {
        return timed(probe, label, () => original.apply(this, args));
      };
    }
    this.wrapFrame(game);
  }

  private markWrapped(owner: object, label: string): boolean {
    let labels = this.wrapped.get(owner);
    if (!labels) this.wrapped.set(owner, (labels = new Set()));
    if (labels.has(label)) return true;
    labels.add(label);
    return false;
  }

  private wrapFrame(game: Owner): void {
    if (this.frameWrapped.has(game) || typeof game.frame !== 'function') return;
    this.frameWrapped.add(game);
    const probe = this;
    const originalFrame = game.frame;
    game.frame = function (this: Owner, dt: number) {
      const start = performance.now();
      if (probe.frameStarts.length > 0) {
        probe.intervals.push(start - probe.frameStarts[probe.frameStarts.length - 1]);
        if (probe.intervals.length > 240) probe.intervals.shift();
      }
      probe.frameStarts.push(start);
      if (probe.frameStarts.length > 240) probe.frameStarts.shift();
      probe.renderAccum = 0;
      probe.inFrame = true;
      try {
        return originalFrame.call(this, dt);
      } finally {
        const total = performance.now() - start;
        probe.inFrame = false;
        probe.frameCount++;
        probe.record('frame', total);
        probe.record('update', Math.max(0, total - probe.renderAccum));
        probe.record('render', probe.renderAccum);
        probe.readCounters();
      }
    };
    if (typeof game.render === 'function') {
      const originalRender = game.render;
      game.render = function (this: Owner, dt: number) {
        const start = performance.now();
        try {
          return originalRender.call(this, dt);
        } finally {
          probe.renderAccum += performance.now() - start;
        }
      };
    }
  }

  private readCounters(): void {
    const info = this.game?.renderer?.info;
    if (!info) return;
    this.record('draws', info.render.calls);
    this.record('tris', info.render.triangles);
    this.counters.geometries = info.memory.geometries;
    this.counters.textures = info.memory.textures;
    this.counters.programs = info.programs?.length ?? 0;
  }

  record(label: string, ms: number): void {
    let series = this.samples.get(label);
    if (!series) this.samples.set(label, (series = []));
    series.push(ms);
    if (series.length > this.window) series.shift();
  }

  reset(): void {
    this.samples.clear();
    this.intervals.length = 0;
    this.frameStarts.length = 0;
    this.frameCount = 0;
  }

  snapshot(): PerfSnapshot {
    const stat = (series?: number[]): PerfStat => {
      if (!series || series.length === 0) return { n: 0, avg: 0, p50: 0, p95: 0, max: 0 };
      const sorted = [...series].sort((a, b) => a - b);
      const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1)))];
      let sum = 0;
      for (const v of sorted) sum += v;
      return { n: series.length, avg: sum / sorted.length, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
    };
    const subsystems: Record<string, PerfStat> = {};
    for (const [label, series] of this.samples) {
      if (label === 'frame' || label === 'update' || label === 'render' || label === 'draws' || label === 'tris') continue;
      subsystems[label] = stat(series);
    }
    const recent = this.intervals.slice(-30);
    let mean = 0;
    if (recent.length) {
      for (const v of recent) mean += v;
      mean /= recent.length;
    }
    const memory = (performance as any).memory;
    return {
      frames: this.frameCount,
      fps: mean > 0 ? 1000 / mean : 0,
      frameMs: stat(this.samples.get('frame')),
      updateMs: stat(this.samples.get('update')),
      renderMs: stat(this.samples.get('render')),
      drawCalls: stat(this.samples.get('draws')),
      triangleCount: stat(this.samples.get('tris')),
      geometries: this.counters.geometries,
      textures: this.counters.textures,
      programs: this.counters.programs,
      heapMB: memory ? memory.usedJSHeapSize / 1048576 : 0,
      subsystems,
    };
  }
}

export const perfProbe = new PerfProbe();
