/**
 * Streaming low-poly terrain renderer.
 *
 * The world is huge but only a ring of 128 m chunks around the camera exists at
 * any moment. Each chunk is built at one of four LODs and merged into a single
 * mesh per LOD, so a whole island costs a handful of draw calls, not hundreds.
 * Props are pooled instanced meshes and only live in the near ring.
 *
 * The streamer drives itself from the water plane's onBeforeRender hook (the
 * water is always visible), so the game loop needs no extra wiring.
 */
import * as THREE from 'three';
import { groundTextures } from '../../core/textures';
import { clamp01, lerp, mulberry32 } from '../../core/utils';
import type { CollisionWorld } from '../../core/collision';
import { Heightfield, LOCATIONS, PLAY_RADIUS, ROAD, WORLD_HALF } from '../heightfield';
import { ChunkTracker } from './chunks';
import { CHUNK_SIZE, LOD_SEGMENTS, VIEW_CHUNKS, WATER_LEVEL } from './config';
import { PropScatter } from './props';
import { BIOME_PALETTE } from './biomes';
import type { BiomeId } from '../api';
import { findMonumentSites } from './sites';
import { PALETTE, TERRAIN_TINT, rgb01 } from '../../style/palette';
import type { ChunkInfo } from '../api';

interface ChunkGeom {
  cx: number;
  cz: number;
  lod: number;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  verts: number;
  tris: number;
}

const _p = new THREE.Vector3();

