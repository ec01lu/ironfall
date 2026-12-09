import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld } from '../core/collision';
import { groundTextures, spriteTexture } from '../core/textures';
import { mulberry32, smoothstep5, clamp01, lerp } from '../core/utils';
import { distanceToPolyline, Heightfield, LOCATIONS, ROAD, WORLD_HALF } from './heightfield';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

function farHeight(hf: Heightfield, x: number, z: number) {
  const d = Math.hypot(x, z);
  const ridge = hf.n4.ridged(x * 0.0019 + 3.1, z * 0.0019 - 7.4, 4);
  return 6 + smoothstep5(500, 1500, d) * (90 + ridge * 260) + hf.n1.fbm(x * 0.0009, z * 0.0009, 3) * 40;
}

export function buildTerrain(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld) {
  const SEG = 320;
  const geo = new THREE.PlaneGeometry(WORLD_HALF * 2, WORLD_HALF * 2, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  let minY = 1e9, maxY = -1e9;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = hf.height(x, z);
    pos.setY(i, h);
    minY = Math.min(minY, h);
    maxY = Math.max(maxY, h);
    const b = hf.biome(x, z);
    const roadDist = distanceToPolyline(x, z, ROAD);
    // Sand base with macro variation.
    let r = 1.0, g = 0.96, bl = 0.9;
    const macro = hf.n1.fbm(x * 0.007 + 4, z * 0.007 - 3, 3);
    const macro2 = hf.n3.fbm(x * 0.021 - 8, z * 0.021 + 6, 2);
    const shade = 0.82 + macro * 0.32 + macro2 * 0.08;
    r *= shade; g *= shade; bl *= shade;
    // dry grass / olive scrub
    const grass = clamp01(b.grass * 1.1);
    if (grass > 0.05) {
      const gm = smoothstep5(0.08, 0.8, grass);
      r = r * (1 - gm) + 0.61 * gm;
      g = g * (1 - gm) + 0.63 * gm;
      bl = bl * (1 - gm) + 0.4 * gm;
    }
    // exposed rock on slopes
    if (b.rock > 0.02) {
      const rm = smoothstep5(0.02, 0.85, b.rock);
      r = r * (1 - rm) + 0.7 * rm;
      g = g * (1 - rm) + 0.66 * rm;
      bl = bl * (1 - rm) + 0.6 * rm;
    }
    // gravel patches
    const gravel = smoothstep5(0.56, 0.74, macro2 + macro * 0.2);
    if (gravel > 0) {
      r = r * (1 - gravel * 0.35) + 0.52 * gravel * 0.35;
      g = g * (1 - gravel * 0.35) + 0.49 * gravel * 0.35;
      bl = bl * (1 - gravel * 0.35) + 0.42 * gravel * 0.35;
    }
    // road shoulders + bed
    if (roadDist < 6.0) {
      const rm = 1 - smoothstep5(3.6, 6.0, roadDist);
      r = r * (1 - rm) + 0.55 * rm;
      g = g * (1 - rm) + 0.48 * rm;
      bl = bl * (1 - rm) + 0.36 * rm;
    }
    // dusty wash
    const wash = Math.exp(-Math.pow((x + 110 + Math.sin(z * 0.012) * 34) / 26, 2));
    const wm = wash * 0.35;
    r = r * (1 - wm) + 0.78 * wm;
    g = g * (1 - wm) + 0.73 * wm;
    bl = bl * (1 - wm) + 0.64 * wm;
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = bl;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const tex = groundTextures();
  const map = tex.map.clone();
  map.repeat.set(150, 150);
  map.needsUpdate = true;
  const normal = tex.normal.clone();
  normal.repeat.set(220, 220);
  normal.needsUpdate = true;

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap: normal,
    normalScale: new THREE.Vector2(1.15, 1.15),
    vertexColors: true,
    color: 0xd8cbb8,
    roughness: 0.97,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  scene.add(mesh);

  // Distant mountain ring: hides the edge of the world in haze.
  const RING_SEG = 160;
  const rings = [
    { r: 470, lift: 0 },
    { r: 640, lift: 1 },
    { r: 900, lift: 2 },
    { r: 1400, lift: 3 },
    { r: 2300, lift: 4 },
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
      if (ri === 0) y = hf.height(x, z);
      else y = farHeight(hf, x, z);
      // Make the near ring line up exactly with the terrain edge.
      if (ri === 1) y = Math.max(y, hf.height(x * 0.98, z * 0.98) + 4);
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
  scene.add(ring);

  buildRoad(scene, hf);
  scatterProps(scene, hf, collision, minY, maxY);
  return mesh;
}

function buildRoad(scene: THREE.Scene, hf: Heightfield) {
  const pts = ROAD;
  const samples: THREE.Vector3[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const seg = Math.hypot(bx - ax, bz - az);
    const n = Math.max(2, Math.ceil(seg / 4));
    for (let j = 0; j < n; j++) {
      const t = j / n;
      const x = lerp(ax, bx, t), z = lerp(az, bz, t);
      samples.push(new THREE.Vector3(x, hf.height(x, z) + 0.04, z));
    }
  }
  samples.push(new THREE.Vector3(pts[pts.length - 1][0], hf.height(pts[pts.length - 1][0], pts[pts.length - 1][1]) + 0.04, pts[pts.length - 1][1]));
  const w = 6.0;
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
    verts.push(p.x + nx * w / 2, p.y, p.z + nz * w / 2);
    verts.push(p.x - nx * w / 2, p.y, p.z - nz * w / 2);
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
  const tex = groundTextures().map.clone();
  tex.repeat.set(1, 1);
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({
    map: tex, color: 0x9c7e58, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const road = new THREE.Mesh(g, mat);
  road.receiveShadow = true;
  scene.add(road);
  // Twin wheel ruts.
  for (const offset of [-1.15, 1.15]) {
    const rv: number[] = [];
    const ri: number[] = [];
    const ru: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i];
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const dx = next.x - prev.x, dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len, nz = dx / len;
      const cx = p.x + nx * offset, cz = p.z + nz * offset;
      rv.push(cx + nx * 0.3, p.y + 0.01, cz + nz * 0.3);
      rv.push(cx - nx * 0.3, p.y + 0.01, cz - nz * 0.3);
      ru.push(0, i * 0.5, 1, i * 0.5);
      if (i > 0) {
        const a = (i - 1) * 2;
        ri.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rv, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2));
    rg.setIndex(ri);
    rg.computeVertexNormals();
    const rm = new THREE.MeshStandardMaterial({ map: tex, color: 0x6b5439, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const rut = new THREE.Mesh(rg, rm);
    rut.receiveShadow = true;
    scene.add(rut);
  }
}

function paintGeo(g: THREE.BufferGeometry, color: THREE.Color) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function scatterProps(scene: THREE.Scene, hf: Heightfield, collision: CollisionWorld, minY: number, maxY: number) {
  const rng = mulberry32(424242);

  const avoid = (x: number, z: number, pad: number) => {
    if (distanceToPolyline(x, z, ROAD) < 5 + pad) return true;
    for (const loc of [LOCATIONS.spawn, LOCATIONS.checkpoint, LOCATIONS.compound, LOCATIONS.ridge, LOCATIONS.village]) {
      if (Math.hypot(x - loc.x, z - loc.z) < 34 + pad) return true;
    }
    return false;
  };

  /* ---------------- Rocks ---------------- */
  const rockGeo = new THREE.IcosahedronGeometry(1, 1);
  // Randomise vertices once for a chunky natural silhouette.
  const rp = rockGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < rp.count; i++) {
    const nx = rp.getX(i), ny = rp.getY(i), nz = rp.getZ(i);
    const d = 0.72 + rng() * 0.42;
    rp.setXYZ(i, nx * d, ny * d * 0.72, nz * d);
  }
  rockGeo.computeVertexNormals();
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x9a8c78, roughness: 0.95, flatShading: true });
  const ROCK_COUNT = 260;
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, ROCK_COUNT);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  for (let i = 0; i < ROCK_COUNT; i++) {
    let x = 0, z = 0, tries = 0;
    do {
      const a = rng() * Math.PI * 2;
      const r = 12 + Math.pow(rng(), 0.6) * 470;
      x = LOCATIONS.compound.x + Math.cos(a) * r;
      z = LOCATIONS.compound.z + Math.sin(a) * r;
      tries++;
    } while ((avoid(x, z, 0) || Math.hypot(x, z) > 495) && tries < 30);
    const y = hf.height(x, z);
    const s = 0.35 + Math.pow(rng(), 2.2) * 3.4;
    _p.set(x, y + s * 0.18, z);
    _q.setFromEuler(_e.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4));
    _s.set(s * (0.8 + rng() * 0.5), s, s * (0.8 + rng() * 0.5));
    _m.compose(_p, _q, _s);
    rocks.setMatrixAt(i, _m);
    _c.setHSL(0.09, 0.08 + rng() * 0.06, 0.42 + rng() * 0.16);
    rocks.setColorAt(i, _c);
    if (s > 0.9) collision.addCyl(x, z, s * 0.72, y - 0.4, y + s * 0.68, 'stone', 'rock');
  }
  rocks.instanceMatrix.needsUpdate = true;
  rocks.instanceColor!.needsUpdate = true;
  scene.add(rocks);
  // A few hero boulders frame the approach.
  const heroRocks: [number, number, number][] = [[72, 18, 5.5], [-32, 8, 4.2], [92, -36, 6.5], [-48, -34, 3.4], [58, 48, 4.8], [-18, 54, 3.2]];
  for (const [hx, hz, hs] of heroRocks) {
    const hy = hf.height(hx, hz);
    const m = new THREE.Mesh(rockGeo, rockMat);
    m.position.set(hx, hy + hs * 0.22, hz);
    m.scale.set(hs * 1.2, hs, hs * 1.1);
    m.rotation.set(0.1, rng() * 3, 0.12);
    m.castShadow = true;
    m.receiveShadow = true;
    scene.add(m);
    collision.addCyl(hx, hz, hs * 0.78, hy - 0.5, hy + hs * 0.8, 'stone', 'rock');
  }

  /* ---------------- Scrub bushes ---------------- */
  const bushGeo = new THREE.IcosahedronGeometry(1, 1);
  bushGeo.scale(1, 0.55, 1);
  const bushMat = new THREE.MeshStandardMaterial({ color: 0x6a6b46, roughness: 1, flatShading: true });
  const BUSH_COUNT = 420;
  const bushes = new THREE.InstancedMesh(bushGeo, bushMat, BUSH_COUNT);
  bushes.receiveShadow = true;
  for (let i = 0; i < BUSH_COUNT; i++) {
    let x = 0, z = 0, tries = 0;
    do {
      const a = rng() * Math.PI * 2;
      const r = 10 + Math.pow(rng(), 0.7) * 470;
      x = LOCATIONS.compound.x + Math.cos(a) * r;
      z = LOCATIONS.compound.z + Math.sin(a) * r;
      tries++;
    } while ((avoid(x, z, 4) || Math.hypot(x, z) > 490) && tries < 24);
    const y = hf.height(x, z);
    const s = 0.2 + rng() * 0.55;
    _p.set(x, y + s * 0.22, z);
    _q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2);
    _s.set(s * (1 + rng() * 0.6), s * 0.7, s * (1 + rng() * 0.6));
    _m.compose(_p, _q, _s);
    bushes.setMatrixAt(i, _m);
    _c.setHSL(0.14 + rng() * 0.05, 0.13 + rng() * 0.1, 0.46 + rng() * 0.1);
    bushes.setColorAt(i, _c);
  }
  bushes.instanceMatrix.needsUpdate = true;
  bushes.instanceColor!.needsUpdate = true;
  scene.add(bushes);

  /* Grass tufts removed for readability and performance; scrub carries detail. */

  /* ---------------- Mesas ---------------- */
  const mesaMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.98, flatShading: true });
  const mesaGeos: THREE.BufferGeometry[] = [];
  const mesaSpots: [number, number, number][] = [
    [138, 24, 15],
    [-172, -18, 22],
    [176, -198, 18],
    [-96, 74, 12],
    [-188, -188, 16],
  ];
  for (const [mx, mz, s] of mesaSpots) {
    const base = hf.height(mx, mz);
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
      paintGeo(g, new THREE.Color().setHSL(0.07 + rng() * 0.03, 0.14 + rng() * 0.08, 0.36 + rng() * 0.12));
      mesaGeos.push(g);
    }
    collision.addCyl(mx, mz, s * 0.85, base - 1, base + s * 0.7, 'stone', 'mesa');
  }
  if (mesaGeos.length) {
    const merged = mergeGeometries(mesaGeos, false)!;
    const mesa = new THREE.Mesh(merged, mesaMat);
    mesa.castShadow = true;
    mesa.receiveShadow = true;
    scene.add(mesa);
    for (const g of mesaGeos) g.dispose();
  }

  /* ---------------- Pebbles ---------------- */
  const pebGeo = new THREE.DodecahedronGeometry(0.09, 0);
  const pebMat = new THREE.MeshStandardMaterial({ color: 0x8f8578, roughness: 0.95, flatShading: true });
  const PEBBLES = 1000;
  const pebbles = new THREE.InstancedMesh(pebGeo, pebMat, PEBBLES);
  for (let i = 0; i < PEBBLES; i++) {
    const a = rng() * Math.PI * 2;
    const r = 5 + Math.pow(rng(), 0.7) * 260;
    const x = LOCATIONS.compound.x + Math.cos(a) * r;
    const z = LOCATIONS.compound.z + Math.sin(a) * r;
    const y = hf.height(x, z);
    const s = 0.35 + Math.pow(rng(), 2) * 1.8;
    _p.set(x, y + 0.02, z);
    _q.setFromEuler(_e.set(rng(), rng() * Math.PI * 2, rng()));
    _s.set(s, s * 0.6, s);
    _m.compose(_p, _q, _s);
    pebbles.setMatrixAt(i, _m);
    _c.setHSL(0.09, 0.06 + rng() * 0.06, 0.38 + rng() * 0.2);
    pebbles.setColorAt(i, _c);
  }
  pebbles.instanceMatrix.needsUpdate = true;
  pebbles.instanceColor!.needsUpdate = true;
  scene.add(pebbles);

  /* ---------------- Dead trees (merged) ---------------- */
  const treeMat = new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 1, flatShading: true });
  const treeGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 26; i++) {
    let x = 0, z = 0, tries = 0;
    do {
      const a = rng() * Math.PI * 2;
      const r = 30 + Math.pow(rng(), 0.7) * 380;
      x = LOCATIONS.compound.x + Math.cos(a) * r;
      z = LOCATIONS.compound.z + Math.sin(a) * r;
      tries++;
    } while ((avoid(x, z, 8) || Math.hypot(x, z) > 470) && tries < 30);
    const y = hf.height(x, z);
    const h = 2.6 + rng() * 3.4;
    const root = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2),
      new THREE.Vector3(1, 1, 1)
    );
    const parts: THREE.BufferGeometry[] = [];
    const trunk = new THREE.CylinderGeometry(0.09, 0.22, h, 6);
    trunk.translate(0, h / 2, 0);
    parts.push(trunk);
    const branches = 2 + Math.floor(rng() * 4);
    for (let b = 0; b < branches; b++) {
      const bl = 0.8 + rng() * 1.6;
      const br = new THREE.CylinderGeometry(0.03, 0.07, bl, 4);
      const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((rng() - 0.5) * 0.8, 0, (rng() - 0.5) * 1.7));
      m.setPosition(0, h * (0.45 + rng() * 0.5), 0);
      br.applyMatrix4(m);
      parts.push(br);
    }
    for (const part of parts) {
      part.applyMatrix4(root);
      treeGeos.push(part);
    }
    collision.addCyl(x, z, 0.23, y, y + h, 'wood', 'tree');
  }
  if (treeGeos.length) {
    const merged = mergeGeometries(treeGeos, false)!;
    const trees = new THREE.Mesh(merged, treeMat);
    trees.castShadow = true;
    trees.receiveShadow = true;
    scene.add(trees);
    for (const g of treeGeos) g.dispose();
  }
}
