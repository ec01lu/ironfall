import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Collider, CollisionWorld } from '../core/collision';
import { groundTextures } from '../core/textures';
import { mulberry32, smoothstep5, clamp01, lerp } from '../core/utils';
import { Heightfield, PLAY_RADIUS, ROADS, WATER_LEVEL, WORLD_HALF } from './heightfield';

const _c = new THREE.Color();

/* ------------------------------------------------------------------ */
/* Tunables                                                            */
/* ------------------------------------------------------------------ */

/** One terrain tile, in metres. */
const CHUNK = 400;
/** Props are merged into bigger tiles to keep draw calls low. */
const PROP_CHUNK = 800;
const VIEW_R = 1650;
/** Segments per side of a chunk at each LOD, near to far. */
const LOD_SEGS = [64, 32, 16];
const LOD_DIST = [560, 1080, Infinity];
/** Millisecond budget for streaming work per frame. */
const GEN_BUDGET_MS = 6;

const STEP = CHUNK / 64;

function lodFor(dist: number) {
  return dist < LOD_DIST[0] ? 0 : dist < LOD_DIST[1] ? 1 : 2;
}

function chunkKey(cx: number, cz: number) {
  return (cx + 64) * 256 + (cz + 64);
}

function propKey(px: number, pz: number) {
  return (px + 32) * 128 + (pz + 32);
}

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

function paint(g: THREE.BufferGeometry, color: THREE.Color) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Strip everything the merged prop material does not use. */
function normalize(g: THREE.BufferGeometry) {
  let geo = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'color') geo.deleteAttribute(name);
  }
  if (!geo.attributes.normal) geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------------------------------ */
/* Terrain                                                             */
/* ------------------------------------------------------------------ */

interface TerrainChunk {
  cx: number;
  cz: number;
  lod: number;
  mesh: THREE.Mesh | null;
  colliders: Collider[];
  lastSeen: number;
}

interface PropChunk {
  px: number;
  pz: number;
  mesh: THREE.Mesh | null;
  colliders: Collider[];
  lastSeen: number;
}

export class Terrain {
  readonly chunks = new Map<number, TerrainChunk>();
  readonly props = new Map<number, PropChunk>();
  private queue: { kind: 'terrain' | 'prop'; key: number; cx: number; cz: number; dist: number; lod: number }[] = [];
  private queued = new Set<number>();
  private material!: THREE.MeshStandardMaterial;
  private propMaterial!: THREE.MeshStandardMaterial;
  private water!: THREE.Mesh;
  private waterUniforms!: Record<string, THREE.IUniform>;
  private lastX = Infinity;
  private lastZ = Infinity;
  private frame = 0;

  constructor(private scene: THREE.Scene, private hf: Heightfield, private collision: CollisionWorld) {
    this.buildMaterials();
    this.buildWater();
    this.buildRoads();
    this.buildMesas();
    this.buildFarRing();
    this.update(new THREE.Vector3(0, 0, 0), true);
  }

  /* ------------------------------ materials ----------------------------- */

