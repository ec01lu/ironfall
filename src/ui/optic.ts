/**
 * COD-Warzone-style ADS optic overlay: red dot and ACOG.
 *
 * Pure CSS/SVG — no external assets. The overlay lives inside #hud and is
 * driven by `set()` (mode + alpha + readout data) and kept alive by `update()`.
 * The red dot is a large transparent reflex housing with a crisp 2 MOA dot and
 * no screen blackout; the ACOG is a circular magnified window with a thick
 * black ring, a blacked-out surround, and a red chevron + BDC reticle.
 */

export type OpticKind = 'none' | 'reddot' | 'acog';

export interface OpticData {
  /** Magnification, e.g. 4 for 4.0× */
  zoom?: number;
  /** Zero distance in meters */
  zero?: number;
  /** Rangefinder distance in meters, or null for unknown */
  range?: number | null;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

export class OpticOverlay {
  private root: HTMLElement;
  private dotWrap: HTMLElement | null;
  private acogReticle: SVGElement | null;
  private acogMag: HTMLElement | null;
  private acogZero: HTMLElement | null;
  private acogRange: HTMLElement | null;
  private t = 0;
  private lastKey = '';

  constructor() {
    this.root = document.getElementById('optic')!;
    this.dotWrap = document.getElementById('optic-dot-wrap');
    this.acogReticle = document.getElementById('optic-acog-reticle') as SVGElement | null;
    this.acogMag = document.getElementById('optic-acog-mag');
    this.acogZero = document.getElementById('optic-acog-zero');
    this.acogRange = document.getElementById('optic-acog-range');
  }

  /**
   * Select the optic mode and its opacity (0..1). Alpha is clamped; at or
   * below 0.01 the overlay is hidden with the `hidden` class. The `data`
   * payload updates the ACOG HUD readout (mag / zero / range).
   */
  set(kind: OpticKind, alpha: number, data?: OpticData): void {
    const a = clamp01(alpha);
    const key = `${kind}|${Math.round(a * 50)}|${data?.zoom ?? ''}|${data?.zero ?? ''}|${data?.range ?? ''}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.root.classList.toggle('optic-reddot', kind === 'reddot');
    this.root.classList.toggle('optic-acog', kind === 'acog');

    if (kind === 'none' || a <= 0.01) {
      this.root.classList.add('hidden');
      this.root.style.opacity = '0';
    } else {
      this.root.classList.remove('hidden');
      this.root.style.opacity = String(a);
    }

    if (data) this.applyData(data);
  }

  private applyData(d: OpticData): void {
    if (this.acogMag && d.zoom !== undefined) this.acogMag.textContent = `${d.zoom.toFixed(1)}×`;
    if (this.acogZero && d.zero !== undefined) this.acogZero.textContent = `ZERO ${d.zero}M`;
    if (this.acogRange) {
      this.acogRange.textContent =
        d.range === null || d.range === undefined ? '---' : String(Math.round(d.range));
    }
  }

  /** Per-frame idle life: a barely perceptible optic sway. */
  update(dt: number): void {
    this.t += dt;
    const x = Math.sin(this.t * 1.8) * 0.35;
    const y = Math.cos(this.t * 1.3) * 0.22;
    if (this.dotWrap) this.dotWrap.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
    if (this.acogReticle) this.acogReticle.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
  }
}
