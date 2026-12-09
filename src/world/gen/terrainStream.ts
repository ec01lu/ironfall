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
import { clamp01, lerp } from '../../core/utils';
import type { CollisionWorld } from '../../core/collision';
import { Heightfield, PLAY_RADIUS, ROAD, WORLD_HALF } from '../heightfield';
import { ChunkTracker } from './chunks';
import { CHUNK_SIZE, LOD_SEGMENTS, VIEW_CHUNKS, WATER_LEVEL } from './config';
import { PropScatter } from './props';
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
        color: 0x2b5a70,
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
    while (this.buildQueue.length && built < 3) {
      const c = this.buildQueue.shift()!;
      const g = this.buildChunk(c);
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
        this.groundColor(x, z, h, slope, bio.moisture, bio.forest, bio.rock, colors, vi * 3);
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
    moisture: number,
    forest: number,
    rock: number,
    out: Float32Array,
    o: number
  ) {
    const macro = this.hf.n1.fbm(x * 0.006 + 4, z * 0.006 - 3, 3);
    const macro2 = this.hf.n3.fbm(x * 0.02 - 8, z * 0.02 + 6, 2);
    let r = 0.35, g = 0.43, b = 0.21;
    // Dry ground.
    const sand = clamp01(0.5 - moisture) * 0.85;
    r = lerp(r, 0.76, sand); g = lerp(g, 0.69, sand); b = lerp(b, 0.49, sand);
    // Forest floor.
    const f = clamp01(forest) * 0.85;
    r = lerp(r, 0.16, f); g = lerp(g, 0.27, f); b = lerp(b, 0.12, f);
    // Rock and scree.
    const rk = clamp01(rock);
    r = lerp(r, 0.41, rk); g = lerp(g, 0.38, rk); b = lerp(b, 0.33, rk);
    // Beaches and the sea bed.
    if (h < 3) {
      const t = clamp01(1 - Math.max(0, h) / 3);
      r = lerp(r, 0.8, t); g = lerp(g, 0.73, t); b = lerp(b, 0.52, t);
    }
    if (h < WATER_LEVEL) {
      const d = clamp01((WATER_LEVEL - h) / 20);
      r = lerp(r, 0.13, d); g = lerp(g, 0.22, d); b = lerp(b, 0.25, d);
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
    const samples = this.hf.road.samples;
    const w = 5.6;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const n = samples.length;
    for (let i = 0; i < n; i++) {
      const s = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(n - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const y = this.hf.height(s.x, s.z) + 0.07;
      positions.push(s.x + (nx * w) / 2, y, s.z + (nz * w) / 2);
      positions.push(s.x - (nx * w) / 2, y, s.z - (nz * w) / 2);
      uvs.push(0, i * 0.4, 1, i * 0.4);
      if (i > 0) {
        const a = (i - 1) * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      color: 0x8a6f4e,
      roughness: 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'main-road';
    mesh.receiveShadow = true;
    return mesh;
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
        cols.push(0.42, 0.44, 0.44, 0.5, 0.51, 0.5);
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
    draws += 4; // road, horizon, water, props (3)
    tris += this.props.instanceCount * 30;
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
