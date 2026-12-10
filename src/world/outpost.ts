import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CollisionWorld, Surface } from '../core/collision';
import {
  burlapTexture,
  concreteTexture,
  metalTextures,
  radialShadowTexture,
  signTexture,
  spriteTexture,
  woodTexture,
} from '../core/textures';
import { rand, mulberry32 } from '../core/utils';
import { PALETTE } from '../style/palette';
import { Heightfield, LOCATIONS } from './heightfield';

type MatKey =
  | 'concrete' | 'concreteDark' | 'metalTan' | 'metalRust' | 'metalGreen' | 'metalGrey'
  | 'wood' | 'burlap' | 'black' | 'rubber' | 'glass' | 'tarp' | 'red' | 'white'
  | 'light' | 'brass' | 'dirt';

interface BoxOpts {
  y?: number;
  ry?: number;
  rx?: number;
  rz?: number;
  collide?: boolean;
  mat?: Surface;
  tag?: string;
  cast?: boolean;
  receive?: boolean;
  parent?: THREE.Object3D;
}

const V = new THREE.Vector3();

/** Anything that can answer a ground height: Heightfield or the WorldApi. */
export interface Ground {
  height(x: number, z: number): number;
}

/**
 * Level materials are expensive (they carry generated textures), so every
 * builder in the session shares one set. Monuments each get their own builder
 * for culling, without re-generating the same textures a dozen times.
 */
let sharedMats: Record<MatKey, THREE.Material> | null = null;

export class LevelBuilder {
  scene: THREE.Object3D;
  collision: CollisionWorld;
  mats: Record<MatKey, THREE.Material> = {} as any;
  sandbagBatch: { pos: THREE.Vector3; rot: THREE.Euler; scale: THREE.Vector3 }[] = [];
  barrelBatch: { pos: THREE.Vector3; rot: number; color: THREE.ColorRepresentation }[] = [];
  private rng = mulberry32(778899);
  private shadowTex = radialShadowTexture();
  private shadowMats = new Map<number, THREE.MeshBasicMaterial>();
  private flagMats: THREE.ShaderMaterial[] = [];
  private batchList: THREE.Mesh[] = [];
  private smoke: { s: THREE.Sprite; phase: number; speed: number; x: number; z: number; y: number; drift: number }[] = [];
  private time = 0;

  constructor(private hf: Ground, collision: CollisionWorld, scene: THREE.Object3D) {
    this.scene = scene;
    this.collision = collision;
    if (sharedMats) this.mats = sharedMats;
    else {
      this.makeMaterials();
      sharedMats = this.mats;
    }
  }

  private makeMaterials() {
    const conc = concreteTexture();
    const concD = concreteTexture(true);
    const tan = metalTextures('tan');
    const rust = metalTextures('rust');
    const green = metalTextures('green');
    const wood = woodTexture();
    const burlap = burlapTexture();

    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
    this.mats.concrete = std({ map: conc, color: PALETTE.concrete, roughness: 0.92 });
    this.mats.concreteDark = std({ map: concD, color: PALETTE.concreteDark, roughness: 0.94 });
    this.mats.metalTan = std({ map: tan.map, normalMap: tan.normal, color: PALETTE.metalTan, roughness: 0.72, metalness: 0.35 });
    this.mats.metalRust = std({ map: rust.map, normalMap: rust.normal, color: PALETTE.rust, roughness: 0.8, metalness: 0.3 });
    this.mats.metalGreen = std({ map: green.map, normalMap: green.normal, color: PALETTE.metalGreen, roughness: 0.7, metalness: 0.35 });
    this.mats.metalGrey = std({ color: PALETTE.metalGrey, roughness: 0.55, metalness: 0.75 });
    this.mats.wood = std({ map: wood, color: PALETTE.wood, roughness: 0.95 });
    this.mats.burlap = std({ map: burlap, color: PALETTE.burlap, roughness: 1 });
    this.mats.black = std({ color: PALETTE.black, roughness: 0.72, metalness: 0.2 });
    this.mats.rubber = std({ color: PALETTE.rubber, roughness: 0.95 });
    this.mats.glass = std({ color: PALETTE.glass, roughness: 0.16, metalness: 0.65, envMapIntensity: 1.4 });
    this.mats.tarp = std({ map: burlap, color: PALETTE.tarp, roughness: 1, side: THREE.DoubleSide });
    this.mats.red = std({ color: PALETTE.red, roughness: 0.6, metalness: 0.2 });
    this.mats.white = std({ color: PALETTE.white, roughness: 0.8 });
    this.mats.light = std({ color: PALETTE.lamp, emissive: PALETTE.lampGlow, emissiveIntensity: 2.2, roughness: 0.4 });
    this.mats.brass = std({ color: PALETTE.brass, roughness: 0.35, metalness: 1.0 });
    this.mats.dirt = std({ map: concreteTexture(), color: PALETTE.wood, roughness: 1 });
  }

  private ground(x: number, z: number) {
    return this.hf.height(x, z);
  }

  /** Public ground height, so monument layouts can place props by hand. */
  groundY(x: number, z: number) {
    return this.hf.height(x, z);
  }

  box(
    w: number, h: number, d: number, x: number, y: number, z: number,
    matKey: MatKey, o: BoxOpts = {}
  ) {
    const geo = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(geo, this.mats[matKey]);
    m.position.set(x, y + h / 2, z);
    if (o.rx) m.rotation.x = o.rx;
    if (o.ry) m.rotation.y = o.ry;
    if (o.rz) m.rotation.z = o.rz;
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    (o.parent ?? this.scene).add(m);
    this.batchList.push(m);
    if (o.collide) {
      // Only axis-aligned colliders are supported; swapped extents are close enough for small yaw.
      const swap = Math.abs(Math.sin(o.ry ?? 0)) > 0.7;
      this.collision.addBox(
        m.position.x, m.position.z,
        (swap ? d : w) / 2, (swap ? w : d) / 2,
        y, y + h, o.mat ?? 'concrete', o.tag
      );
    }
    return m;
  }

  stand(
    w: number, h: number, d: number, x: number, z: number, matKey: MatKey, o: BoxOpts = {}
  ) {
    const g = this.ground(x, z);
    return this.box(w, h, d, x, g + (o.y ?? 0), z, matKey, o);
  }

  /** Low-poly cylinder/cone that rides the same merge pass as the boxes. */
  cyl(
    rTop: number, rBottom: number, h: number, seg: number, x: number, y: number, z: number,
    matKey: MatKey, o: BoxOpts & { open?: boolean } = {}
  ) {
    const geo = new THREE.CylinderGeometry(rTop, rBottom, h, seg, 1, !!o.open);
    const m = new THREE.Mesh(geo, this.mats[matKey]);
    m.position.set(x, y + h / 2, z);
    if (o.ry) m.rotation.y = o.ry;
    if (o.rx) m.rotation.x = o.rx;
    if (o.rz) m.rotation.z = o.rz;
    m.castShadow = o.cast !== false;
    m.receiveShadow = o.receive !== false;
    (o.parent ?? this.scene).add(m);
    this.batchList.push(m);
    if (o.collide) this.collision.addCyl(x, z, Math.max(rTop, rBottom), y, y + h, o.mat ?? 'concrete', o.tag);
    return m;
  }

