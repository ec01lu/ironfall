import * as THREE from 'three';
import { clamp01, lerp } from './utils';

const cache = new Map<string, THREE.Texture>();

function canvas(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function hash(x: number, y: number, per: number) {
  let xi = ((x % per) + per) % per;
  let yi = ((y % per) + per) % per;
  let h = Math.imul(xi | 0, 374761393) + Math.imul(yi | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function pnoise(x: number, y: number, per: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, per), b = hash(xi + 1, yi, per);
  const c = hash(xi, yi + 1, per), d = hash(xi + 1, yi + 1, per);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

/** Tileable fbm over [0,1) UV space. */
function tileFbm(u: number, v: number, oct = 5, base = 8, gain = 0.55) {
  let sum = 0, amp = 1, norm = 0, per = base;
  for (let i = 0; i < oct; i++) {
    sum += pnoise(u * per, v * per, per) * amp;
    norm += amp;
    amp *= gain;
    per *= 2;
  }
  return sum / norm;
}

function normalFromHeight(height: HTMLCanvasElement, strength = 2.2) {
  const w = height.width, h = height.height;
  const src = height.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = canvas(w, h);
  const ctx = out.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const at = (x: number, y: number) => {
    x = (x + w) % w;
    y = (y + h) % h;
    return src[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const nx = -dx, ny = -dy, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * w + x) * 4;
      img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function tex(c: HTMLCanvasElement, srgb = true, repeat = 1) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/* ------------------------------------------------------------------ */
/* Ground                                                              */
/* ------------------------------------------------------------------ */

export function groundTextures() {
  if (cache.has('ground')) {
    return { map: cache.get('ground')!, normal: cache.get('groundN')! };
  }
  const S = 1024;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const hc = canvas(S);
  const hctx = hc.getContext('2d')!;
  const himg = hctx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const n = tileFbm(u, v, 6, 6);
      const fine = tileFbm(u + 0.37, v + 0.11, 4, 48, 0.5);
      const rippleN = tileFbm(u * 1.0, v * 1.0, 3, 3);
      const ripple = Math.sin((v * 90 + rippleN * 14 + n * 4) * Math.PI) * 0.5 + 0.5;
      let sand = 0.62 + n * 0.2 + fine * 0.1;
      sand -= ripple * 0.028;
      let r = 196 * sand, g = 168 * sand, b = 129 * sand;
      // pebbles / gravel
      const pebble = tileFbm(u + 0.71, v + 0.53, 3, 220, 0.5);
      if (pebble > 0.72) {
        const dark = 0.55 + (pebble - 0.72) * 0.9;
        r *= dark; g *= dark; b *= dark * 0.98;
      }
      // sparse dry grass speckle
      const speck = tileFbm(u + 0.13, v + 0.91, 2, 150, 0.5);
      if (speck > 0.78) {
        r = r * 0.86 + 26;
        g = g * 0.92 + 18;
        b *= 0.7;
      }
      const i = (y * S + x) * 4;
      img.data[i] = clamp01(r / 255) * 255;
      img.data[i + 1] = clamp01(g / 255) * 255;
      img.data[i + 2] = clamp01(b / 255) * 255;
      img.data[i + 3] = 255;
      const hgt = clamp01(n * 0.55 + fine * 0.3 + ripple * 0.06 + (pebble > 0.72 ? 0.22 : 0));
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = hgt * 255;
      himg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  hctx.putImageData(himg, 0, 0);
  const map = tex(c);
  const normal = tex(normalFromHeight(hc, 2.6), false);
  cache.set('ground', map);
  cache.set('groundN', normal);
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* Concrete                                                            */
/* ------------------------------------------------------------------ */

export function concreteTexture(dark = false) {
  const key = dark ? 'concreteD' : 'concrete';
  if (cache.has(key)) return cache.get(key)!;
  const S = 512;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const n = tileFbm(u, v, 5, 8);
      const fine = tileFbm(u + 0.4, v + 0.2, 4, 90);
      let base = (dark ? 0.34 : 0.52) + n * 0.13 + fine * 0.06;
      const stain = tileFbm(u + 0.2, v + 0.7, 3, 3);
      base -= Math.max(0, stain - 0.55) * 0.35;
      const crack = Math.abs(tileFbm(u + 0.8, v + 0.1, 4, 5) - 0.5);
      if (crack < 0.012) base *= 0.55;
      const i = (y * S + x) * 4;
      img.data[i] = base * 246;
      img.data[i + 1] = base * 240;
      img.data[i + 2] = base * 226;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = tex(c);
  cache.set(key, t);
  return t;
}

/* ------------------------------------------------------------------ */
/* Corrugated / rusty metal                                            */
/* ------------------------------------------------------------------ */

export function metalTextures(variant: 'tan' | 'rust' | 'green' = 'tan') {
  const key = `metal-${variant}`;
  if (cache.has(key)) return { map: cache.get(key)!, normal: cache.get(key + 'N')! };
  const S = 512;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  const hc = canvas(S);
  const hctx = hc.getContext('2d')!;
  const himg = hctx.createImageData(S, S);
  const base = variant === 'tan' ? [176, 156, 116] : variant === 'green' ? [86, 100, 74] : [124, 78, 55];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const rib = Math.sin(u * Math.PI * 32) * 0.5 + 0.5;
      const rust = tileFbm(u + 0.3, v + 0.6, 4, 5);
      const chip = tileFbm(u + 0.9, v + 0.12, 3, 24);
      let rustMix = clamp01((rust - 0.48) * 2.4);
      rustMix *= 0.55 + rib * 0.3;
      if (chip > 0.76) rustMix = Math.max(rustMix, 0.7);
      const shade = 0.74 + rib * 0.26;
      let r = lerp(base[0] * shade, 122, rustMix);
      let g = lerp(base[1] * shade, 70, rustMix);
      let b = lerp(base[2] * shade, 42, rustMix);
      // streaks
      const streak = tileFbm(u * 1.0 + 0.2, v * 0.12, 3, 40);
      if (streak > 0.68) { r *= 0.86; g *= 0.84; b *= 0.8; }
      const i = (y * S + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
      const hgt = rib * 0.85 + rust * 0.12;
      himg.data[i] = himg.data[i + 1] = himg.data[i + 2] = hgt * 255;
      himg.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  hctx.putImageData(himg, 0, 0);
  const map = tex(c);
  const normal = tex(normalFromHeight(hc, 3), false);
  cache.set(key, map);
  cache.set(key + 'N', normal);
  return { map, normal };
}

/* ------------------------------------------------------------------ */
/* Wood, burlap, camo                                                  */
/* ------------------------------------------------------------------ */

export function woodTexture() {
  if (cache.has('wood')) return cache.get('wood')!;
  const S = 512;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const plank = Math.floor(v * 8);
      const n = tileFbm(u * 2.9, v * 2.9, 4, 10);
      const grain = Math.sin((v * 120 + n * 18 + plank * 4.3) * Math.PI) * 0.5 + 0.5;
      const tone = 0.62 + n * 0.22 + grain * 0.1 + (plank % 3) * 0.025;
      const gap = Math.abs((v * 8) % 1 - 0.02) < 0.02 ? 0.55 : 1;
      const i = (y * S + x) * 4;
      img.data[i] = 116 * tone * gap;
      img.data[i + 1] = 82 * tone * gap;
      img.data[i + 2] = 52 * tone * gap;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = tex(c);
  cache.set('wood', t);
  return t;
}

export function burlapTexture() {
  if (cache.has('burlap')) return cache.get('burlap')!;
  const S = 256;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      const weave = (Math.sin(u * 260) * Math.sin(v * 260)) * 0.5 + 0.5;
      const n = tileFbm(u, v, 4, 12);
      const tone = 0.55 + n * 0.22 + weave * 0.14;
      const i = (y * S + x) * 4;
      img.data[i] = 148 * tone;
      img.data[i + 1] = 128 * tone;
      img.data[i + 2] = 92 * tone;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = tex(c);
  cache.set('burlap', t);
  return t;
}

/* ------------------------------------------------------------------ */
/* Signage                                                             */
/* ------------------------------------------------------------------ */

export function signTexture(lines: string[], opts: { bg?: string; fg?: string; hazard?: boolean; w?: number; h?: number } = {}) {
  const key = 'sign:' + lines.join('|') + JSON.stringify(opts);
  if (cache.has(key)) return cache.get(key)!;
  const W = opts.w ?? 512, H = opts.h ?? 256;
  const c = canvas(W, H);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = opts.bg ?? '#c9b184';
  ctx.fillRect(0, 0, W, H);
  if (opts.hazard) {
    ctx.save();
    ctx.strokeStyle = '#17150f';
    ctx.lineWidth = 26;
    for (let i = -H; i < W + H; i += 76) {
      ctx.beginPath();
      ctx.moveTo(i, H);
      ctx.lineTo(i + H, 0);
      ctx.stroke();
    }
    ctx.restore();
  }
  // grime
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(40,32,20,0.06)');
  g.addColorStop(1, 'rgba(40,32,20,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = opts.fg ?? '#20180f';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const size = Math.min(H / (lines.length + 0.6), W / 10);
  lines.forEach((line, i) => {
    ctx.font = `700 ${size}px "Barlow Condensed", sans-serif`;
    ctx.fillText(line, W / 2, H / 2 + (i - (lines.length - 1) / 2) * size * 1.05);
  });
  const t = tex(c);
  cache.set(key, t);
  return t;
}

/* ------------------------------------------------------------------ */
/* Sprites & decals                                                    */
/* ------------------------------------------------------------------ */

export function spriteTexture(kind: 'muzzle' | 'glow' | 'smoke' | 'spark' | 'dust' | 'blood' | 'hole' | 'grass' | 'flame') {
  const key = 'spr:' + kind;
  if (cache.has(key)) return cache.get(key)!;
  const S = kind === 'hole' ? 128 : kind === 'grass' ? 128 : 256;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);
  const cx = S / 2, cy = S / 2;
  if (kind === 'muzzle') {
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, S / 2);
    grad.addColorStop(0, 'rgba(255,255,235,1)');
    grad.addColorStop(0.18, 'rgba(255,224,150,0.95)');
    grad.addColorStop(0.45, 'rgba(255,150,50,0.35)');
    grad.addColorStop(1, 'rgba(255,110,20,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    // a few spikes
    ctx.strokeStyle = 'rgba(255,220,150,0.9)';
    ctx.lineWidth = 5;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * S * 0.34, cy + Math.sin(a) * S * 0.34);
      ctx.stroke();
    }
  } else if (kind === 'glow') {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, S / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.25, 'rgba(255,240,200,0.55)');
    grad.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
  } else if (kind === 'smoke' || kind === 'dust') {
    for (let i = 0; i < 26; i++) {
      const x = cx + (Math.random() - 0.5) * S * 0.6;
      const y = cy + (Math.random() - 0.5) * S * 0.6;
      const r = S * (0.09 + Math.random() * 0.16);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const tone = kind === 'dust' ? 198 : 150;
      g.addColorStop(0, `rgba(${tone},${tone - 8},${tone - 20},0.22)`);
      g.addColorStop(1, `rgba(${tone},${tone - 8},${tone - 20},0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'spark') {
    const grad = ctx.createLinearGradient(cx, 0, cx, S);
    grad.addColorStop(0, 'rgba(255,255,220,0)');
    grad.addColorStop(0.45, 'rgba(255,230,160,1)');
    grad.addColorStop(1, 'rgba(255,120,20,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 5, 0, 10, S);
  } else if (kind === 'blood') {
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * S * 0.28;
      const r = S * (0.05 + Math.random() * 0.14);
      ctx.fillStyle = `rgba(${80 + Math.random() * 30},${8 + Math.random() * 8},${8},${0.5 + Math.random() * 0.3})`;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'hole') {
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, S * 0.42);
    grad.addColorStop(0, 'rgba(10,8,6,1)');
    grad.addColorStop(0.35, 'rgba(24,20,15,0.95)');
    grad.addColorStop(0.6, 'rgba(50,42,32,0.5)');
    grad.addColorStop(1, 'rgba(60,52,40,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
    ctx.strokeStyle = 'rgba(30,24,18,0.5)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2;
      const len = S * (0.18 + Math.random() * 0.2);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      ctx.stroke();
    }
  } else if (kind === 'flame') {
    const grad = ctx.createRadialGradient(cx, cy + 20, 2, cx, cy, S * 0.42);
    grad.addColorStop(0, 'rgba(255,240,190,1)');
    grad.addColorStop(0.3, 'rgba(255,170,60,0.9)');
    grad.addColorStop(0.72, 'rgba(230,80,20,0.45)');
    grad.addColorStop(1, 'rgba(120,30,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);
  } else if (kind === 'grass') {
    ctx.clearRect(0, 0, S, S);
    for (let i = 0; i < 26; i++) {
      const x = cx + (Math.random() - 0.5) * S * 0.8;
      const h = S * (0.25 + Math.random() * 0.55);
      const lean = (Math.random() - 0.5) * 24;
      const shade = 70 + Math.random() * 50;
      ctx.strokeStyle = `rgba(${shade + 18},${shade + 20},${shade - 22},${0.7 + Math.random() * 0.3})`;
      ctx.lineWidth = 2 + Math.random() * 2;
      ctx.beginPath();
      ctx.moveTo(x, S);
      ctx.quadraticCurveTo(x + lean * 0.4, S - h * 0.6, x + lean, S - h);
      ctx.stroke();
    }
  }
  const t = tex(c);
  cache.set(key, t);
  return t;
}

export function radialShadowTexture() {
  if (cache.has('shadow')) return cache.get('shadow')!;
  const S = 256;
  const c = canvas(S);
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.55)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.28)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  const t = tex(c);
  cache.set('shadow', t);
  return t;
}
