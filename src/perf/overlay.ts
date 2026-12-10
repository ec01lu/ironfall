/**
 * In-game perf overlay: F3 toggles it, ?perf=1 opens it on load.
 *
 * It reads the frame probe (src/perf/probe.ts) and shows what transfers from a
 * real machine: fps, frame ms, the game's own CPU update ms, draw calls,
 * triangles, JS heap and the per-subsystem CPU breakdown. The captain reads
 * real fps with this on a GPU machine; the software-rasterised CI numbers are
 * only meaningful for the CPU, draw and triangle columns.
 *
 * The overlay lives in its own fixed-position element with inline styles, so
 * it needs no CSS file and survives the HUD being hidden.
 */
import type { Game } from '../game';
import { perfProbe } from './probe';

const REFRESH_MS = 250;

const STYLE = [
  'position:fixed',
  'top:10px',
  'left:10px',
  'z-index:99999',
  'display:none',
  'margin:0',
  'padding:10px 12px',
  'min-width:300px',
  'max-width:380px',
  'background:rgba(10,12,9,0.86)',
  'border:1px solid rgba(224,162,74,0.55)',
  'border-left:3px solid #e0a24a',
  'border-radius:4px',
  'color:#e8e4da',
  'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
  'white-space:pre-wrap',
  'pointer-events:none',
  'text-shadow:0 1px 2px #000',
].join(';');

function ms(v: number): string {
  return v < 10 ? v.toFixed(2) : v.toFixed(1);
}

function pad(label: string, width: number): string {
  return label.length >= width ? label.slice(0, width) : label + ' '.repeat(width - label.length);
}

export interface PerfOverlay {
  el: HTMLElement;
  toggle(): void;
  visible(): boolean;
}

export function initPerfOverlay(game: Game): PerfOverlay {
  const el = document.createElement('pre');
  el.id = 'perf-overlay';
  el.style.cssText = STYLE;
  document.body.appendChild(el);

  let enabled = false;
  let lastDraw = 0;
  const toggle = (on?: boolean) => {
    enabled = on ?? !enabled;
    el.style.display = enabled ? 'block' : 'none';
    if (enabled) perfProbe.reset();
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') {
      e.preventDefault();
      toggle();
    }
  });

  const draw = () => {
    const s = perfProbe.snapshot();
    const lines = [
      'IRONFALL PERF   [F3]',
      `fps ${s.fps.toFixed(1)}   frame ${ms(s.frameMs.p50)} / p95 ${ms(s.frameMs.p95)} ms`,
      `cpu update ${ms(s.updateMs.p50)} / p95 ${ms(s.updateMs.p95)} / max ${ms(s.updateMs.max)} ms`,
      `render ${ms(s.renderMs.p50)} / p95 ${ms(s.renderMs.p95)} ms`,
      `draws ${Math.round(s.drawCalls.p95)}   tris ${(s.triangleCount.p95 / 1000).toFixed(0)}k   heap ${s.heapMB.toFixed(0)} MB`,
      `geo ${s.geometries}   tex ${s.textures}   prog ${s.programs}`,
    ];
    const subs = Object.entries(s.subsystems)
      .filter(([, v]) => v.n > 0)
      .sort((a, b) => b[1].p95 - a[1].p95)
      .slice(0, 10);
    if (subs.length) {
      lines.push('-'.repeat(34));
      for (const [label, v] of subs) {
        lines.push(`${pad(label, 11)} ${ms(v.p50).padStart(5)} / ${ms(v.p95).padStart(5)} ms`);
      }
    }
    el.textContent = lines.join('\n');
  };

  const tick = () => {
    requestAnimationFrame(tick);
    if (!enabled) return;
    perfProbe.install(game as any);
    const now = performance.now();
    if (now - lastDraw < REFRESH_MS) return;
    lastDraw = now;
    draw();
  };
  requestAnimationFrame(tick);

  if (new URLSearchParams(window.location.search).get('perf') === '1') toggle(true);

  const handle: PerfOverlay = { el, toggle, visible: () => enabled };
  // Debug handle for the harness and the captain's console.
  (window as any).ironfallPerf = { probe: perfProbe, overlay: handle };
  return handle;
}
