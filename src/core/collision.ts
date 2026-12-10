import * as THREE from 'three';

export type Surface = 'sand' | 'concrete' | 'metal' | 'wood' | 'dirt' | 'glass' | 'stone';

export interface BoxCollider {
  kind: 'box';
  x: number;
  z: number;
  hx: number;
  hz: number;
  y0: number;
  y1: number;
  mat: Surface;
  tag?: string;
  enabled: boolean;
  /** Internal: last spatial query that visited this collider (dedupe stamp). */
  q?: number;
}

export interface CylCollider {
  kind: 'cyl';
  x: number;
  z: number;
  r: number;
  y0: number;
  y1: number;
  mat: Surface;
  tag?: string;
  enabled: boolean;
  /** Internal: last spatial query that visited this collider (dedupe stamp). */
  q?: number;
}

export type Collider = BoxCollider | CylCollider;

export interface RayHit {
  dist: number;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  mat: Surface;
  tag?: string;
  collider: Collider;
}

const CELL = 16;
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();

export class CollisionWorld {
  colliders: Collider[] = [];
  private grid = new Map<number, Collider[]>();
  /** Monotonic query stamp for dedupe without per-query Sets. */
  private qid = 0;
  /** Scratch result lists: queries run one at a time, never nested. */
  private scratchA: Collider[] = [];
  private scratchB: Collider[] = [];
  private seen = new Set<Collider>();
  private hit: RayHit = {
    dist: Infinity,
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    mat: 'sand',
    collider: null as unknown as Collider,
  };

  private key(cx: number, cz: number) {
    return (cx + 512) * 4096 + (cz + 512);
  }