  shadowDecal(x: number, z: number, size: number, opacity = 0.55) {
    let mat = this.shadowMats.get(opacity);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        opacity,
        depthWrite: false,
        color: 0x000000,
        blending: THREE.NormalBlending,
      });
      this.shadowMats.set(opacity, mat);
    }
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, this.ground(x, z) + 0.03, z);
    m.renderOrder = 2;
    this.scene.add(m);
  }

  sign(lines: string[], x: number, y: number, z: number, ry: number, w = 1.6, h = 0.8, opts: any = {}) {
    const tex = signTexture(lines, opts);
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, transparent: true })
    );
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = false;
    this.scene.add(m);
    return m;
  }

  container(x: number, z: number, ry: number, stack = 0, variant: 'tan' | 'rust' | 'green' = 'tan') {
    const g = this.ground(x, z);
    const key: MatKey = variant === 'tan' ? 'metalTan' : variant === 'rust' ? 'metalRust' : 'metalGreen';
    const w = 6.06, h = 2.59, d = 2.44;
    const baseY = g + stack * (h + 0.02);
    const c = this.box(w, h, d, x, baseY, z, key, { ry, collide: true, mat: 'metal', tag: 'container' });
    // Door bars on one end.
    const endX = Math.cos(ry) * (w / 2 + 0.03);
    const endZ = -Math.sin(ry) * (w / 2 + 0.03);
    for (let i = -1; i <= 1; i += 2) {
      this.box(0.06, h * 0.82, 0.06, x + endX + Math.sin(ry) * i * 0.45, baseY + h * 0.09, z + endZ + Math.cos(ry) * i * 0.45, 'black', {
        ry, collide: false,
      });
    }
    // Corner castings.
    const hw = w / 2 - 0.12, hd = d / 2 - 0.12;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const cxo = Math.cos(ry) * sx * hw + Math.sin(ry) * sz * hd;
      const czo = -Math.sin(ry) * sx * hw + Math.cos(ry) * sz * hd;
      this.box(0.24, 0.2, 0.24, x + cxo, baseY + h - 0.2, z + czo, 'metalGrey', { ry, collide: false });
      this.box(0.24, 0.2, 0.24, x + cxo, baseY, z + czo, 'metalGrey', { ry, collide: false });
    }
    this.shadowDecal(x, z, 10, 0.35);
    return c;
  }

  sandbags(x: number, z: number, angle: number, count = 6, arc = 2.4, height = 3) {
    const g = this.ground(x, z);
    const radius = 1.5;
    const bagReach = 0.95;
    for (let layer = 0; layer < height; layer++) {
      const n = count - (layer % 2);
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0.5 : i / (n - 1);
        const a = angle - arc / 2 + arc * t + (layer % 2 ? arc / (n * 2) : 0);
        const bx = x + Math.cos(a) * radius;
        const bz = z + Math.sin(a) * radius;
        this.sandbagBatch.push({
          pos: new THREE.Vector3(bx + rand(-0.05, 0.05), g + 0.15 + layer * 0.29, bz + rand(-0.05, 0.05)),
          rot: new THREE.Euler(0, -a - Math.PI / 2 + rand(-0.07, 0.07), rand(-0.05, 0.05)),
          scale: new THREE.Vector3(1, 0.92, 1),
        });
        if (layer === 0) {
          this.collision.addCyl(bx, bz, 0.52, g, g + height * 0.29 + 0.25, 'sand', 'sandbag');
        }
      }
    }
  }

  barrel(x: number, z: number, color: THREE.ColorRepresentation = PALETTE.wood, y = 0) {
    const g = this.ground(x, z);
    this.barrelBatch.push({ pos: new THREE.Vector3(x, g + y + 0.45, z), rot: rand(0, Math.PI), color });
    this.collision.addCyl(x, z, 0.36, g + y, g + y + 0.9, 'metal', 'barrel');
  }

  crate(x: number, z: number, size = 0.9, ry = 0, y = 0) {
    const g = this.ground(x, z);
    this.box(size, size * 0.82, size, x, g + y, z, 'wood', { ry, collide: true, mat: 'wood', tag: 'crate' });
    // Straps.
    this.box(size * 1.01, 0.05, 0.09, x, g + y + size * 0.36, z, 'black', { ry, collide: false });
    return g + y + size * 0.82;
  }

  awning(x: number, z: number, w: number, d: number, ry = 0) {
    const g = this.ground(x, z);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = x + Math.cos(ry) * sx * w * 0.45 + Math.sin(ry) * sz * d * 0.45;
        const pz = z - Math.sin(ry) * sx * w * 0.45 + Math.cos(ry) * sz * d * 0.45;
        this.box(0.08, 2.4, 0.08, px, g, pz, 'metalGrey', { collide: false });
      }
    }
    const cloth = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d, 6, 6),
      new THREE.MeshStandardMaterial({ map: burlapTexture(), color: PALETTE.burlap, side: THREE.DoubleSide, roughness: 1 })
    );
    const pos = cloth.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin((pos.getX(i) / w) * Math.PI) * 0.16 - 0.12);
    cloth.geometry.computeVertexNormals();
    cloth.rotation.x = -Math.PI / 2 + 0.06;
    cloth.rotation.z = ry;
    cloth.position.set(x, g + 2.4, z);
    cloth.castShadow = true;
    this.scene.add(cloth);
  }

  tower(x: number, z: number, height = 5.2, ry = 0) {
    const g = this.ground(x, z);
    const legR = 1.55;
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      const px = x + Math.cos(ry) * sx * legR + Math.sin(ry) * sz * legR;
      const pz = z - Math.sin(ry) * sx * legR + Math.cos(ry) * sz * legR;
      this.box(0.2, height, 0.2, px, g, pz, 'metalGrey', { collide: true, mat: 'metal', tag: 'tower' });
      // Diagonal brace, two per side.
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.09, Math.hypot(height, legR * 2) * 0.98, 0.09), this.mats.metalGrey);
      brace.position.set((px + x) / 2, g + height * 0.48, (pz + z) / 2);
      brace.rotation.z = Math.atan2(px - x, height) * 0.92;
      brace.rotation.x = Math.atan2(pz - z, height) * 0.92;
      brace.castShadow = true;
      this.scene.add(brace);
    }
    const deckY = g + height;
    this.box(3.8, 0.18, 3.8, x, deckY, z, 'metalGrey', { ry, collide: true, mat: 'metal', tag: 'tower' });
    // Railings.
    for (const side of [-1, 1]) {
      for (let i = -1; i <= 1; i++) {
        this.box(0.07, 1.0, 0.07, x + Math.cos(ry) * i * 1.6 + Math.sin(ry) * side * 1.85, deckY + 0.18, z - Math.sin(ry) * i * 1.6 + Math.cos(ry) * side * 1.85, 'metalGrey', { ry, collide: false });
        this.box(0.07, 1.0, 0.07, x + Math.cos(ry) * side * 1.85 + Math.sin(ry) * i * 1.6, deckY + 0.18, z - Math.sin(ry) * side * 1.85 + Math.cos(ry) * i * 1.6, 'metalGrey', { ry, collide: false });
      }
    }
    this.box(3.9, 0.08, 0.08, x, deckY + 1.08, z, 'metalGrey', { ry, collide: false, rz: 0 });
    // Roof.
    this.box(4.4, 0.14, 4.4, x, deckY + 2.6, z, 'metalTan', { ry, collide: false });
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      this.box(0.08, 2.6, 0.08, x + sx * 1.9, deckY + 0.18, z + sz * 1.9, 'metalGrey', { collide: false });
    }
    // Sandbag parapet on the deck.
    this.sandbags(x, z, 0, 5, 2.2, 1);
    this.shadowDecal(x, z, 9, 0.3);
    return deckY;
  }

  humvee(x: number, z: number, ry: number) {
    const g = this.ground(x, z);
    const grp = new THREE.Group();
    grp.position.set(x, g, z);
    grp.rotation.y = ry;
    this.scene.add(grp);
    const add = (w: number, h: number, d: number, px: number, py: number, pz: number, key: MatKey, o: BoxOpts = {}) =>
      this.box(w, h, d, px, py, pz, key, { ...o, parent: grp, collide: false });

    // Chassis + hood.
    add(2.35, 0.7, 5.3, 0, 0.55, 0, 'metalTan');
    add(2.3, 0.75, 1.9, 0, 1.2, 1.55, 'metalTan');
    add(2.2, 0.75, 2.0, 0, 1.2, -0.75, 'metalTan');
    // Cabin with windscreen.
    add(2.28, 0.62, 1.55, 0, 1.92, 0.55, 'metalTan');
    add(2.1, 0.5, 0.06, 0, 1.9, 1.35, 'glass', { rx: -0.18 });
    add(0.06, 0.5, 1.4, 1.15, 1.9, 0.55, 'glass');
    add(0.06, 0.5, 1.4, -1.15, 1.9, 0.55, 'glass');
    // Roof + turret ring.
    add(2.4, 0.12, 2.2, 0, 2.56, -0.1, 'metalTan');
    add(0.9, 0.22, 0.9, 0, 2.66, -0.15, 'metalGrey');
    add(0.12, 0.7, 0.12, 0, 2.9, 0.15, 'metalGrey');
    // Bumpers, grille, lights.
    add(2.5, 0.22, 0.25, 0, 0.55, 2.7, 'metalGrey');
    add(2.2, 0.5, 0.1, 0, 1.0, 2.68, 'black');
    for (const sx of [-1, 1]) {
      add(0.32, 0.22, 0.1, sx * 0.82, 1.3, 2.72, 'light');
      add(0.3, 0.3, 0.12, sx * 0.9, 1.1, -2.7, 'red');
    }
    // Wheels.
    for (const sx of [-1, 1]) {
      for (const sz of [1.5, -1.5]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.4, 16), this.mats.rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * 1.15, 0.55, sz);
        wheel.castShadow = true;
        grp.add(wheel);
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.42, 12), this.mats.metalGrey);
        hub.rotation.z = Math.PI / 2;
        hub.position.set(sx * 1.2, 0.55, sz);
        grp.add(hub);
      }
    }
    // Doors, mirrors, spare tyre.
    for (const sx of [-1, 1]) {
      add(0.06, 0.85, 1.5, sx * 1.19, 1.35, 0.45, 'metalTan');
      add(0.18, 0.1, 0.06, sx * 1.32, 1.85, 1.0, 'metalGrey');
    }
    const spare = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.35, 16), this.mats.rubber);
    spare.rotation.x = Math.PI / 2;
    spare.position.set(0, 1.7, -2.75);
    grp.add(spare);
    this.collision.addBox(x, z, 1.35, 2.8, g, g + 2.7, 'metal', 'vehicle');
    this.shadowDecal(x, z, 8, 0.55);
    return grp;
  }

  wreck(x: number, z: number, ry: number) {
    const g = this.ground(x, z);
    const grp = new THREE.Group();
    grp.position.set(x, g - 0.15, z);
    grp.rotation.y = ry;
    grp.rotation.z = 0.06;
    this.scene.add(grp);
    const add = (w: number, h: number, d: number, px: number, py: number, pz: number, key: MatKey) =>
      this.box(w, h, d, px, py, pz, key, { parent: grp, collide: false });
    add(2.2, 0.5, 4.4, 0, 0.55, 0, 'metalRust');
    add(2.0, 0.7, 1.7, 0, 1.05, 0.9, 'metalRust');
    add(1.7, 0.5, 1.3, 0, 1.75, 0.6, 'metalRust', );
    add(1.75, 0.4, 0.05, 0, 1.55, 1.28, 'black');
    for (const sx of [-1, 1]) {
      for (const sz of [1.3, -1.4]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10), this.mats.rubber);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * 1.05, 0.35, sz);
        grp.add(wheel);
      }
    }
    // Charred, bent panels.
    add(0.08, 0.7, 1.2, 1.12, 1.3, -0.6, 'black').rotation.x = 0.4;
    add(1.6, 0.08, 0.8, 0.2, 1.85, -1.2, 'black').rotation.z = 0.3;
    this.collision.addBox(x, z, 1.3, 2.3, g, g + 1.8, 'metal', 'wreck');
    this.shadowDecal(x, z, 7, 0.5);
  }

  flag(x: number, z: number, height = 6) {
    const g = this.ground(x, z);
    this.box(0.08, height, 0.08, x, g, z, 'metalGrey', { collide: true, mat: 'metal' });
    const geo = new THREE.PlaneGeometry(2.4, 1.45, 16, 8);
    const ftex = signTexture(['SAND VIPERS'], { bg: '#141310', fg: '#d0702a', w: 512, h: 256 });
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uTex: { value: ftex } },
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          float w = sin(p.x * 2.4 + uTime * 3.1) * 0.09 * (p.x + 1.2) + sin(p.y * 3.0 + uTime * 1.7) * 0.03;
          p.z += w;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex;
        varying vec2 vUv;
        void main() {
          vec3 c = texture2D(uTex, vUv).rgb;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      side: THREE.DoubleSide,
    });
    this.flagMats.push(mat);
    const flag = new THREE.Mesh(geo, mat);
    flag.position.set(x + 1.2, g + height - 0.8, z);
    flag.castShadow = true;
    this.scene.add(flag);
  }

  antenna(x: number, z: number, height = 17) {
    const g = this.ground(x, z);
    const base = 1.5;
    // Lattice mast: four tapering legs made of stacked segments.
    const segs = 5;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const w0 = base * (1 - t0 * 0.82), w1 = base * (1 - t1 * 0.82);
      const y = g + height * t0;
      const hseg = height / segs;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.09, hseg + 0.05, 0.09), this.mats.metalGrey);
        leg.position.set(x + sx * (w0 + w1) * 0.25, y + hseg / 2, z + sz * (w0 + w1) * 0.25);
        leg.rotation.z = Math.atan2(sx * (w1 - w0) * 0.5, hseg);
        leg.rotation.x = -Math.atan2(sz * (w1 - w0) * 0.5, hseg);
        leg.castShadow = true;
        this.scene.add(leg);
      }
      // Cross braces.
      for (const side of [-1, 1]) {
        for (const axis of [0, 1]) {
          const br = new THREE.Mesh(new THREE.BoxGeometry(0.05, Math.hypot(hseg, w0 + w1) * 1.02, 0.05), this.mats.metalGrey);
          if (axis === 0) {
            br.position.set(x, y + hseg / 2, z + side * (w0 + w1) * 0.25);
            br.rotation.z = 1.05;
          } else {
            br.position.set(x + side * (w0 + w1) * 0.25, y + hseg / 2, z);
            br.rotation.z = -1.05;
            br.rotation.y = Math.PI / 2;
          }
          this.scene.add(br);
        }
      }
    }
    this.collision.addCyl(x, z, 0.9, g, g + height, 'metal', 'antenna');
    // Dish.
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), this.mats.white);
    dish.position.set(x + base * 0.5, g + height * 0.72, z);
    dish.rotation.set(Math.PI * 0.62, 0, 0.3);
    dish.castShadow = true;
    this.scene.add(dish);
    // Beacon.
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), this.mats.red);
    beacon.position.set(x, g + height + 0.25, z);
    this.scene.add(beacon);
    (beacon as any).beacon = true;
    this.box(0.06, 0.6, 0.06, x, g + height, z, 'metalGrey', { collide: false });
    return beacon;
  }

  powerLine(points: [number, number][], poles = true) {
    const g0 = this.ground(points[0][0], points[0][1]);
    if (poles) {
      for (const [x, z] of points) {
        const g = this.ground(x, z);
        this.box(0.16, 8.4, 0.16, x, g, z, 'wood', { collide: true, mat: 'wood', tag: 'pole' });
        this.box(2.2, 0.12, 0.14, x, g + 7.6, z, 'wood', { collide: false });
        for (const off of [-0.9, 0.9]) {
          this.box(0.1, 0.28, 0.1, x + off, g + 7.65, z, 'glass', { collide: false });
        }
      }
    }
    // Sagging wires.
    for (const off of [-0.9, 0.9]) {
      for (let i = 0; i < points.length - 1; i++) {
        const [ax, az] = points[i];
        const [bx, bz] = points[i + 1];
        const ay = this.ground(ax, az) + 7.9;
        const by = this.ground(bx, bz) + 7.9;
        const curve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(ax + off, ay, az),
          new THREE.Vector3((ax + bx) / 2 + off, (ay + by) / 2 - 0.9, (az + bz) / 2),
          new THREE.Vector3(bx + off, by, bz),
        ]);
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.022, 3, false), this.mats.black);
        this.scene.add(tube);
      }
    }
  }

  tent(x: number, z: number, ry = 0, w = 4.2, d = 5.5) {
    const g = this.ground(x, z);
    const geo = new THREE.CylinderGeometry(w / 2, w / 2, d, 8, 1, false, 0, Math.PI);
    const m = new THREE.Mesh(geo, this.mats.tarp);
    m.rotation.z = Math.PI / 2;
    m.rotation.y = ry;
    m.position.set(x, g + 0.25, z);
    m.scale.y = 0.62;
    m.castShadow = true;
    m.receiveShadow = true;
    this.scene.add(m);
    // End flaps.
    for (const s of [-1, 1]) {
      const flap = new THREE.Mesh(new THREE.CircleGeometry(w / 2, 8, 0, Math.PI), this.mats.tarp);
      flap.position.set(x + Math.cos(ry) * 0 + Math.sin(ry) * 0, g + 0.25, z + s * d * 0.48);
      flap.rotation.y = ry + Math.PI / 2 - (s > 0 ? Math.PI : 0);
      flap.scale.y = 0.62;
      this.scene.add(flap);
    }
    this.collision.addBox(x, z, w / 2, d / 2, g, g + w * 0.3, 'wood', 'tent');
    this.shadowDecal(x, z, w * 1.8, 0.4);
  }

  jerseyBarrier(x: number, z: number, ry: number) {
    const g = this.ground(x, z);
    this.box(2.4, 0.85, 0.62, x, g, z, 'concrete', { ry, collide: true, mat: 'concrete', tag: 'barrier' });
    this.box(2.3, 0.28, 0.5, x, g + 0.85, z, 'concrete', { ry, collide: false });
  }

  hescoWall(x1: number, z1: number, x2: number, z2: number, height = 3.0, gateAt = -1) {
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.round(len / 3.6));
    const ry = Math.atan2(dx, dz);
    for (let i = 0; i < n; i++) {
      if (gateAt >= 0 && Math.abs(i - gateAt) < 1) continue;
      const t = (i + 0.5) / n;
      const px = x1 + dx * t, pz = z1 + dz * t;
      const g = this.ground(px, pz);
      this.box(1.0, height, 3.5, px, g, pz, 'burlap', { ry, collide: true, mat: 'sand', tag: 'hesco' });
      // Top lip.
      this.box(1.06, 0.12, 3.55, px, g + height, pz, 'burlap', { ry, collide: false });
    }
  }

  smokeColumn(x: number, z: number, height = 34) {
    const tex = spriteTexture('dust');
    const g = this.ground(x, z);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: PALETTE.concreteDark,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.NormalBlending,
        fog: true,
      });
      const s = new THREE.Sprite(mat);
      s.position.set(x, g + 2, z);
      s.scale.setScalar(4);
      this.scene.add(s);
      this.smoke.push({ s, phase: i / 16, speed: 0.055 + Math.random() * 0.02, x, z, y: g, drift: (Math.random() - 0.5) * 6 });
    }
    // Base fire glow.
    const flame = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: spriteTexture('flame'), color: PALETTE.accent2, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.85 })
    );
    flame.position.set(x, g + 0.9, z);
    flame.scale.set(1.6, 2.4, 1.6);
    this.scene.add(flame);
    this.flagMats.push(new THREE.ShaderMaterial());
    this.batchList.length;
    this.fireSprites.push({ s: flame, phase: 0 });
  }

  private fireSprites: { s: THREE.Sprite; phase: number }[] = [];

  radioTower(x: number, z: number, height = 32) {
    const g = this.ground(x, z);
    const base = 2.6;
    const segs = 8;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const w0 = base * (1 - t0 * 0.8), w1 = base * (1 - t1 * 0.8);
      const y = g + height * t0;
      const hs = height / segs;
      for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.2, hs + 0.1, 0.2), this.mats.metalGrey);
        leg.position.set(x + sx * (w0 + w1) * 0.25, y + hs / 2, z + sz * (w0 + w1) * 0.25);
        leg.rotation.z = Math.atan2(sx * (w1 - w0) * 0.5, hs);
        leg.rotation.x = -Math.atan2(sz * (w1 - w0) * 0.5, hs);
        leg.castShadow = true;
        this.scene.add(leg);
      }
      for (let r = 0; r < 2; r++) {
        const yy = y + hs * (r * 0.5 + 0.25);
        const ww = (w0 + w1) * 0.5;
        const br = new THREE.Mesh(new THREE.BoxGeometry(ww * 2, 0.1, 0.1), this.mats.metalGrey);
        br.position.set(x, yy, z - ww);
        this.scene.add(br);
        const br2 = br.clone();
        br2.position.z = z + ww;
        this.scene.add(br2);
        const br3 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, ww * 2), this.mats.metalGrey);
        br3.position.set(x - ww, yy, z);
        this.scene.add(br3);
        const br4 = br3.clone();
        br4.position.x = x + ww;
        this.scene.add(br4);
      }
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.07, Math.hypot(hs, w0 + w1) * 1.05, 0.07), this.mats.metalGrey);
      brace.position.set(x + w0 * 0.25, y + hs / 2, z);
      brace.rotation.z = 0.9;
      this.scene.add(brace);
    }
    // Platform, dish and beacon.
    this.box(2.4, 0.14, 2.4, x, g + height * 0.66, z, 'metalGrey', { collide: false });
    const dish = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.45), this.mats.white);
    dish.position.set(x + 1.2, g + height * 0.72, z);
    dish.rotation.set(Math.PI * 0.72, 0, 0.4);
    dish.castShadow = true;
    this.scene.add(dish);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.14, 5, 6), this.mats.metalGrey);
    top.position.set(x, g + height + 2.3, z);
    this.scene.add(top);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), new THREE.MeshBasicMaterial({ color: PALETTE.danger, toneMapped: false }));
    beacon.position.set(x, g + height + 4.9, z);
    this.scene.add(beacon);
    this.collision.addCyl(x, z, 2.2, g, g + height, 'metal', 'radio-tower');
    this.smokeColumn(x + 1.5, z + 1.5, 26);
  }

  finalize() {
    this.mergeStaticBoxes();
    // Sandbags instanced.
    if (this.sandbagBatch.length) {
      const geo = new THREE.CapsuleGeometry(0.24, 0.55, 4, 8);
      geo.rotateZ(Math.PI / 2);
      geo.scale(1, 0.62, 1.15);
      const mat = new THREE.MeshStandardMaterial({ map: burlapTexture(), color: PALETTE.burlap, roughness: 1 });
      const inst = new THREE.InstancedMesh(geo, mat, this.sandbagBatch.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const col = new THREE.Color();
      this.sandbagBatch.forEach((b, i) => {
        q.setFromEuler(b.rot);
        m.compose(b.pos, q, b.scale);
        inst.setMatrixAt(i, m);
        col.setHSL(0.11, 0.12 + this.rng() * 0.08, 0.44 + this.rng() * 0.1);
        inst.setColorAt(i, col);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.instanceColor!.needsUpdate = true;
      this.scene.add(inst);
    }
    if (this.barrelBatch.length) {
      const geo = new THREE.CylinderGeometry(0.35, 0.35, 0.9, 14);
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0.4 });
      const inst = new THREE.InstancedMesh(geo, mat, this.barrelBatch.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3(1, 1, 1);
      const col = new THREE.Color();
      this.barrelBatch.forEach((b, i) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.rot);
        m.compose(b.pos, q, s);
        inst.setMatrixAt(i, m);
        col.set(b.color).offsetHSL(rand(-0.01, 0.01), rand(-0.05, 0.05), rand(-0.06, 0.06));
        inst.setColorAt(i, col);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.instanceColor!.needsUpdate = true;
      this.scene.add(inst);
    }
  }

  private mergeStaticBoxes() {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const origins: THREE.Mesh[] = [];
    for (const m of this.batchList) {
      if (!m.parent) continue;
      m.updateWorldMatrix(true, false);
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      // Normalise attribute sets (all BoxGeometry, but be safe).
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      let arr = byMat.get(mat);
      if (!arr) byMat.set(mat, (arr = []));
      arr.push(g);
      origins.push(m);
    }
    for (const m of origins) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    this.batchList = [];
    for (const [mat, geos] of byMat) {
      if (!geos.length) continue;
      const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'batched-' + (mat as any).type;
      this.scene.add(mesh);
      for (const g of geos) if (g !== merged) g.dispose();
    }
  }

  update(dt: number) {
    this.time += dt;
    for (const f of this.flagMats) if (f.uniforms?.uTime) f.uniforms.uTime.value = this.time;
    for (const p of this.smoke) {
      const t = (this.time * p.speed + p.phase) % 1;
      const spread = 3 + t * 12;
      p.s.position.set(
        p.x + Math.sin(this.time * 0.25 + p.phase * 8) * 2 + t * p.drift,
        p.y + 1 + t * 34,
        p.z + Math.cos(this.time * 0.2 + p.phase * 5) * 2 + t * p.drift * 0.6
      );
      p.s.scale.setScalar(spread);
      (p.s.material as THREE.SpriteMaterial).opacity = Math.sin(t * Math.PI) * 0.26;
    }
    for (const f of this.fireSprites) {
      f.s.scale.set(1.4 + Math.sin(this.time * 12 + f.phase) * 0.25, 2.1 + Math.sin(this.time * 16) * 0.35, 1.4);
    }
  }
}

/* ================================================================== */
/* Level                                                               */
/* ================================================================== */

export class Level {
  scene: THREE.Scene;
  builder: LevelBuilder;

  constructor(hf: Heightfield, collision: CollisionWorld, scene: THREE.Scene, buildLegacySites = true) {
    this.builder = new LevelBuilder(hf, collision, scene);
    this.scene = scene;
    // Monuments in the open world are built by the monuments manager; only the
    // ambient dressing stays here. The legacy valley sites remain available
    // for the old single-valley smoke tests.
    if (buildLegacySites) {
      this.buildFOB(hf);
      this.buildCheckpoint(hf);
      this.buildCompound(hf);
      this.buildRidge(hf);
      this.buildVillage(hf);
    }
    this.buildAmbient(hf);
    this.builder.finalize();
  }

  update(dt: number) {
    this.builder.update(dt);
  }

  private buildFOB(hf: Heightfield) {
    const b = this.builder;
    const { x: fx, z: fz } = LOCATIONS.spawn;
    // Overwatch nest on the ridge edge.
    b.sandbags(fx - 8, fz - 10, Math.PI * 0.5, 7, 3.6, 3);
    b.sandbags(fx - 14, fz - 8, Math.PI, 5, 2.2, 2);
    b.sign(['FOB KILO', 'FORWARD OPERATING BASE'], fx - 17, hf.height(fx - 17, fz + 8) + 2.2, fz + 8, Math.PI * 0.35, 2.6, 1.1, { bg: '#c9b184' });
    b.tent(fx - 12, fz + 14, 0.4);
    b.tent(fx + 12, fz + 10, -0.5);
    b.tower(fx + 14, fz + 12, 4.8);
    b.humvee(fx - 14, fz - 10, Math.PI * 0.15);
    b.crate(fx + 7, fz - 3, 0.8, 0.2);
    b.crate(fx + 8, fz - 4.2, 0.7, -0.3, 0.66);
    b.crate(fx + 11.5, fz - 3.5, 0.9, 0.1);
    b.barrel(fx + 9, fz - 6);
    b.barrel(fx + 10, fz - 6.8, PALETTE.metalGrey);
    b.antenna(fx + 15, fz + 2, 9);
    b.sign(['7.62 MM', 'AMMO'], fx + 6.2, hf.height(fx + 6.2, fz - 3) + 1.5, fz - 3.5, Math.PI, 0.8, 0.5, { bg: '#6f7350', fg: '#efe6c8' });
    // Sniper rest marker.
    b.box(1.4, 0.12, 0.6, fx + 1.8, hf.height(fx + 1.8, fz - 5.2) + 1.02, fz - 5.2, 'wood', { collide: false });
    // Water trailer at the FOB.
    const wx = fx - 12, wz = fz + 2;
    const wg = hf.height(wx, wz);
    b.box(2.6, 1.1, 1.2, wx, wg + 0.5, wz, 'metalGrey', { collide: true, mat: 'metal', tag: 'water' });
    b.box(2.2, 0.3, 1.0, wx, wg + 1.6, wz, 'metalTan', { collide: false });
    b.box(0.24, 0.08, 0.24, wx + 1.1, wg + 0.2, wz + 0.7, 'black', { collide: false });
    b.sign(['WATER', 'POTABLE'], wx, wg + 1.7, wz + 0.62, 0, 1.2, 0.5, { bg: '#4f7d8a', fg: '#eef3ef' });
    b.powerLine([[fx + 20, fz + 6], [fx + 18, fz - 30], [fx + 30, fz - 62]]);
    b.shadowDecal(fx - 14, fz - 10, 9, 0.4);
  }

  private buildCheckpoint(hf: Heightfield) {
    const b = this.builder;
    const { x, z } = LOCATIONS.checkpoint;
    // Jersey barriers angled across the road.
    b.jerseyBarrier(x + 2, z + 3, 0.2);
    b.jerseyBarrier(x - 1, z + 5.5, 0.12);
    b.jerseyBarrier(x + 6, z + 1, 0.9);
    b.sandbags(x - 7, z - 3, Math.PI * 0.4, 7, 3.0, 3);
    // Guard shack.
    const gy = hf.height(x + 9, z - 6);
    b.box(4.2, 2.6, 3.2, x + 9, gy, z - 6, 'concrete', { collide: true, mat: 'concrete', tag: 'shack' });
    b.box(4.6, 0.18, 3.6, x + 9, gy + 2.6, z - 6, 'metalTan', { collide: false });
    b.box(1.1, 1.0, 0.06, x + 9, gy + 1.35, z - 4.38, 'glass', { collide: false });
    b.box(0.05, 2.0, 0.9, x + 6.94, gy + 0.3, z - 6, 'black', { collide: false });
    b.sign(['CHECKPOINT', '7-ALPHA'], x + 9, gy + 2.15, z - 4.35, 0, 1.4, 0.7, { bg: '#d4c097', fg: '#2a2115' });
    b.tent(x - 12, z + 6, 0.7);
    b.crate(x + 4, z - 3, 0.8, 0.4);
    b.crate(x + 4.9, z - 2.2, 0.7, 0.2);
    b.barrel(x + 2, z - 5);
    b.barrel(x + 3, z - 5.6, PALETTE.wood);
    b.sign(['RESTRICTED', 'AREA'], x - 3, hf.height(x - 3, z + 7) + 1.6, z + 7, 0.1, 1.5, 0.75, { bg: '#b33a26', fg: '#f4ead2' });
    b.box(0.1, 2.4, 0.1, x - 3, hf.height(x - 3, z + 7), z + 7.02, 'metalGrey', { collide: false });
    b.powerLine([[x - 18, z - 4], [x - 6, z - 2], [x + 12, z + 2], [x + 30, z + 4]]);
    // Abandoned truck off the road.
    b.wreck(x + 18, z + 12, 0.5);
    b.shadowDecal(x, z, 14, 0.25);
  }

  private buildCompound(hf: Heightfield) {
    const b = this.builder;
    const cx = LOCATIONS.compound.x, cz = LOCATIONS.compound.z;
    const H = hf.height(cx, cz);
    const W = 34, D = 27;
    // Concrete pad.
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(W * 2, D * 2),
      new THREE.MeshStandardMaterial({ map: concreteTexture(), color: PALETTE.concrete, roughness: 0.95 })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.set(cx, H + 0.03, cz);
    pad.receiveShadow = true;
    this.scene.add(pad);

    // HESCO perimeter with a gate on the south side (facing the player).
    const gz = cz + D - 2;
    b.hescoWall(cx - W, cz - D, cx + W, cz - D, 2.3);
    b.hescoWall(cx - W, cz - D, cx - W, cz + D, 2.3);
    b.hescoWall(cx + W, cz - D, cx + W, cz + D, 2.3);
    // South wall split around the gate.
    b.hescoWall(cx - W, gz, cx - 5, gz, 2.3);
    b.hescoWall(cx + 5, gz, cx + W, gz, 2.3);
    // Gate frame + arm.
    for (const s of [-1, 1]) {
      b.box(0.5, 4.4, 0.5, cx + s * 5, H, gz, 'metalGrey', { collide: true, mat: 'metal', tag: 'gate' });
      b.box(0.7, 0.3, 0.7, cx + s * 5, H + 4.4, gz, 'metalGrey', { collide: false });
      b.box(0.5, 0.12, 0.22, cx + s * 5, H + 3.2, gz - 0.4, 'light', { collide: false });
    }
    b.box(10, 0.35, 0.3, cx, H + 3.9, gz, 'metalGrey', { collide: false });
    const arm = b.box(8.2, 0.22, 0.24, cx, H + 1.0, gz, 'red', { collide: false });
    arm.rotation.z = 0.18;
    b.sign(['OUTPOST', 'KILO'], cx, H + 5.2, gz + 0.05, 0, 4.2, 1.6, { bg: '#17150f', fg: '#e0a24a' });
    // Warning stripes on the gate posts.
    for (const s of [-1, 1]) {
      const sgn = b.sign([''], cx + s * 5, H + 2.2, gz + 0.28, 0, 0.42, 3.0, { hazard: true, bg: '#d8b13c' });
    }

    // Towers, including two gate towers that frame the entrance.
    b.tower(cx - W + 5, cz - D + 5, 5.8);
    b.tower(cx + W - 5, cz - D + 5, 5.8);
    b.tower(cx + W - 5, cz + D - 5, 4.6);
    b.tower(cx - 12, gz - 3, 5.2);
    b.tower(cx + 12, gz - 3, 5.2);

    // HQ building.
    const hx = cx - 12, hz = cz - 14;
    const hg = hf.height(hx, hz);
    // Hollow command post with a walk-in doorway.
    b.box(16, 0.12, 10, hx, hg, hz, 'concreteDark', { collide: false });
    b.box(16, 6.4, 0.4, hx, hg, hz - 5, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
    b.box(0.4, 6.4, 10, hx - 8, hg, hz, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
    b.box(0.4, 6.4, 10, hx + 8, hg, hz, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
    b.box(6.9, 6.4, 0.4, hx - 4.55, hg, hz + 5, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
    b.box(6.9, 6.4, 0.4, hx + 4.55, hg, hz + 5, 'concrete', { collide: true, mat: 'concrete', tag: 'building' });
    b.box(2.4, 3.9, 0.4, hx, hg + 2.5, hz + 5, 'concrete', { collide: false });
    b.box(16.6, 0.25, 10.6, hx, hg + 6.4, hz, 'concreteDark', { collide: false });
    // Windows.
    for (const sx of [-6, -4.6, 4.6, 6]) {
      b.box(1.1, 1.0, 0.08, hx + sx, hg + 4.4, hz + 5.22, 'glass', { collide: false });
      b.box(1.1, 1.0, 0.08, hx + sx, hg + 1.9, hz + 5.22, 'glass', { collide: false });
    }
    // Interior: command desk, screen, fuel cell cradle, ceiling light.
    b.box(2.8, 0.9, 1.1, hx, hg, hz - 2.6, 'metalGreen', { collide: true, mat: 'metal', tag: 'desk' });
    b.box(1.5, 0.62, 0.06, hx, hg + 1.0, hz - 2.1, 'black', { collide: false });
    b.box(1.4, 0.52, 0.02, hx, hg + 1.0, hz - 2.06, 'light', { collide: false });
    const cell = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.5, 12), this.builder.mats.metalGrey);
    cell.position.set(hx + 0.95, hg + 1.2, hz - 2.55);
    this.scene.add(cell);
    const cellGlow = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.12, 12), this.builder.mats.light);
    cellGlow.position.set(hx + 0.95, hg + 1.3, hz - 2.55);
    (cellGlow as any).name = 'fuelcellGlow';
    this.scene.add(cellGlow);
    (cell as any).name = 'fuelcell';
    const inner = new THREE.PointLight(PALETTE.lampGlow, 5.5, 14, 2);
    inner.position.set(hx, hg + 3.4, hz - 1);
    this.scene.add(inner);
    b.box(2.2, 0.05, 0.24, hx, hg + 5.9, hz - 1, 'light', { collide: false });
    b.sign(['COMMAND POST', 'KILO 07'], hx, hg + 3.1, hz + 5.22, 0, 2.4, 0.9, { bg: '#1c1c17', fg: '#d6c8a4' });
    b.sign(['AUTHORIZED', 'PERSONNEL ONLY'], hx - 3.9, hg + 2.2, hz + 5.22, 0, 1.4, 0.7, { bg: '#b33a26', fg: '#f4ead2' });
    // Roof details: AC units, antenna, parapet.
    for (let i = 0; i < 3; i++) b.box(1.4, 0.7, 1.0, hx - 5 + i * 4.4, hg + 6.65, hz - 2.6, 'metalGrey', { collide: false });
    b.antenna(hx + 6, hz - 3.0, 7);
    // External stairs are represented by a ladder (visual only).
    for (let i = 0; i < 8; i++) b.box(0.9, 0.08, 0.06, hx + 7.2, hg + 0.4 + i * 0.8, hz + 5.1, 'metalGrey', { collide: false });

    // Barracks hut.
    const bx = cx + 17, bz = cz - 17;
    const bg = hf.height(bx, bz);
    b.box(9, 3.2, 6.5, bx, bg, bz, 'wood', { collide: true, mat: 'wood', tag: 'building' });
    b.box(9.6, 0.2, 7.1, bx, bg + 3.2, bz, 'metalTan', { collide: false });
    b.box(1.1, 2.2, 0.08, bx - 2, bg + 0.02, bz + 3.28, 'black', { collide: false });
    b.box(1.4, 0.9, 0.08, bx + 2.4, bg + 1.5, bz + 3.28, 'glass', { collide: false });
    b.sign(['BARRACKS', 'B-2'], bx + 2.5, bg + 2.55, bz + 3.3, 0, 1.2, 0.5, { bg: '#c9b184' });
    // Bench + gear outside.
    b.box(2.2, 0.1, 0.5, bx - 4.4, bg + 0.5, bz + 4.0, 'wood', { collide: false });
    b.crate(bx - 5.2, bz + 4.4, 0.7, 0.2);

    // Containers.
    b.container(cx + 20, cz + 4, 0.08, 0, 'tan');
    b.container(cx + 20, cz + 4, 0.08, 1, 'tan');
    b.container(cx + 20, cz + 9.4, 0.08, 0, 'rust');
    b.container(cx + 20, cz + 9.4, 0.08, 1, 'green');
    b.container(cx - 24, cz + 6, -0.06, 0, 'rust');
    b.container(cx - 26, cz + 2.0, 0.42, 0, 'green');

    // Fuel depot.
    for (let i = 0; i < 2; i++) {
      const fx = cx - 23 + i * 2.8, fz = cz - 10;
      const fg = hf.height(fx, fz);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 4.2, 18), this.builder.mats.metalTan);
      tank.position.set(fx, fg + 2.2, fz);
      tank.rotation.z = Math.PI / 2;
      tank.castShadow = true;
      this.scene.add(tank);
      for (const s of [-1, 1]) b.box(0.25, 1.0, 0.25, fx + s * 0.95, fg, fz, 'metalGrey', { collide: false });
      b.collision.addCyl(fx, fz, 1.4, fg + 1.6, fg + 3.0, 'metal', 'tank');
      b.sign(['FUEL', 'FLAMMABLE'], fx, fg + 2.2, fz + 1.38, 0, 1.1, 0.55, { bg: '#b33a26', fg: '#f4ead2' });
    }
    b.sign(['NO SMOKING'], cx - 23, hf.height(cx - 23, cz - 7) + 1.7, cz - 7.0, 0, 1.4, 0.55, { bg: '#d8b13c', fg: '#20180f' });
    b.barrel(cx - 20, cz - 13, PALETTE.red);
    b.barrel(cx - 19, cz - 13.8, PALETTE.red);

    // Vehicle bay + generator.
    b.humvee(cx + 6, cz - 18, -0.2);
    const genX = cx + 12, genZ = cz - 8;
    const gg = hf.height(genX, genZ);
    b.box(1.8, 1.0, 1.1, genX, gg, genZ, 'metalGrey', { collide: true, mat: 'metal', tag: 'generator' });
    b.box(0.7, 0.55, 0.05, genX - 0.3, gg + 0.3, genZ + 0.58, 'black', { collide: false });
    b.box(0.5, 0.08, 1.4, genX, gg + 1.0, genZ, 'metalGrey', { collide: false });
    b.barrel(genX + 2, genZ + 0.3, PALETTE.metalGreen);
    b.barrel(genX + 2.8, genZ - 0.2, PALETTE.metalGreen);

    // Ammo crates and sandbag nests.
    b.sandbags(cx - 16, cz + 15, Math.PI * 0.35, 6, 2.4, 3);
    b.sandbags(cx + 14, cz + 16, Math.PI * 0.7, 6, 2.4, 3);
    b.sandbags(cx + 2, cz - 20, Math.PI * 1.2, 6, 2.6, 2);
    b.crate(cx + 12, cz + 13, 0.9, 0.3);
    b.crate(cx + 13, cz + 14.3, 0.75, 0.7);
    b.crate(cx - 3, cz + 13, 0.85, 0.4);
    b.crate(cx - 4.1, cz + 12.2, 0.9, 0.1);
    b.crate(cx + 4, cz + 12, 0.7, 0.9);
    b.barrel(cx + 8, cz + 12);
    b.barrel(cx + 8.9, cz + 12.9, PALETTE.metalGreen);
    b.barrel(cx - 6, cz + 14, PALETTE.wood);
    // Tents.
    b.tent(cx + 8, cz + 18, 0.1);
    b.tent(cx - 8, cz + 19, -0.15);

    // Antenna mast + flags.
    b.antenna(cx - 8, cz - 20, 20);
    b.radioTower(cx + 6, cz - 18, 32);
    b.smokeColumn(cx + 21, cz + 18, 34);
    b.flag(cx + 2, cz + D - 4, 7);
    b.flag(cx - W + 3, cz - D + 3, 5.5);

    // Radar / comms.
    const rx = cx + 26, rz = cz - 16;
    b.antenna(rx, rz, 8);
    b.box(1.2, 1.2, 1.2, rx + 2.4, hf.height(rx + 2.4, rz), rz, 'metalGrey', { collide: true, mat: 'metal' });

    // Light poles.
    for (const [px, pz] of [[cx - 18, cz + 10], [cx + 16, cz + 2], [cx, cz - 4]]) {
      const pg = hf.height(px, pz);
      b.box(0.14, 6.2, 0.14, px, pg, pz, 'metalGrey', { collide: true, mat: 'metal' });
      b.box(0.9, 0.12, 0.35, px + 0.4, pg + 6.1, pz, 'metalGrey', { collide: false });
      b.box(0.55, 0.1, 0.25, px + 0.4, pg + 6.0, pz, 'light', { collide: false });
      b.box(0.3, 0.3, 0.3, px, pg + 6.25, pz, 'metalGrey', { collide: false });
    }

    // Tyre stack + misc detail.
    for (let i = 0; i < 4; i++) {
      const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.18, 6, 14), this.builder.mats.rubber);
      tyre.rotation.x = Math.PI / 2;
      tyre.position.set(cx + 25, hf.height(cx + 25, cz + 20) + 0.12 + i * 0.3, cz + 20);
      tyre.castShadow = true;
      this.scene.add(tyre);
    }
    // Ammo belt on a crate (tiny detail).
    b.sign(['7.62 NATO', 'LINKED'], cx + 12, hf.height(cx + 12, cz + 13) + 0.65, cz + 13.46, 0, 0.7, 0.35, { bg: '#6f7350', fg: '#efe6c8' });

    b.powerLine([[cx + 26, cz + 20], [cx + 34, cz - 10], [cx + 40, cz - 55]]);
    b.shadowDecal(cx, cz, 40, 0.18);
  }

  private buildRidge(hf: Heightfield) {
    const b = this.builder;
    const { x, z } = LOCATIONS.ridge;
    const g = hf.height(x, z);
    // Sandbagged gun pit.
    b.sandbags(x + 6, z + 2, Math.PI * 0.62, 8, 3.8, 3);
    b.sandbags(x - 6, z + 6, Math.PI * 1.35, 6, 2.6, 2);
    // Twin AA gun.
    const baseY = g;
    b.box(2.6, 0.5, 2.6, x, baseY, z, 'metalGreen', { collide: true, mat: 'metal', tag: 'aa' });
    b.box(1.2, 0.9, 1.2, x, baseY + 0.5, z, 'metalGreen', { collide: false });
    b.box(1.4, 0.8, 2.0, x, baseY + 1.1, z, 'metalGreen', { collide: false });
    for (const s of [-1, 1]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 3.8, 10), this.builder.mats.metalGrey);
      barrel.rotation.x = Math.PI / 2 - 0.55;
      barrel.position.set(x + s * 0.35, baseY + 2.2, z - 1.5);
      barrel.castShadow = true;
      this.scene.add(barrel);
      const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.4, 8), this.builder.mats.metalGrey);
      brake.rotation.x = Math.PI / 2 - 0.55;
      brake.position.set(x + s * 0.35, baseY + 2.85, z - 3.15);
      this.scene.add(brake);
    }
    // Ammo boxes / radar dish / tents.
    b.crate(x + 4.4, z - 2, 1.0, 0.2);
    b.crate(x + 5.2, z - 3.2, 0.8, 0.8);
    b.crate(x - 4.2, z - 2.4, 0.9, -0.2);
    b.barrel(x - 5, z - 4);
    b.barrel(x - 5.8, z - 3.2, PALETTE.metalGreen);
    b.tent(x + 10, z + 10, 0.5);
    b.tent(x - 11, z + 4, -0.3);
    b.antenna(x - 10, z - 12, 10);
    b.sign(['AA BATTERY', 'SECTOR 3'], x, hf.height(x, z + 11) + 3.0, z + 11, 0, 2.0, 0.8, { bg: '#2a2822', fg: '#d9c796' });
    b.box(0.12, 3.0, 0.12, x - 1.0, hf.height(x, z + 11), z + 11.02, 'metalGrey', { collide: false });
    b.box(0.12, 3.0, 0.12, x + 1.0, hf.height(x, z + 11), z + 11.02, 'metalGrey', { collide: false });
    b.jerseyBarrier(x + 2, z + 10, 0.1);
    b.jerseyBarrier(x + 5, z + 9.4, 0.2);
    b.powerLine([[x - 18, z + 16], [x - 2, z + 18], [x + 16, z + 20]]);
    b.shadowDecal(x, z, 12, 0.35);
  }

  private buildVillage(hf: Heightfield) {
    const b = this.builder;
    const { x, z } = LOCATIONS.village;
    const buildings: [number, number, number][] = [
      [x - 8, z - 4, 0.2],
      [x + 10, z + 6, -0.4],
      [x + 3, z - 16, 0.9],
    ];
    for (const [bx, bz, ry] of buildings) {
      const g = hf.height(bx, bz);
      // Ruined mud-brick shell: four walls, some missing.
      b.box(7, 3.2, 0.45, bx, g, bz + 3.2, 'dirt', { ry, collide: true, mat: 'stone', tag: 'ruin' });
      b.box(0.45, 3.2, 6.4, bx - 3.3, g, bz, 'dirt', { ry, collide: true, mat: 'stone', tag: 'ruin' });
      b.box(0.45, 1.4, 6.4, bx + 3.3, g, bz, 'dirt', { ry, collide: true, mat: 'stone', tag: 'ruin' });
      b.box(7, 0.5, 6.6, bx, g + 3.1, bz, 'dirt', { ry, collide: true, mat: 'stone', tag: 'ruin' });
      b.box(2.0, 2.2, 0.1, bx - 1.4, g, bz + 3.45, 'black', { ry, collide: false });
      b.box(0.8, 0.9, 0.1, bx + 1.5, g + 1.4, bz + 3.45, 'black', { ry, collide: false });
    }
    // Well.
    const wx = x, wz = z + 8;
    const wg = hf.height(wx, wz);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.9, 14, 1, true), this.builder.mats.concreteDark);
    ring.position.set(wx, wg + 0.45, wz);
    ring.castShadow = true;
    this.scene.add(ring);
    b.collision.addCyl(wx, wz, 1.2, wg, wg + 0.9, 'stone', 'well');
    b.box(0.12, 2.4, 0.12, wx - 0.8, wg, wz, 'wood', { collide: false });
    b.box(0.12, 2.4, 0.12, wx + 0.8, wg, wz, 'wood', { collide: false });
    b.box(1.9, 0.14, 0.14, wx, wg + 2.3, wz, 'wood', { collide: false });
    // Low boundary walls.
    b.stand(6, 1.0, 0.5, x - 16, z - 12, 'dirt', { ry: 0.4, collide: true, mat: 'stone' });
    b.stand(5, 0.8, 0.5, x + 16, z + 2, 'dirt', { ry: 1.1, collide: true, mat: 'stone' });
    b.barrel(x + 2, z + 12, PALETTE.wood);
    b.crate(x - 2, z + 13, 0.8, 0.4);
    b.wreck(x + 20, z - 8, 1.0);
  }

  private buildAmbient(hf: Heightfield) {
    const b = this.builder;
    // Lone shacks / wrecks between objectives for cover and landmarks.
    b.wreck(44, 40, 0.7);
    b.wreck(-30, -40, 2.1);
    b.stand(4.5, 2.6, 3.4, -56, 44, 'wood', { ry: 0.4, collide: true, mat: 'wood', tag: 'shed' });
    b.stand(5.2, 0.2, 4.0, -56, 44, 'metalRust', { y: 2.6, ry: 0.4, collide: false });
    b.sign(['DANGER', 'MINES'], -56, hf.height(-56, 44) + 1.6, 46.3, 0.4, 1.4, 0.7, { bg: '#b33a26', fg: '#f4ead2' });
    b.sandbags(30, -82, Math.PI * 0.2, 5, 2.0, 2);
    b.crate(31, -84, 0.8, 0.2);
    b.barrel(29, -84.5);
    b.stand(3.0, 2.2, 2.2, -92, -170, 'concrete', { ry: 0.2, collide: true, mat: 'concrete', tag: 'shack' });
    b.stand(3.5, 0.2, 2.6, -92, -170, 'metalRust', { y: 2.2, collide: false });
    b.powerLine([[30, 60], [10, 10], [-10, -60], [-6, -120], [4, -165]], false);
    // Distant watch posts.
    b.stand(1.6, 3.0, 1.6, 152, -110, 'concrete', { collide: true, mat: 'concrete', tag: 'post' });
    b.stand(2.2, 0.2, 2.2, 152, -110, 'metalRust', { y: 3.0, collide: false });
  }
}