  private buildMaterials() {
    const tex = groundTextures();
    const map = tex.map.clone();
    map.repeat.set(60, 60);
    map.needsUpdate = true;
    const normal = tex.normal.clone();
    normal.repeat.set(88, 88);
    normal.needsUpdate = true;
    this.material = new THREE.MeshStandardMaterial({
      map,
      normalMap: normal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      vertexColors: true,
      color: 0xd8cbb8,
      roughness: 0.97,
      metalness: 0,
    });
    this.propMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.02,
      flatShading: true,
    });
  }

  /* -------------------------------- water ------------------------------- */

  private buildWater() {
    const geo = new THREE.PlaneGeometry(WORLD_HALF * 4, WORLD_HALF * 4, 48, 48);
    geo.rotateX(-Math.PI / 2);
    this.waterUniforms = {
      uTime: { value: 0 },
      uDeep: { value: new THREE.Color(0x123033) },
      uShallow: { value: new THREE.Color(0x2f6a63) },
      uSun: { value: new THREE.Color(0xffe3b0) },
      uSunDir: { value: new THREE.Vector3(0.58, 0.42, 0.52).normalize() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorld;
        varying float vWave;
        void main() {
          vec3 p = position;
          float w = sin(p.x * 0.035 + uTime * 0.7) * 0.16 + sin(p.z * 0.045 - uTime * 0.55) * 0.13;
          p.y += w;
          vWave = w;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uDeep, uShallow, uSun, uSunDir;
        varying vec3 vWorld;
        varying float vWave;
        void main() {
          vec3 view = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - clamp(view.y, 0.0, 1.0), 3.0);
          float ripple = sin(vWorld.x * 0.6 + uTime) * sin(vWorld.z * 0.5 - uTime * 0.8) * 0.5 + 0.5;
          vec3 col = mix(uDeep, uShallow, clamp(0.35 + ripple * 0.2 + vWave * 0.6, 0.0, 1.0));
          col = mix(col, uSun * 0.55, fres * 0.55);
          vec3 refl = reflect(-view, vec3(0.0, 1.0, 0.0));
          float spec = pow(max(dot(refl, uSunDir), 0.0), 90.0);
          col += uSun * spec * 0.5;
          gl_FragColor = vec4(col, 0.82);
        }
      `,
    });
    this.water = new THREE.Mesh(geo, mat);
    this.water.position.y = WATER_LEVEL;
    this.water.name = 'water';
    this.water.userData.noMerge = true;
    this.water.renderOrder = -1;
    this.scene.add(this.water);
  }

  /* -------------------------------- roads ------------------------------- */

  private buildRoads() {
    const tex = groundTextures().map.clone();
    tex.repeat.set(1, 1);
    tex.needsUpdate = true;
    const bedMat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0x9c7e58,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const rutMat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0x6b5439,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const beds: THREE.BufferGeometry[] = [];
    const ruts: THREE.BufferGeometry[] = [];
    for (const pts of ROADS) {
      const samples: THREE.Vector3[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const seg = Math.hypot(bx - ax, bz - az);
        const n = Math.max(2, Math.ceil(seg / 5));
        for (let j = 0; j < n; j++) {
          const t = j / n;
          const x = lerp(ax, bx, t), z = lerp(az, bz, t);
          samples.push(new THREE.Vector3(x, this.hf.height(x, z) + 0.05, z));
        }
      }
      const last = pts[pts.length - 1];
      samples.push(new THREE.Vector3(last[0], this.hf.height(last[0], last[1]) + 0.05, last[1]));

      beds.push(this.ribbon(samples, 6.2, 0.05));
      for (const offset of [-1.15, 1.15]) ruts.push(this.ribbon(samples, 0.55, 0.06, offset));
    }
    const bed = new THREE.Mesh(mergeGeometries(beds, false)!, bedMat);
    bed.receiveShadow = true;
    bed.name = 'road-bed';
    this.scene.add(bed);
    const rut = new THREE.Mesh(mergeGeometries(ruts, false)!, rutMat);
    rut.receiveShadow = true;
    rut.name = 'road-ruts';
    this.scene.add(rut);
    for (const g of [...beds, ...ruts]) g.dispose();
  }

  private ribbon(samples: THREE.Vector3[], width: number, lift: number, offset = 0) {
    const verts: number[] = [];
    const uvs: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const dx = next.x - prev.x, dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len;
      const cx = p.x + nx * offset, cz = p.z + nz * offset;
      verts.push(cx + nx * width / 2, p.y + lift, cz + nz * width / 2);
      verts.push(cx - nx * width / 2, p.y + lift, cz - nz * width / 2);
      uvs.push(0, i * 0.5, 1, i * 0.5);
      if (i > 0) {
        const a = (i - 1) * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  /* -------------------------------- mesas ------------------------------- */

  private buildMesas() {
    const rng = mulberry32(this.hf.seed ^ 0x51a7);
    const geos: THREE.BufferGeometry[] = [];
    const spots: [number, number, number][] = [];
    for (let i = 0; i < 14; i++) {
      const a = rng() * Math.PI * 2;
      const r = 260 + rng() * 1000;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.hf.height(x, z) < WATER_LEVEL + 6) continue;
      spots.push([x, z, 10 + rng() * 18]);
    }
    for (const [mx, mz, s] of spots) {
      const base = this.hf.height(mx, mz);
      const blobs = 4 + Math.floor(rng() * 3);
      for (let i = 0; i < blobs; i++) {
        const g = new THREE.IcosahedronGeometry(1, 1);
        const p = g.attributes.position as THREE.BufferAttribute;
        for (let j = 0; j < p.count; j++) {
          const d = 0.7 + rng() * 0.45;
          p.setXYZ(j, p.getX(j) * d, p.getY(j) * d, p.getZ(j) * d);
        }
        g.computeVertexNormals();
        const sx = s * (0.45 + rng() * 0.4), sy = s * (0.22 + rng() * 0.2), sz = s * (0.45 + rng() * 0.4);
        g.scale(sx, sy, sz);
        g.translate(mx + (rng() - 0.5) * s * 0.8, base + sy * 0.55 + rng() * s * 0.08, mz + (rng() - 0.5) * s * 0.8);
        paint(g, new THREE.Color().setHSL(0.07 + rng() * 0.03, 0.14 + rng() * 0.08, 0.36 + rng() * 0.12));
        geos.push(normalize(g) as THREE.BufferGeometry);
      }
      this.collision.addCyl(mx, mz, s * 0.85, base - 1, base + s * 0.7, 'stone', 'mesa');
    }
    if (!geos.length) return;
    const merged = mergeGeometries(geos, false)!;
    const mesa = new THREE.Mesh(merged, this.propMaterial);
    mesa.castShadow = true;
    mesa.receiveShadow = true;
    mesa.name = 'mesas';
    this.scene.add(mesa);
    for (const g of geos) g.dispose();
  }

  /* ----------------------------- far horizon ---------------------------- */

  private farHeight(x: number, z: number) {
    const d = Math.hypot(x, z);
    const ridge = this.hf.n4.ridged(x * 0.0012 + 3.1, z * 0.0012 - 7.4, 4);
    const coast = this.hf.coastRadius(x, z);
    return -10 + smoothstep5(coast, coast + 1800, d) * (90 + ridge * 260) + this.hf.n1.fbm(x * 0.0009, z * 0.0009, 3) * 40;
  }

  private buildFarRing() {
    const RING_SEG = 192;
    const rings = [
      { r: WORLD_HALF * 0.97, lift: 0 },
      { r: 2600, lift: 1 },
      { r: 4200, lift: 2 },
      { r: 7000, lift: 3 },
      { r: 11000, lift: 4 },
    ];
    const verts: number[] = [];
    const cols: number[] = [];
    const idx: number[] = [];
    const haze = new THREE.Color(0xb9a087);
    for (let ri = 0; ri < rings.length; ri++) {
      for (let i = 0; i <= RING_SEG; i++) {
        const a = (i / RING_SEG) * Math.PI * 2;
        const x = Math.cos(a) * rings[ri].r;
        const z = Math.sin(a) * rings[ri].r;
        let y: number;
        if (ri === 0) y = this.hf.height(x, z);
        else y = this.farHeight(x, z);
        if (ri === 1) y = Math.max(y, this.hf.height(x * 0.98, z * 0.98) + 4);
        verts.push(x, y, z);
        const fade = Math.min(1, ri / 3);
        _c.copy(haze).lerp(new THREE.Color(0x8f7c68), Math.max(0, 1 - fade));
        cols.push(_c.r, _c.g, _c.b);
        if (ri > 0 && i > 0) {
          const a0 = (ri - 1) * (RING_SEG + 1) + (i - 1);
          const a1 = (ri - 1) * (RING_SEG + 1) + i;
          const b0 = ri * (RING_SEG + 1) + (i - 1);
          const b1 = ri * (RING_SEG + 1) + i;
          idx.push(a0, b0, b1, a0, b1, a1);
        }
      }
    }
    const rgeo = new THREE.BufferGeometry();
    rgeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    rgeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    rgeo.setIndex(idx);
    rgeo.computeVertexNormals();
    const rmat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(rgeo, rmat);
    ring.name = 'far-mountains';
    this.scene.add(ring);
  }

  /* ------------------------------ streaming ----------------------------- */

  /** Call every frame with the player position; generation is time-budgeted. */
  update(pos: THREE.Vector3, force = false) {
    this.frame++;
    if (force || Math.abs(pos.x - this.lastX) > 48 || Math.abs(pos.z - this.lastZ) > 48) {
      this.lastX = pos.x;
      this.lastZ = pos.z;
      this.retarget(pos);
    }
    this.pump();
    if (this.waterUniforms) this.waterUniforms.uTime.value += 0.016;
  }

  private retarget(pos: THREE.Vector3) {
    const now = this.frame;
    const half = Math.ceil(VIEW_R / CHUNK);
    const pcx = Math.round(pos.x / CHUNK);
    const pcz = Math.round(pos.z / CHUNK);
    for (let cx = pcx - half; cx <= pcx + half; cx++) {
      for (let cz = pcz - half; cz <= pcz + half; cz++) {
        const x = cx * CHUNK;
        const z = cz * CHUNK;
        if (Math.abs(x) > WORLD_HALF + CHUNK || Math.abs(z) > WORLD_HALF + CHUNK) continue;
        const dist = Math.hypot(x - pos.x, z - pos.z);
        if (dist > VIEW_R) continue;
        const key = chunkKey(cx, cz);
        const existing = this.chunks.get(key);
        const lod = lodFor(dist);
        if (existing) {
          existing.lastSeen = now;
          if (existing.lod !== lod) this.enqueue('terrain', key, cx, cz, dist, lod);
        } else {
          this.enqueue('terrain', key, cx, cz, dist, lod);
        }
      }
    }

    const phalf = Math.ceil(VIEW_R / PROP_CHUNK);
    const ppx = Math.round(pos.x / PROP_CHUNK);
    const ppz = Math.round(pos.z / PROP_CHUNK);
    for (let px = ppx - phalf; px <= ppx + phalf; px++) {
      for (let pz = ppz - phalf; pz <= ppz + phalf; pz++) {
        const x = px * PROP_CHUNK;
        const z = pz * PROP_CHUNK;
        if (Math.abs(x) > WORLD_HALF + PROP_CHUNK || Math.abs(z) > WORLD_HALF + PROP_CHUNK) continue;
        if (Math.hypot(x - pos.x, z - pos.z) > VIEW_R + PROP_CHUNK) continue;
        const key = propKey(px, pz);
        const existing = this.props.get(key);
        if (existing) existing.lastSeen = now;
        else this.enqueue('prop', key, px, pz, Math.hypot(x - pos.x, z - pos.z), 0);
      }
    }

    // Unload what has not been seen for a while.
    for (const [key, c] of this.chunks) {
      if (now - c.lastSeen > 30) {
        if (c.mesh) {
          this.scene.remove(c.mesh);
          c.mesh.geometry.dispose();
        }
        for (const col of c.colliders) col.enabled = false;
        this.chunks.delete(key);
      }
    }
    for (const [key, p] of this.props) {
      if (now - p.lastSeen > 30) {
        if (p.mesh) {
          this.scene.remove(p.mesh);
          p.mesh.geometry.dispose();
        }
        for (const col of p.colliders) col.enabled = false;
        this.props.delete(key);
      }
    }
    // Nearest first.
    this.queue.sort((a, b) => b.dist - a.dist);
  }

  private enqueue(kind: 'terrain' | 'prop', key: number, cx: number, cz: number, dist: number, lod: number) {
    const qk = key * 4 + (kind === 'terrain' ? 0 : 1);
    if (this.queued.has(qk)) return;
    this.queued.add(qk);
    this.queue.push({ kind, key, cx, cz, dist, lod });
  }

  private pump() {
    const start = performance.now();
    while (this.queue.length && performance.now() - start < GEN_BUDGET_MS) {
      const job = this.queue.pop()!;
      this.queued.delete(job.key * 4 + (job.kind === 'terrain' ? 0 : 1));
      if (job.kind === 'terrain') this.buildChunk(job.cx, job.cz, job.lod);
      else this.buildPropChunk(job.cx, job.cz);
    }
  }

  /* ---------------------------- terrain chunks -------------------------- */

  private buildChunk(cx: number, cz: number, lod: number) {
    const key = chunkKey(cx, cz);
    const seg = LOD_SEGS[lod];
    const ox = cx * CHUNK;
    const oz = cz * CHUNK;
    const geo = new THREE.PlaneGeometry(CHUNK, CHUNK, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(ox, 0, oz);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const hf = this.hf;
    const size = seg + 1;
    const hgrid = new Float32Array(size * size);
    const step = CHUNK / seg;

    // One height sample per vertex, then slope from the grid: five cheap looks
    // instead of five noise evaluations.
    for (let i = 0; i < pos.count; i++) hgrid[i] = hf.height(pos.getX(i), pos.getZ(i));
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const k = j * size + i;
        const x = pos.getX(k);
        const z = pos.getZ(k);
        const h = hgrid[k];
        pos.setY(k, h);
        const hl = hgrid[j * size + Math.max(0, i - 1)];
        const hr = hgrid[j * size + Math.min(size - 1, i + 1)];
        const hd = hgrid[Math.max(0, j - 1) * size + i];
        const hu = hgrid[Math.min(size - 1, j + 1) * size + i];
        const nx = hl - hr, nz = hd - hu;
        const ny = 2 * step;
        const slope = 1 - ny / Math.hypot(nx, ny, nz);
        this.groundColor(x, z, h, slope, _c);
        colors[k * 3] = _c.r;
        colors[k * 3 + 1] = _c.g;
        colors[k * 3 + 2] = _c.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    mesh.name = 'terrain';
    mesh.userData.noMerge = true;
    this.scene.add(mesh);

    const existing = this.chunks.get(key);
    if (existing?.mesh) {
      this.scene.remove(existing.mesh);
      existing.mesh.geometry.dispose();
    }
    this.chunks.set(key, { cx, cz, lod, mesh, colliders: existing?.colliders ?? [], lastSeen: this.frame });
  }

  /** Ground vertex colour: sand, scrub, forest, rock, beach and sea bed. */
  private groundColor(x: number, z: number, h: number, slope: number, out: THREE.Color) {
    const hf = this.hf;
    const patch = hf.n2.fbm(x * 0.013 + 11, z * 0.013 - 5, 3);
    const grass = clamp01((patch * 0.85 + 0.42 - Math.abs(x) * 0.0002) * (1 - smoothstep5(0.3, 0.7, slope)));
    const rock = clamp01(smoothstep5(0.16, 0.42, slope));
    // Sand base with macro variation.
    let r = 1.0, g = 0.96, bl = 0.9;
    const macro = hf.n1.fbm(x * 0.007 + 4, z * 0.007 - 3, 3);
    const macro2 = hf.n3.fbm(x * 0.021 - 8, z * 0.021 + 6, 2);
    const shade = 0.82 + macro * 0.32 + macro2 * 0.08;
    r *= shade; g *= shade; bl *= shade;
    // Dry grass / olive scrub.
    if (grass > 0.05) {
      const gm = smoothstep5(0.08, 0.8, grass);
      r = r * (1 - gm) + 0.61 * gm;
      g = g * (1 - gm) + 0.63 * gm;
      bl = bl * (1 - gm) + 0.4 * gm;
    }
    // Exposed rock on slopes.
    if (rock > 0.02) {
      const rm = smoothstep5(0.02, 0.85, rock);
      r = r * (1 - rm) + 0.7 * rm;
      g = g * (1 - rm) + 0.66 * rm;
      bl = bl * (1 - rm) + 0.6 * rm;
    }
    // Gravel patches.
    const gravel = smoothstep5(0.56, 0.74, macro2 + macro * 0.2);
    if (gravel > 0) {
      r = r * (1 - gravel * 0.35) + 0.52 * gravel * 0.35;
      g = g * (1 - gravel * 0.35) + 0.49 * gravel * 0.35;
      bl = bl * (1 - gravel * 0.35) + 0.42 * gravel * 0.35;
    }
    // Damp ground near water, then the beach, then the sea bed.
    const wet = 1 - smoothstep5(WATER_LEVEL + 1, WATER_LEVEL + 9, h);
    if (wet > 0) {
      r = lerp(r, 0.72, wet * 0.4);
      g = lerp(g, 0.68, wet * 0.4);
      bl = lerp(bl, 0.52, wet * 0.4);
    }
    if (h < WATER_LEVEL + 0.6) {
      const under = smoothstep5(WATER_LEVEL + 0.6, WATER_LEVEL - 3, h);
      r = lerp(r, 0.34, under);
      g = lerp(g, 0.36, under);
      bl = lerp(bl, 0.31, under);
    }
    out.setRGB(r, g, bl);
  }

  /* ------------------------------ prop chunks --------------------------- */

  private buildPropChunk(px: number, pz: number) {
    const key = propKey(px, pz);
    const rng = mulberry32((this.hf.seed ^ (px * 73856093) ^ (pz * 19349663)) >>> 0);
    const ox = px * PROP_CHUNK;
    const oz = pz * PROP_CHUNK;
    const geos: THREE.BufferGeometry[] = [];
    const colliders: Collider[] = [];
    const cell = 20;
    const n = Math.floor(PROP_CHUNK / cell);
    const hf = this.hf;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = ox + (i + rng()) * cell;
        const z = oz + (j + rng()) * cell;
        if (Math.abs(x) > WORLD_HALF || Math.abs(z) > WORLD_HALF) continue;
        const h = hf.height(x, z);
        if (h < WATER_LEVEL + 0.5) continue;
        const roll = rng();
        // Most cells are empty; only pay for slope and patch where something
        // can actually grow.
        if (roll > 0.62) continue;
        const patch = hf.n2.fbm(x * 0.013 + 11, z * 0.013 - 5, 2);
        const slope = hf.slope(x, z);
        // Beach is bare; grassy flats grow trees; slopes grow rock.
        const beach = 1 - smoothstep5(WATER_LEVEL + 1, WATER_LEVEL + 5, h);
        const treeChance = clamp01((patch + 0.35) * 0.55) * (1 - slope * 1.6) * (1 - beach) * 0.22;
        const rockChance = clamp01(slope * 2.2 + 0.06) * 0.3;
        const bushChance = clamp01(0.25 + patch * 0.4) * (1 - beach) * 0.35;
        if (roll < treeChance) {
          geos.push(this.treeGeo(rng, x, h, z));
          colliders.push(this.collision.addCyl(x, z, 0.32, h, h + 4.2, 'wood', 'tree'));
        } else if (roll < treeChance + rockChance) {
          const s = 0.5 + Math.pow(rng(), 2.0) * 2.6;
          geos.push(this.rockGeo(rng, x, h, z, s));
          if (s > 0.9) colliders.push(this.collision.addCyl(x, z, s * 0.72, h - 0.4, h + s * 0.62, 'stone', 'rock'));
        } else if (roll < treeChance + rockChance + bushChance) {
          geos.push(this.bushGeo(rng, x, h, z));
        } else if (roll < treeChance + rockChance + bushChance + 0.08) {
          geos.push(this.pebbleGeo(rng, x, h, z));
        }
      }
    }
    for (const c of colliders) c.enabled = false;

    let mesh: THREE.Mesh | null = null;
    if (geos.length) {
      const merged = mergeGeometries(geos, false)!;
      mesh = new THREE.Mesh(merged, this.propMaterial);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'props';
      mesh.userData.noMerge = true;
      this.scene.add(mesh);
      for (const g of geos) g.dispose();
    }

    const existing = this.props.get(key);
    const allColliders = colliders;
    for (const c of allColliders) c.enabled = true;
    if (existing) {
      if (existing.mesh) {
        this.scene.remove(existing.mesh);
        existing.mesh.geometry.dispose();
      }
      for (const c of existing.colliders) c.enabled = false;
    }
    this.props.set(key, { px, pz, mesh, colliders: allColliders, lastSeen: this.frame });
  }

  private treeGeo(rng: () => number, x: number, h: number, z: number) {
    const s = 0.7 + rng() * 0.8;
    const trunk = new THREE.CylinderGeometry(0.12 * s, 0.24 * s, 3.2 * s, 5);
    trunk.translate(0, 1.6 * s, 0);
    paint(trunk, new THREE.Color().setHSL(0.08, 0.28, 0.22 + rng() * 0.06));
    const parts: THREE.BufferGeometry[] = [trunk];
    const blobs = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < blobs; i++) {
      const g = new THREE.IcosahedronGeometry(1, 0);
      g.scale(1.2 * s, 0.55 * s, 1.1 * s);
      g.translate((rng() - 0.5) * 0.9, (2.6 + i * 0.55 + rng() * 0.3) * s, (rng() - 0.5) * 0.9);
      paint(g, new THREE.Color().setHSL(0.22 + rng() * 0.06, 0.24 + rng() * 0.1, 0.24 + rng() * 0.08));
      parts.push(g);
    }
    const merged = mergeGeometries(parts.map(normalize), false)!;
    for (const p of parts) p.dispose();
    merged.translate(x, h, z);
    return merged;
  }

  private rockGeo(rng: () => number, x: number, h: number, z: number, s: number) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const d = 0.72 + rng() * 0.42;
      p.setXYZ(i, p.getX(i) * d, p.getY(i) * d * 0.72, p.getZ(i) * d);
    }
    g.computeVertexNormals();
    g.scale(s * (0.8 + rng() * 0.5), s, s * (0.8 + rng() * 0.5));
    g.rotateY(rng() * Math.PI * 2);
    paint(g, new THREE.Color().setHSL(0.09, 0.08 + rng() * 0.06, 0.36 + rng() * 0.16));
    const geo = normalize(g);
    geo.translate(x, h + s * 0.18, z);
    return geo;
  }

  private bushGeo(rng: () => number, x: number, h: number, z: number) {
    const s = 0.25 + rng() * 0.5;
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(s * (1 + rng() * 0.6), s * 0.6, s * (1 + rng() * 0.6));
    paint(g, new THREE.Color().setHSL(0.14 + rng() * 0.05, 0.16 + rng() * 0.1, 0.28 + rng() * 0.1));
    const geo = normalize(g);
    geo.translate(x, h + s * 0.2, z);
    return geo;
  }

  private pebbleGeo(rng: () => number, x: number, h: number, z: number) {
    const s = 0.06 + rng() * 0.16;
    const g = new THREE.TetrahedronGeometry(s, 0);
    paint(g, new THREE.Color().setHSL(0.09, 0.06, 0.36 + rng() * 0.14));
    const geo = normalize(g);
    geo.translate(x, h + 0.02, z);
    return geo;
  }
}

/**
 * Build the streamed world. Returns the streamer; the game keeps it and feeds
 * it the player position every frame.
 */
export function buildTerrain(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld) {
  return new Terrain(scene, hf, collision);
}

/** Exported so other systems can match the world's play boundary. */
export { PLAY_RADIUS };