  private insert(c: Collider) {
    this.colliders.push(c);
    let minX: number, maxX: number, minZ: number, maxZ: number;
    if (c.kind === 'box') {
      minX = c.x - c.hx; maxX = c.x + c.hx;
      minZ = c.z - c.hz; maxZ = c.z + c.hz;
    } else {
      minX = c.x - c.r; maxX = c.x + c.r;
      minZ = c.z - c.r; maxZ = c.z + c.r;
    }
    const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL);
    const z0 = Math.floor(minZ / CELL), z1 = Math.floor(maxZ / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = this.key(cx, cz);
        let arr = this.grid.get(k);
        if (!arr) this.grid.set(k, (arr = []));
        arr.push(c);
      }
    }
  }

  addBox(x: number, z: number, hx: number, hz: number, y0: number, y1: number, mat: Surface, tag?: string) {
    const c: BoxCollider = { kind: 'box', x, z, hx, hz, y0, y1, mat, tag, enabled: true };
    this.insert(c);
    return c;
  }

  addCyl(x: number, z: number, r: number, y0: number, y1: number, mat: Surface, tag?: string) {
    const c: CylCollider = { kind: 'cyl', x, z, r, y0, y1, mat, tag, enabled: true };
    this.insert(c);
    return c;
  }

  /**
   * Colliders near a point. Pass `out` to reuse a caller-owned array and avoid
   * a per-call allocation; the default returns a fresh list.
   */
  near(x: number, z: number, radius: number, out: Collider[] = []): Collider[] {
    out.length = 0;
    const q = ++this.qid;
    const x0 = Math.floor((x - radius) / CELL), x1 = Math.floor((x + radius) / CELL);
    const z0 = Math.floor((z - radius) / CELL), z1 = Math.floor((z + radius) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.grid.get(this.key(cx, cz));
        if (!arr) continue;
        for (const c of arr) {
          if (!c.enabled || c.q === q) continue;
          c.q = q;
          out.push(c);
        }
      }
    }
    return out;
  }

  /**
   * Height of the highest solid top under the player's footprint that can be
   * stepped onto. Returns -Infinity when there is none.
   */
  supportHeight(x: number, z: number, feetY: number, step: number): number {
    let best = -Infinity;
    const near = this.near(x, z, 4, this.scratchA);
    for (const c of near) {
      if (c.y1 > feetY + step + 0.001 || c.y1 <= feetY - 1.6) continue;
      if (c.kind === 'box') {
        if (Math.abs(x - c.x) < c.hx + 0.3 && Math.abs(z - c.z) < c.hz + 0.3) best = Math.max(best, c.y1);
      } else {
        const dx = x - c.x, dz = z - c.z;
        if (dx * dx + dz * dz < (c.r + 0.3) * (c.r + 0.3)) best = Math.max(best, c.y1);
      }
    }
    return best;
  }

  /** Push a vertical capsule out of all solid geometry. Mutates pos and vel. */
  resolve(pos: THREE.Vector3, radius: number, height: number, vel: THREE.Vector3, step = 0.5) {
    const near = this.near(pos.x, pos.z, radius + 3, this.scratchB);
    for (let iter = 0; iter < 2; iter++) {
      for (const c of near) {
        if (!c.enabled) continue;
        if (pos.y + height <= c.y0 + 0.02) continue;
        if (pos.y >= c.y1 - 0.02) continue;
        // Low enough to step on: let the support solver raise the player.
        if (pos.y + step >= c.y1) continue;
        if (c.kind === 'box') {
          const cx = Math.max(c.x - c.hx, Math.min(pos.x, c.x + c.hx));
          const cz = Math.max(c.z - c.hz, Math.min(pos.z, c.z + c.hz));
          let dx = pos.x - cx, dz = pos.z - cz;
          let d2 = dx * dx + dz * dz;
          if (d2 >= radius * radius) continue;
          if (d2 < 1e-8) {
            // Centre inside the box: push toward nearest face.
            const px = c.hx + radius - Math.abs(pos.x - c.x);
            const pz = c.hz + radius - Math.abs(pos.z - c.z);
            if (px < pz) {
              dx = Math.sign(pos.x - c.x) || 1;
              dz = 0;
              pos.x = c.x + dx * (c.hx + radius);
              vel.x = 0;
            } else {
              dx = 0;
              dz = Math.sign(pos.z - c.z) || 1;
              pos.z = c.z + dz * (c.hz + radius);
              vel.z = 0;
            }
            continue;
          }
          const d = Math.sqrt(d2);
          const nx = dx / d, nz = dz / d;
          const push = radius - d;
          pos.x += nx * push;
          pos.z += nz * push;
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) {
            vel.x -= nx * vn;
            vel.z -= nz * vn;
          }
        } else {
          let dx = pos.x - c.x, dz = pos.z - c.z;
          let d2 = dx * dx + dz * dz;
          const rr = c.r + radius;
          if (d2 >= rr * rr) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-5) {
            dx = 1; dz = 0; d = 1;
          }
          const nx = dx / d, nz = dz / d;
          const push = rr - d;
          pos.x += nx * push;
          pos.z += nz * push;
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) {
            vel.x -= nx * vn;
            vel.z -= nz * vn;
          }
        }
      }
    }
  }

  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
    let best: RayHit | null = null;
    let bestDist = maxDist;
    // Broad phase: step along the ray and gather cells.
    const seen = this.seen;
    seen.clear();
    const stepLen = CELL * 0.7;
    const steps = Math.ceil(maxDist / stepLen);
    for (let s = 0; s <= steps; s++) {
      const t = Math.min(maxDist, s * stepLen);
      const px = origin.x + dir.x * t, pz = origin.z + dir.z * t;
      const cellColliders = this.grid.get(this.key(Math.floor(px / CELL), Math.floor(pz / CELL)));
      if (!cellColliders) continue;
      for (const c of cellColliders) {
        if (!c.enabled || seen.has(c)) continue;
        seen.add(c);
        if (this.intersect(c, origin, dir, bestDist)) {
          const h = this.hit;
          bestDist = h.dist;
          best = {
            dist: h.dist,
            point: h.point.clone(),
            normal: h.normal.clone(),
            mat: h.mat,
            tag: h.tag,
            collider: h.collider,
          };
        }
      }
    }
    return best;
  }

  /** Nearest hit of one collider along the ray; fills `this.hit`. */
  private intersect(c: Collider, o: THREE.Vector3, d: THREE.Vector3, maxDist: number): boolean {
    const hit = this.hit;
    if (c.kind === 'box') {
      let tmin = 0, tmax = maxDist;
      let nAxis = 0, nSign = 0;
      // X
      const bounds = [
        [c.x - c.hx, c.x + c.hx, o.x, d.x, 0],
        [c.y0, c.y1, o.y, d.y, 1],
        [c.z - c.hz, c.z + c.hz, o.z, d.z, 2],
      ] as const;
      for (const [lo, hi, oo, dd, axis] of bounds) {
        if (Math.abs(dd) < 1e-9) {
          if (oo < lo || oo > hi) return false;
          continue;
        }
        let t1 = (lo - oo) / dd;
        let t2 = (hi - oo) / dd;
        let sgn = -1;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; sgn = 1; }
        if (t1 > tmin) { tmin = t1; nAxis = axis; nSign = sgn; }
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return false;
      }
      if (tmin <= 0.0001 || tmin > maxDist) return false;
      hit.dist = tmin;
      hit.point.copy(o).addScaledVector(d, tmin);
      hit.normal.set(0, 0, 0);
      if (nAxis === 0) hit.normal.x = nSign;
      else if (nAxis === 1) hit.normal.y = nSign;
      else hit.normal.z = nSign;
      hit.mat = c.mat;
      hit.tag = c.tag;
      hit.collider = c;
      return true;
    }
    // Cylinder
    const ox = o.x - c.x, oz = o.z - c.z;
    const a = d.x * d.x + d.z * d.z;
    const b = 2 * (ox * d.x + oz * d.z);
    const cc = ox * ox + oz * oz - c.r * c.r;
    let found = false;
    if (a > 1e-9) {
      const disc = b * b - 4 * a * cc;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t = (-b - sq) / (2 * a);
        if (t > 0.0001 && t < maxDist) {
          const y = o.y + d.y * t;
          if (y >= c.y0 && y <= c.y1) {
            found = true;
            hit.dist = t;
            hit.point.copy(o).addScaledVector(d, t);
            hit.normal.set(hit.point.x - c.x, 0, hit.point.z - c.z).normalize();
            hit.mat = c.mat;
            hit.tag = c.tag;
            hit.collider = c;
          }
        }
      }
    }
    // Caps
    if (Math.abs(d.y) > 1e-9) {
      for (const capY of [c.y0, c.y1]) {
        const t = (capY - o.y) / d.y;
        if (t <= 0.0001 || t >= maxDist) continue;
        const px = o.x + d.x * t, pz = o.z + d.z * t;
        const dx = px - c.x, dz = pz - c.z;
        if (dx * dx + dz * dz <= c.r * c.r) {
          if (!found || t < hit.dist) {
            found = true;
            hit.dist = t;
            hit.point.copy(o).addScaledVector(d, t);
            hit.normal.set(0, capY === c.y0 ? -1 : 1, 0);
            hit.mat = c.mat;
            hit.tag = c.tag;
            hit.collider = c;
          }
        }
      }
    }
    return found;
  }

  segmentBlocked(a: THREE.Vector3, b: THREE.Vector3, ignoreTag?: string) {
    _v.subVectors(b, a);
    const len = _v.length();
    if (len < 0.001) return false;
    _v.divideScalar(len);
    const hit = this.raycast(a, _v, len - 0.05);
    return !!hit && (!ignoreTag || hit.tag !== ignoreTag);
  }
}