function clamp255(v: number) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export class TerrainStreamer {
  readonly group = new THREE.Group();
  readonly props: PropScatter;
  private tracker: ChunkTracker;
  private geoms = new Map<string, ChunkGeom>();
  private lodMeshes: (THREE.Mesh | null)[] = [null, null, null, null];
  private lodDirty = [true, true, true, true];
  private material: THREE.MeshStandardMaterial;
  private water: THREE.Mesh;
  private pending = new THREE.Vector3(Infinity, 0, Infinity);
  private lastStream = new THREE.Vector3(Infinity, 0, Infinity);
  private raf = 0;
  private buildQueue: ChunkInfo[] = [];
  private hf: Heightfield;

  constructor(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld) {
    this.hf = hf;
    this.tracker = new ChunkTracker(CHUNK_SIZE, VIEW_CHUNKS);
    this.props = new PropScatter(hf, collision, hf.seed);
    this.group.name = 'terrain-stream';
    scene.add(this.group);
    this.group.add(this.props.group);

    const tex = groundTextures();
    const map = tex.map.clone();
    map.repeat.set(1, 1);
    map.needsUpdate = true;
    const normal = tex.normal.clone();
    normal.repeat.set(1, 1);
    normal.needsUpdate = true;
    this.material = new THREE.MeshStandardMaterial({
      map,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      vertexColors: true,
      color: 0xffffff,
      roughness: 0.97,
      metalness: 0,
      side: THREE.DoubleSide,
    });

    // Ocean: one big plane at sea level, always visible so it can drive
    // streaming from its onBeforeRender hook.
    const wg = new THREE.PlaneGeometry(16000, 16000, 1, 1);
    wg.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(
      wg,
      new THREE.MeshStandardMaterial({
        color: PALETTE.water,
        transparent: true,
        opacity: 0.84,
        roughness: 0.32,
        metalness: 0.08,
      })
    );
    this.water.position.y = WATER_LEVEL;
    this.water.name = 'ocean';
    this.water.frustumCulled = false;
    this.water.receiveShadow = true;
    this.water.onBeforeRender = (_r, _s, camera) => this.queue(camera.position);
    this.group.add(this.water);

    this.group.add(this.buildRoad());
    this.group.add(this.buildHorizon());
  }

  /* ---------------- streaming driver ---------------- */

  private queue(pos: THREE.Vector3) {
    this.pending.copy(pos);
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.update(this.pending);
      if (this.lodDirty.some(Boolean) || this.buildQueue.length) {
        this.queue(this.pending);
      }
    });
  }

  update(pos: THREE.Vector3) {
    // Re-stream only after moving most of a chunk.
    if (this.lastStream.x !== Infinity && Math.hypot(pos.x - this.lastStream.x, pos.z - this.lastStream.z) < 24) {
      this.step();
      return;
    }
    this.lastStream.copy(pos);
    this.props.setCenter(pos.x, pos.z, CHUNK_SIZE);
    const diff = this.tracker.update(pos.x, pos.z);
    for (const c of diff.unloaded) {
      const k = `${c.cx},${c.cz}`;
      const g = this.geoms.get(k);
      if (g) this.lodDirty[g.lod] = true;
      this.geoms.delete(k);
      this.props.chunkUnloaded(c);
      // It may still be waiting to be built; drop it so a far chunk never
      // sneaks back into the resident set after streaming away.
      this.buildQueue = this.buildQueue.filter((q) => q.cx !== c.cx || q.cz !== c.cz);
    }
    for (const c of diff.relod) {
      this.buildQueue = this.buildQueue.filter((q) => q.cx !== c.cx || q.cz !== c.cz);
      this.buildQueue.push(c);
    }
    for (const c of diff.loaded) {
      this.buildQueue.push(c);
      this.props.chunkLoaded(c);
    }
    if (diff.changed) this.props.rebuild(pos.x, pos.z, this.tracker.resident());
    this.step();
  }

  /** Build a few chunks and one merged LOD per frame so the hitch stays small. */
  private step() {
    let built = 0;
    const t0 = performance.now();
    while (this.buildQueue.length && built < 6 && performance.now() - t0 < 4) {
      const c = this.buildQueue.shift()!;
      const g = this.buildChunk(c);
      const prev = this.geoms.get(`${c.cx},${c.cz}`);
      if (prev) this.lodDirty[prev.lod] = true;
      this.geoms.set(`${c.cx},${c.cz}`, g);
      this.lodDirty[g.lod] = true;
      built++;
    }
    for (let lod = 0; lod < 4; lod++) {
      if (this.lodDirty[lod]) {
        this.lodDirty[lod] = false;
        this.rebuildLod(lod);
        break;
      }
    }
  }

  /* ---------------- chunk geometry ---------------- */

  private buildChunk(c: ChunkInfo): ChunkGeom {
    const seg = LOD_SEGMENTS[c.lod];
    const step = c.size / seg;
    const n = seg + 1;
    const grid = seg + 3;
    const hs = new Float32Array(grid * grid);
    const ox = c.x - c.size / 2;
    const oz = c.z - c.size / 2;
    for (let gz = 0; gz < grid; gz++) {
      for (let gx = 0; gx < grid; gx++) {
        hs[gz * grid + gx] = this.hf.height(ox + (gx - 1) * step, oz + (gz - 1) * step);
      }
    }

    const verts = n * n + seg * 4 * 2; // grid + skirt bottoms
    const positions = new Float32Array(verts * 3);
    const normals = new Float32Array(verts * 3);
    const colors = new Float32Array(verts * 3);
    const uvs = new Float32Array(verts * 2);
    const indices: number[] = [];

    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const vi = j * n + i;
        const x = ox + i * step;
        const z = oz + j * step;
        const h = hs[(j + 1) * grid + (i + 1)];
        const hl = hs[(j + 1) * grid + i];
        const hr = hs[(j + 1) * grid + i + 2];
        const hd = hs[j * grid + (i + 1)];
        const hu = hs[(j + 2) * grid + (i + 1)];
        const nx = hl - hr;
        const ny = 2 * step;
        const nz = hd - hu;
        const len = Math.hypot(nx, ny, nz) || 1;
        const slope = 1 - ny / len;
        const bio = this.hf.biome(x, z, h, slope);
        positions[vi * 3] = x;
        positions[vi * 3 + 1] = h;
        positions[vi * 3 + 2] = z;
        normals[vi * 3] = nx / len;
        normals[vi * 3 + 1] = ny / len;
        normals[vi * 3 + 2] = nz / len;
        uvs[vi * 2] = x / 18;
        uvs[vi * 2 + 1] = z / 18;
        this.groundColor(x, z, h, slope, bio.id, colors, vi * 3);
      }
    }

    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * n + i;
        const b = a + 1;
        const cIdx = a + n;
        const d = cIdx + 1;
        indices.push(a, cIdx, b, b, cIdx, d);
      }
    }

    // Skirts: extra verts dropped below each edge hide LOD seams.
    let next = n * n;
    const drop = 7;
    const edges: [number, number, number, number][] = [
      // [from index step along the edge, to ...]
      [0, 1, 1, 0],
      [seg * n, 1, 1, 0],
      [0, n, 0, 1],
      [seg, n, 0, 1],
    ];
    for (const [start, stride, , ] of edges) {
      for (let k = 0; k < seg; k++) {
        const t0 = start + k * stride;
        const t1 = start + (k + 1) * stride;
        const b0 = next;
        const b1 = next + 1;
        next += 2;
        for (const [top, bot] of [[t0, b0], [t1, b1]] as [number, number][]) {
          positions[bot * 3] = positions[top * 3];
          positions[bot * 3 + 1] = positions[top * 3 + 1] - drop;
          positions[bot * 3 + 2] = positions[top * 3 + 2];
          normals[bot * 3] = normals[top * 3];
          normals[bot * 3 + 1] = normals[top * 3 + 1];
          normals[bot * 3 + 2] = normals[top * 3 + 2];
          colors[bot * 3] = colors[top * 3] * 0.55;
          colors[bot * 3 + 1] = colors[top * 3 + 1] * 0.55;
          colors[bot * 3 + 2] = colors[top * 3 + 2] * 0.55;
          uvs[bot * 2] = uvs[top * 2];
          uvs[bot * 2 + 1] = uvs[top * 2 + 1];
        }
        indices.push(t0, b0, t1, t1, b0, b1);
      }
    }

    const idx = new Uint32Array(indices);
    return {
      cx: c.cx,
      cz: c.cz,
      lod: c.lod,
      positions,
      normals,
      colors,
      uvs,
      indices: idx,
      verts: next,
      tris: idx.length / 3,
    };
  }

  private groundColor(
    x: number,
    z: number,
    h: number,
    slope: number,
    id: BiomeId,
    out: Float32Array,
    o: number
  ) {
    const macro = this.hf.n1.fbm(x * 0.006 + 4, z * 0.006 - 3, 3);
    const macro2 = this.hf.n3.fbm(x * 0.02 - 8, z * 0.02 + 6, 2);
    // Every biome's colour comes from the one palette block in biomes.ts.
    const look = BIOME_PALETTE[id] ?? BIOME_PALETTE.scrub;
    let r = look.ground[0], g = look.ground[1], b = look.ground[2];
    // Beaches and the sea bed.
    if (h < 4) {
      const t = clamp01(1 - Math.max(0, h) / 4);
      const rocky = id === 'rock' || id === 'tundra' || id === 'ash' || id === 'badlands';
      const [br, bg, bb] = TERRAIN_TINT.beach;
      const beach = rocky ? [br * 0.78, bg * 0.8, bb * 0.92] : [br, bg, bb];
      r = lerp(r, beach[0], t);
      g = lerp(g, beach[1], t);
      b = lerp(b, beach[2], t);
    }
    if (h < WATER_LEVEL) {
      const d = clamp01((WATER_LEVEL - h) / 20);
      r = lerp(r, TERRAIN_TINT.seabed[0], d); g = lerp(g, TERRAIN_TINT.seabed[1], d); b = lerp(b, TERRAIN_TINT.seabed[2], d);
    }
    // Light and slope shading.
    const shade = 0.86 + macro * 0.22 + macro2 * 0.06 - slope * 0.3;
    out[o] = clamp255(r * shade);
    out[o + 1] = clamp255(g * shade);
    out[o + 2] = clamp255(b * shade);
  }

  private rebuildLod(lod: number) {
    const list: ChunkGeom[] = [];
    for (const g of this.geoms.values()) if (g.lod === lod) list.push(g);
    let verts = 0;
    let indices = 0;
    for (const g of list) {
      verts += g.verts;
      indices += g.indices.length;
    }
    let mesh = this.lodMeshes[lod];
    if (!list.length) {
      if (mesh) mesh.visible = false;
      return;
    }
    const positions = new Float32Array(verts * 3);
    const normals = new Float32Array(verts * 3);
    const colors = new Float32Array(verts * 3);
    const uvs = new Float32Array(verts * 2);
    const idx = new Uint32Array(indices);
    let vo = 0;
    let io = 0;
    for (const g of list) {
      positions.set(g.positions, vo * 3);
      normals.set(g.normals, vo * 3);
      colors.set(g.colors, vo * 3);
      uvs.set(g.uvs, vo * 2);
      for (let i = 0; i < g.indices.length; i++) idx[io + i] = g.indices[i] + vo;
      vo += g.verts;
      io += g.indices.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    if (!mesh) {
      mesh = new THREE.Mesh(geo, this.material);
      mesh.name = `terrain-lod${lod}`;
      mesh.receiveShadow = true;
      this.lodMeshes[lod] = mesh;
      this.group.add(mesh);
    } else {
      mesh.geometry.dispose();
      mesh.geometry = geo;
    }
    mesh.visible = true;
  }

  /* ---------------- static dressing ---------------- */

  private buildRoad() {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    // Main road, from the heightfield's seeded road walk.
    this.appendRibbon(
      this.hf.road.samples.map((s) => ({ x: s.x, z: s.z })),
      5.6,
      rgb01(PALETTE.road),
      positions,
      colors,
      indices
    );

    // Monument roads: every site gets a track to the nearest point of the
    // main road, with a seeded bend so they do not look like spokes.
    const sites = findMonumentSites(this.hf, this.hf.seed, {
      half: 1600,
      prefer: Object.values(LOCATIONS),
    });
    const rng = mulberry32(this.hf.seed ^ 0x1b2c3d4e);
    for (const s of sites) {
      const hit = this.hf.road.nearest(s.x, s.z, 24);
      if (hit.index < 0) continue;
      const ex = hit.px;
      const ez = hit.pz;
      const dx = ex - s.x;
      const dz = ez - s.z;
      const len = Math.hypot(dx, dz);
      if (len < 50) continue;
      const mx = (s.x + ex) / 2;
      const mz = (s.z + ez) / 2;
      const bend = (rng() - 0.5) * Math.min(220, len * 0.5);
      const cx = mx + (-dz / len) * bend;
      const cz = mz + (dx / len) * bend;
      const pts: { x: number; z: number }[] = [];
      const steps = Math.max(2, Math.ceil(len / 8));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const it = 1 - t;
        pts.push({
          x: it * it * s.x + 2 * it * t * cx + t * t * ex,
          z: it * it * s.z + 2 * it * t * cz + t * t * ez,
        });
      }
      this.appendRibbon(pts, 4.2, rgb01(PALETTE.roadMinor), positions, colors, indices);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'roads';
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Drape a road ribbon on the terrain, breaking it over water. */
  private appendRibbon(
    pts: { x: number; z: number }[],
    width: number,
    color: [number, number, number],
    positions: number[],
    colors: number[],
    indices: number[]
  ) {
    let run: { x: number; z: number }[] = [];
    const flush = () => {
      if (run.length >= 2) this.appendRun(run, width, color, positions, colors, indices);
      run = [];
    };
    for (const p of pts) {
      if (this.hf.height(p.x, p.z) < 0.6) flush();
      else run.push(p);
    }
    flush();
  }

  private appendRun(
    pts: { x: number; z: number }[],
    width: number,
    color: [number, number, number],
    positions: number[],
    colors: number[],
    indices: number[]
  ) {
    const base = positions.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const y = this.hf.height(p.x, p.z) + 0.07;
      positions.push(p.x + (nx * width) / 2, y, p.z + (nz * width) / 2);
      positions.push(p.x - (nx * width) / 2, y, p.z - (nz * width) / 2);
      const shade = 0.85 + ((i * 13) % 20) / 100;
      colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
      colors.push(color[0] * shade, color[1] * shade, color[2] * shade);
      if (i > 0) {
        const a = base + (i - 1) * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }

  private buildHorizon() {
    // Distant island silhouettes on the horizon, fogged almost to nothing.
    const verts: number[] = [];
    const cols: number[] = [];
    const idx: number[] = [];
    const islands = 14;
    for (let i = 0; i < islands; i++) {
      const a = (i / islands) * Math.PI * 2 + 0.4;
      const r = 3000 + (i % 5) * 320;
      const cx = Math.cos(a) * r;
      const cz = Math.sin(a) * r;
      const w = 260 + (i % 3) * 140;
      const hgt = 70 + ((i * 53) % 130);
      const base = verts.length / 3;
      const sides = 7;
      for (let s = 0; s <= sides; s++) {
        const t = s / sides;
        const ang = t * Math.PI * 2;
        const px = cx + Math.cos(ang) * w;
        const pz = cz + Math.sin(ang) * w;
        verts.push(px, WATER_LEVEL - 1, pz);
        verts.push(px * 0.98 + cx * 0.02, WATER_LEVEL + hgt * (0.35 + 0.65 * Math.abs(Math.sin(ang * 1.7 + i))), pz * 0.98 + cz * 0.02);
        cols.push(...rgb01(PALETTE.dim2), ...rgb01(PALETTE.dim));
      }
      for (let s = 0; s < sides; s++) {
        const a0 = base + s * 2;
        idx.push(a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, side: THREE.DoubleSide }));
    mesh.name = 'horizon-islands';
    mesh.frustumCulled = false;
    return mesh;
  }

  /* ---------------- stats ---------------- */

  stats() {
    let tris = 0;
    let draws = 0;
    for (const m of this.lodMeshes) {
      if (!m || !m.visible) continue;
      draws++;
      tris += m.geometry.index ? m.geometry.index.count / 3 : 0;
    }
    draws += 3 + this.props.drawCount; // road, horizon, water + the prop pools
    tris += this.props.triangleCount;
    return {
      chunks: this.geoms.size,
      drawCalls: draws,
      triangles: Math.round(tris),
      props: this.props.instanceCount,
      playRadius: PLAY_RADIUS,
      worldHalf: WORLD_HALF,
    };
  }
}

export function buildStreamingTerrain(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld) {
  const streamer = new TerrainStreamer(scene, hf, collision);
  (scene as unknown as { terrainStreamer?: TerrainStreamer }).terrainStreamer = streamer;
  return streamer;
}

/** Kept small: the road polyline is public so the map can draw it. */
export const MAIN_ROAD = ROAD;
