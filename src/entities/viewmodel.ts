import * as THREE from 'three';
import { Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Player } from './player';
import { Weapon } from './weapon';
import { clamp, clamp01, damp, easeInOutCubic, lerp, smoothstep } from '../core/utils';
import { spriteTexture } from '../core/textures';

type MatMap = Record<string, THREE.Material>;

export type MeleeTool = 'bare' | 'hands' | 'rock' | 'hatchet' | 'pickaxe';

interface Pose {
  pos: THREE.Vector3;
  rot: THREE.Euler;
}

interface GunRig {
  group: THREE.Group;
  hip: Pose;
  ads: Pose;
  sprint: Pose;
  mag: THREE.Object3D | null;
  magBaseY: number;
  bolt: THREE.Object3D | null;
  muzzle: THREE.Object3D;
  port: THREE.Object3D;
  /** True aim point (front post top, bead or optic centre) in rig space. */
  sight: THREE.Object3D;
  flash: THREE.Sprite;
  flashLight: THREE.PointLight;
  flashT: number;
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();

export class ViewModel {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  rigs: Record<string, GunRig> = {};
  active: GunRig | null = null;
  envReady = false;

  private swayX = 0;
  private swayY = 0;
  private swayVX = 0;
  private swayVY = 0;
  private prevYaw = 0;
  private prevPitch = 0;
  private firstFrame = true;
  private recoil = 0;
  private recoilVel = 0;
  private recoilYaw = 0;
  private recoilYawVel = 0;
  private recoilK = 240;
  private recoilC = 26;
  private time = 0;
  private bobPhase = 0;
  private lower = 1;
  private casings: { mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3; life: number }[] = [];
  private casingPool: THREE.Mesh[] = [];
  private mats: MatMap;
  meleeActive = false;
  vmVisible = true;
  private meleeTool: MeleeTool = 'rock';
  private meleeGroups: Record<MeleeTool, THREE.Group> = {} as any;
  private handsFists: THREE.Group[] = [];
  private meleeSwing = 0;
  private meleeTime = 0;

  constructor(mainCamera: THREE.PerspectiveCamera) {
    this.camera = new THREE.PerspectiveCamera(76, 1, 0.01, 5);
    this.camera.position.set(0, 0, 0);
    this.scene.add(this.camera);

    this.mats = {
      black: new THREE.MeshStandardMaterial({ color: 0x1d1f20, roughness: 0.62, metalness: 0.28 }),
      polymer: new THREE.MeshStandardMaterial({ color: 0x2b2e2f, roughness: 0.72, metalness: 0.08 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x303436, roughness: 0.42, metalness: 0.72 }),
      gunmetal: new THREE.MeshStandardMaterial({ color: 0x3c4043, roughness: 0.34, metalness: 0.92 }),
      steel: new THREE.MeshStandardMaterial({ color: 0x9aa0a3, roughness: 0.24, metalness: 1.0 }),
      steelDark: new THREE.MeshStandardMaterial({ color: 0x585e62, roughness: 0.38, metalness: 0.96 }),
      tan: new THREE.MeshStandardMaterial({ color: 0x8a7a58, roughness: 0.74, metalness: 0.03 }),
      tanDark: new THREE.MeshStandardMaterial({ color: 0x625640, roughness: 0.8, metalness: 0.03 }),
      olive: new THREE.MeshStandardMaterial({ color: 0x4b4d3a, roughness: 0.8, metalness: 0.06 }),
      wood: new THREE.MeshStandardMaterial({ color: 0x6a4528, roughness: 0.62, metalness: 0.0 }),
      woodDark: new THREE.MeshStandardMaterial({ color: 0x472c19, roughness: 0.7, metalness: 0.0 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x121313, roughness: 0.96, metalness: 0.0 }),
      lens: new THREE.MeshPhysicalMaterial({
        color: 0x1a3340, roughness: 0.04, metalness: 0.9, envMapIntensity: 2.0,
        emissive: 0x0a2230, emissiveIntensity: 0.6,
      }),
      glass: new THREE.MeshPhysicalMaterial({
        color: 0x2a4b58, roughness: 0.05, metalness: 0.4, transparent: true, opacity: 0.28,
        envMapIntensity: 2.4, depthWrite: false,
      }),
      red: new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false }),
      amber: new THREE.MeshBasicMaterial({ color: 0xffb35a }),
      glove: new THREE.MeshStandardMaterial({ color: 0x33342c, roughness: 0.95, metalness: 0 }),
      glovePad: new THREE.MeshStandardMaterial({ color: 0x26271f, roughness: 0.9 }),
      sleeve: new THREE.MeshStandardMaterial({ color: 0x746a4e, roughness: 0.96 }),
      sleeveCuff: new THREE.MeshStandardMaterial({ color: 0x5b5440, roughness: 0.96 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xc79845, roughness: 0.24, metalness: 1 }),
      white: new THREE.MeshStandardMaterial({ color: 0xd8d3c2, roughness: 0.7 }),
      hazard: new THREE.MeshStandardMaterial({ color: 0xd0a630, roughness: 0.65 }),
    };

    this.buildSniper();
    this.buildRifle();
    this.buildSmg();
    this.buildShotgun();
    this.buildDmr();
    this.buildPistol();
    this.buildRevolver();
    this.buildMelee();
    this.buildCasingPool();

    // Lighting for the viewmodel only.
    const sun = new THREE.DirectionalLight(0xffdfbc, 2.4);
    sun.position.set(0.5, 1.0, 0.7);
    this.scene.add(sun);
    const hemi = new THREE.HemisphereLight(0xc8d7e4, 0xa98a62, 1.3);
    this.scene.add(hemi);
    const fill = new THREE.PointLight(0xffe4c0, 3.0, 2.4, 2);
    fill.position.set(0.25, 0.25, 0.35);
    this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0x86a7c8, 0.9);
    rim.position.set(0.8, -0.2, -0.8);
    this.scene.add(rim);
    // Warm edge light from the muzzle side so the profile reads in ADS.
    const edge = new THREE.DirectionalLight(0xffd9a0, 1.1);
    edge.position.set(-0.7, 0.35, -0.9);
    this.scene.add(edge);

    this.activate('sniper');
    this.prevYaw = mainCamera.rotation.y;
    this.prevPitch = mainCamera.rotation.x;
  }

  setVisible(v: boolean) {
    this.vmVisible = v;
  }

  setEnvironment(env: THREE.Texture) {
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.9;
    this.envReady = true;
  }

  resize(aspect: number, fov: number) {
    this.camera.aspect = aspect;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  private mat(key: string) {
    return this.mats[key] ?? this.mats.black;
  }

  private add(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  }

  private box(g: THREE.Object3D, mat: string, w: number, h: number, d: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    return this.add(g, new THREE.BoxGeometry(w, h, d), this.mat(mat), x, y, z, rx, ry, rz);
  }

  private cylZ(g: THREE.Object3D, mat: string, r1: number, r2: number, len: number, x: number, y: number, z: number, seg = 16) {
    return this.add(g, new THREE.CylinderGeometry(r1, r2, len, seg), this.mat(mat), x, y, z, Math.PI / 2, 0, 0);
  }

  private cylX(g: THREE.Object3D, mat: string, r1: number, r2: number, len: number, x: number, y: number, z: number, seg = 12) {
    return this.add(g, new THREE.CylinderGeometry(r1, r2, len, seg), this.mat(mat), x, y, z, 0, 0, Math.PI / 2);
  }

  private cylY(g: THREE.Object3D, mat: string, r1: number, r2: number, len: number, x: number, y: number, z: number, seg = 12) {
    return this.add(g, new THREE.CylinderGeometry(r1, r2, len, seg), this.mat(mat), x, y, z);
  }

  private rbox(g: THREE.Object3D, mat: string, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.006, seg = 2, rx = 0, ry = 0, rz = 0) {
    const radius = Math.max(0.001, Math.min(r, Math.min(w, h, d) * 0.44));
    return this.add(g, new RoundedBoxGeometry(w, h, d, seg, radius), this.mat(mat), x, y, z, rx, ry, rz);
  }

  private torus(g: THREE.Object3D, mat: string, radius: number, tube: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, arc = Math.PI * 2) {
    return this.add(g, new THREE.TorusGeometry(radius, tube, 8, 24, arc), this.mat(mat), x, y, z, rx, ry, rz);
  }

  /** A row of Picatinny rail slots along Z. */
  private rail(g: THREE.Object3D, mat: string, width: number, y: number, z0: number, z1: number, step = 0.021) {
    const n = Math.max(2, Math.floor(Math.abs(z1 - z0) / step));
    for (let i = 0; i <= n; i++) {
      const z = z0 + (i / n) * (z1 - z0);
      this.box(g, mat, width, 0.007, step * 0.52, 0, y, z);
    }
  }

  private screw(g: THREE.Object3D, x: number, y: number, z: number, axis: 'x' | 'y' | 'z' = 'x', mat = 'steel') {
    if (axis === 'x') this.cylX(g, mat, 0.004, 0.004, 0.006, x, y, z, 8);
    else if (axis === 'y') this.cylY(g, mat, 0.004, 0.004, 0.006, x, y, z, 8);
    else this.cylZ(g, mat, 0.004, 0.004, 0.006, x, y, z, 8);
  }

  private makeRig(id: string, group: THREE.Group, hip: Pose, ads: Pose, sprint: Pose, sightPoint = new THREE.Vector3()): GunRig {
    group.scale.setScalar(0.5);
    // Pull the hip/sprint silhouette back and down so it frames the world
    // instead of swallowing the lower-right quadrant.
    hip.pos.set(hip.pos.x * 1.12 + 0.03, hip.pos.y * 1.12 - 0.035, hip.pos.z - 0.12);
    sprint.pos.set(sprint.pos.x * 1.1 + 0.03, sprint.pos.y * 1.1 - 0.03, sprint.pos.z - 0.09);
    // Align the actual sight (dot, post or optic centre) with the camera axis,
    // at a realistic eye relief, so the sight picture is truthful: the round
    // leaves the camera axis and the sight sits exactly on it.
    ads.pos.set(-sightPoint.x * group.scale.x, -sightPoint.y * group.scale.y, ads.pos.z * 1.7);
    // Cleaner models and fewer draw calls: bake every static mesh of a group
    // into one mesh per material (animated parts live in their own groups).
    this.mergeStaticMeshes(group);
    this.scene.add(group);
    const flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: spriteTexture('muzzle'),
        color: 0xffdca0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        toneMapped: false,
      })
    );
    flash.visible = false;
    flash.scale.setScalar(0.25);
    const flashLight = new THREE.PointLight(0xffc477, 0, 1.2, 2);
    group.add(flashLight);
    const sight = new THREE.Object3D();
    sight.position.copy(sightPoint);
    group.add(sight);
    const rig: GunRig = {
      group, hip, ads, sprint,
      mag: null, magBaseY: 0, bolt: null,
      muzzle: new THREE.Object3D(),
      port: new THREE.Object3D(),
      sight,
      flash, flashLight, flashT: 0,
    };
    group.add(rig.muzzle);
    group.add(rig.port);
    group.add(flash);
    this.rigs[id] = rig;
    group.visible = false;
    return rig;
  }

  /**
   * Draw-call diet: merge the direct mesh children of every group (recursively)
   * by material and ADS-visibility flag. Animated parts (magazine, bolt, optic
   * housing, hands) stay as groups, so their transforms and visibility keep
   * working exactly as before. Triangle count is unchanged.
   */
  private mergeStaticMeshes(root: THREE.Object3D) {
    for (const child of root.children) {
      if ((child as THREE.Group).isGroup) this.mergeStaticMeshes(child);
    }
    const buckets = new Map<string, { mat: THREE.Material; hideAds: boolean; keepVisible: boolean; meshes: THREE.Mesh[] }>();
    for (const child of root.children) {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material) || !mesh.material) continue;
      const key = `${mesh.material.uuid}|${mesh.userData.hideAds ? 1 : 0}|${mesh.userData.keepVisible ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: mesh.material, hideAds: !!mesh.userData.hideAds, keepVisible: !!mesh.userData.keepVisible, meshes: [] };
        buckets.set(key, b);
      }
      b.meshes.push(mesh);
    }
    for (const b of buckets.values()) {
      if (b.meshes.length < 2) continue;
      const geos: THREE.BufferGeometry[] = [];
      for (const m of b.meshes) {
        m.updateMatrix();
        geos.push(m.geometry.clone().applyMatrix4(m.matrix));
      }
      // mergeGeometries needs one consistent attribute set and index state.
      const indexed = geos.every((g) => !!g.index);
      const prepared = geos.map((g) => {
        for (const name of Object.keys(g.attributes)) {
          if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
        }
        return indexed ? g : g.index ? g.toNonIndexed() : g;
      });
      const merged = mergeGeometries(prepared, false);
      for (const g of prepared) g.dispose();
      for (const g of geos) if (!prepared.includes(g)) g.dispose();
      if (!merged) continue;
      for (const m of b.meshes) {
        root.remove(m);
        m.geometry.dispose();
      }
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.userData.hideAds = b.hideAds;
      mesh.userData.keepVisible = b.keepVisible;
      root.add(mesh);
    }
  }

  /* ----------------------------- Sniper ----------------------------- */
  private buildSniper() {
    const g = new THREE.Group();

    // McMillan-style composite stock.
    this.rbox(g, 'tan', 0.062, 0.085, 0.26, 0, -0.004, 0.27, 0.012).userData.hideAds = true;
    this.rbox(g, 'tanDark', 0.07, 0.132, 0.042, 0, -0.022, 0.405, 0.008).userData.hideAds = true;
    this.rbox(g, 'tan', 0.058, 0.046, 0.16, 0, 0.05, 0.25, 0.01).userData.hideAds = true;
    this.rbox(g, 'tanDark', 0.05, 0.108, 0.068, 0, -0.094, 0.1, 0.012, 2, -0.24);
    this.rbox(g, 'tan', 0.06, 0.06, 0.28, 0, 0.002, -0.19, 0.01);
    this.torus(g, 'black', 0.026, 0.004, 0, -0.04, 0.105, Math.PI / 2, 0, 0, Math.PI);
    this.box(g, 'steel', 0.011, 0.03, 0.05, 0, -0.058, 0.085, -0.16);
    this.screw(g, 0.033, -0.035, 0.22, 'x');
    this.screw(g, 0.033, -0.035, 0.3, 'x');

    // Receiver, rail and action.
    this.rbox(g, 'dark', 0.06, 0.066, 0.3, 0, 0.012, -0.08, 0.006);
    this.rbox(g, 'gunmetal', 0.052, 0.026, 0.23, 0, 0.052, -0.08, 0.004);
    this.rail(g, 'black', 0.044, 0.069, -0.2, 0.035, 0.019);
    this.box(g, 'black', 0.048, 0.01, 0.05, 0, -0.026, -0.02); // mag well
    this.screw(g, 0.031, 0.02, -0.18, 'x');
    this.screw(g, 0.031, 0.02, 0.04, 'x');

    // Heavy barrel, brake and ports.
    this.cylZ(g, 'steelDark', 0.0135, 0.011, 0.5, 0, 0.012, -0.44, 24);
    this.cylZ(g, 'steel', 0.0105, 0.0105, 0.1, 0, 0.012, -0.72, 20);
    this.cylZ(g, 'black', 0.021, 0.018, 0.085, 0, 0.012, -0.805, 20);
    for (let i = 0; i < 3; i++) {
      this.box(g, 'black', 0.044, 0.007, 0.008, 0, 0.03, -0.785 - i * 0.022);
      this.box(g, 'black', 0.007, 0.02, 0.008, 0.02, 0.012, -0.785 - i * 0.022);
      this.box(g, 'black', 0.007, 0.02, 0.008, -0.02, 0.012, -0.785 - i * 0.022);
    }

    // Scope rings and Mk4-style optic.
    this.box(g, 'black', 0.034, 0.05, 0.045, 0, 0.082, -0.06);
    this.box(g, 'black', 0.034, 0.05, 0.045, 0, 0.082, 0.055);
    const scope = new THREE.Group();
    scope.position.set(0, 0.112, -0.025);
    g.add(scope);
    this.cylZ(scope, 'dark', 0.023, 0.023, 0.27, 0, 0, 0, 28);
    this.cylZ(scope, 'dark', 0.033, 0.037, 0.09, 0, 0, -0.17, 28);
    this.cylZ(scope, 'dark', 0.029, 0.031, 0.065, 0, 0, 0.155, 28);
    this.cylZ(scope, 'black', 0.036, 0.036, 0.05, 0, 0, -0.235, 28);
    this.cylZ(scope, 'lens', 0.032, 0.032, 0.006, 0, 0, -0.262, 28);
    this.cylZ(scope, 'lens', 0.025, 0.025, 0.006, 0, 0, 0.19, 28);
    this.cylY(scope, 'dark', 0.013, 0.013, 0.032, 0, 0.03, 0.0, 14);
    this.cylX(scope, 'dark', 0.012, 0.012, 0.032, 0.028, 0, 0.0, 14);
    this.cylX(scope, 'dark', 0.012, 0.012, 0.032, -0.028, 0, 0.0, 14);
    this.torus(scope, 'black', 0.026, 0.005, 0, 0, -0.07, 0, 0, 0);
    this.torus(scope, 'black', 0.026, 0.005, 0, 0, 0.055, 0, 0, 0);

    // Bolt with a live handle.
    const bolt = new THREE.Group();
    bolt.position.set(0.03, 0.012, 0.025);
    g.add(bolt);
    this.cylX(bolt, 'steel', 0.0075, 0.0075, 0.075, 0.03, 0, 0, 12);
    this.add(bolt, new THREE.SphereGeometry(0.014, 12, 10), this.mat('dark'), 0.075, 0, 0);
    this.cylX(bolt, 'steelDark', 0.012, 0.012, 0.02, 0, 0, 0, 12);

    // Detachable box magazine.
    const mag = new THREE.Group();
    mag.position.set(0, -0.052, 0.0);
    g.add(mag);
    this.rbox(mag, 'dark', 0.046, 0.078, 0.072, 0, -0.026, 0, 0.004);
    this.box(mag, 'black', 0.05, 0.012, 0.078, 0, -0.065, 0);
    this.box(mag, 'steelDark', 0.042, 0.006, 0.07, 0, 0.006, 0);

    // Folded bipod and sling.
    this.cylZ(g, 'black', 0.005, 0.005, 0.19, -0.036, -0.02, -0.36, 8).rotation.y = 0.14;
    this.cylZ(g, 'black', 0.005, 0.005, 0.19, 0.036, -0.02, -0.36, 8).rotation.y = -0.14;
    this.torus(g, 'steel', 0.014, 0.003, 0, -0.06, 0.37, 0, Math.PI / 2, 0);
    this.box(g, 'olive', 0.016, 0.01, 0.24, -0.03, -0.06, 0.2, 0, 0.08, 0);

    this.addHand(g, new THREE.Vector3(0.005, -0.088, 0.095), new THREE.Euler(-0.3, 0.08, -0.15), 'right', 0.95);
    this.addHand(g, new THREE.Vector3(-0.01, -0.075, -0.24), new THREE.Euler(-1.25, 0.15, 1.2), 'left', 1.0);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.012, -0.85);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.033, 0.03, 0.02);
    g.add(port);

    const rig = this.makeRig(
      'sniper', g,
      { pos: new THREE.Vector3(0.2, -0.235, -0.5), rot: new THREE.Euler(0.02, 0.02, 0.02) },
      { pos: new THREE.Vector3(0, 0, -0.3), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.23, -0.28, -0.4), rot: new THREE.Euler(-0.48, 0.7, 0.16) },
      new THREE.Vector3(0, 0.112, -0.287)
    );
    rig.mag = mag;
    rig.magBaseY = -0.052;
    rig.bolt = bolt;
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.5);
    rig.flash.userData.base = 0.5;
  }

  /* ----------------------------- Rifle ------------------------------ */
  private buildRifle() {
    const g = new THREE.Group();

    // Billet lower and flat-top upper.
    this.rbox(g, 'dark', 0.052, 0.062, 0.25, 0, 0.004, -0.02, 0.005);
    this.rbox(g, 'gunmetal', 0.056, 0.05, 0.27, 0, 0.045, -0.04, 0.005);
    this.box(g, 'black', 0.048, 0.012, 0.07, 0, -0.035, 0.02); // trigger housing
    this.torus(g, 'black', 0.024, 0.004, 0, -0.042, 0.045, Math.PI / 2, 0, 0, Math.PI);
    this.box(g, 'steel', 0.009, 0.026, 0.04, 0, -0.058, 0.03, -0.18);
    // Magwell and bolt catch.
    this.rbox(g, 'black', 0.05, 0.045, 0.075, 0, -0.042, -0.03, 0.004);
    this.box(g, 'steelDark', 0.012, 0.02, 0.04, 0.03, 0.005, 0.015);
    this.box(g, 'black', 0.018, 0.012, 0.03, -0.03, 0.012, 0.02);

    // Free-float quad rail.
    this.rbox(g, 'tanDark', 0.06, 0.06, 0.26, 0, 0.02, -0.28, 0.006);
    for (const side of [-1, 1]) {
      this.rail(g, 'black', 0.014, side > 0 ? 0.052 : -0.012, -0.4, -0.16, 0.019);
      this.box(g, 'black', 0.008, 0.022, 0.24, side * 0.032, 0.02, -0.28);
    }
    this.rail(g, 'black', 0.044, 0.053, -0.4, -0.16, 0.019);
    this.rail(g, 'black', 0.044, -0.013, -0.4, -0.16, 0.019);
    for (let i = 0; i < 5; i++) this.box(g, 'black', 0.052, 0.006, 0.012, 0, 0.052, -0.38 + i * 0.05);

    // 14.5" barrel, gas block and A2 birdcage.
    this.cylZ(g, 'steelDark', 0.0105, 0.0095, 0.34, 0, 0.018, -0.53, 20);
    this.box(g, 'dark', 0.032, 0.042, 0.05, 0, 0.032, -0.43);
    this.cylZ(g, 'black', 0.0145, 0.0145, 0.075, 0, 0.018, -0.735, 18);
    for (let i = 0; i < 4; i++) this.box(g, 'black', 0.033, 0.004, 0.008, 0, 0.032, -0.71 - i * 0.014);

    // Buffer tube and SOPMOD stock.
    this.cylZ(g, 'dark', 0.019, 0.019, 0.2, 0, 0.022, 0.2, 16);
    this.rbox(g, 'tan', 0.052, 0.088, 0.15, 0, 0.012, 0.3, 0.008).userData.hideAds = true;
    this.rbox(g, 'tanDark', 0.058, 0.1, 0.032, 0, 0.012, 0.385, 0.006).userData.hideAds = true;
    this.rbox(g, 'tanDark', 0.055, 0.028, 0.13, 0, 0.058, 0.3, 0.006).userData.hideAds = true;
    this.box(g, 'steelDark', 0.03, 0.012, 0.03, 0, 0.022, 0.12); // castle nut
    this.box(g, 'black', 0.036, 0.05, 0.012, 0, 0.005, 0.115); // end plate

    // Pistol grip and trigger guard.
    this.rbox(g, 'polymer', 0.042, 0.108, 0.058, 0, -0.088, 0.085, 0.008, 2, -0.28);
    this.box(g, 'black', 0.048, 0.012, 0.07, 0, -0.052, 0.042);
    for (let i = 0; i < 5; i++) this.box(g, 'rubber', 0.044, 0.004, 0.05, 0, -0.062 - i * 0.016, 0.07, -0.28);

    // 30-round PMAG.
    const mag = new THREE.Group();
    mag.position.set(0, -0.055, -0.035);
    g.add(mag);
    for (let i = 0; i < 4; i++) {
      this.rbox(mag, 'tanDark', 0.032, 0.05, 0.06, 0, -0.018 - i * 0.043, 0.006 + i * 0.013, 0.004, 2, -0.12 - i * 0.1);
    }
    this.box(mag, 'black', 0.036, 0.008, 0.065, 0, -0.196, 0.045);
    for (let i = 0; i < 4; i++) this.box(mag, 'black', 0.034, 0.004, 0.01, 0, -0.04 - i * 0.04, -0.024 + i * 0.012);

    // Aimpoint-style red dot on a riser. The 3D optic fades out as the 2D
    // sight picture fades in so it never blocks the reticle.
    const optic = new THREE.Group();
    optic.userData.opticGroup = true;
    g.add(optic);
    this.rbox(optic, 'black', 0.036, 0.022, 0.12, 0, 0.062, -0.02, 0.003);
    this.cylZ(optic, 'dark', 0.028, 0.028, 0.1, 0, 0.093, -0.02, 24);
    this.cylZ(optic, 'black', 0.031, 0.031, 0.018, 0, 0.093, -0.073, 24);
    this.cylZ(optic, 'lens', 0.0265, 0.0265, 0.005, 0, 0.093, -0.083, 24);
    this.cylZ(optic, 'lens', 0.0245, 0.0245, 0.005, 0, 0.093, 0.031, 24);
    this.cylY(optic, 'dark', 0.011, 0.011, 0.024, 0, 0.122, -0.02, 12);
    this.cylX(optic, 'dark', 0.011, 0.011, 0.024, 0.032, 0.093, -0.02, 12);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.0022, 14), this.mats.red);
    dot.position.set(0, 0.093, 0.034);
    optic.add(dot);
    const dotGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: spriteTexture('glow'), color: 0xff4020, blending: THREE.AdditiveBlending,
        depthWrite: false, transparent: true, toneMapped: false,
      })
    );
    dotGlow.position.set(0, 0.093, 0.04);
    dotGlow.scale.setScalar(0.012);
    optic.add(dotGlow);

    // Backup irons, charging handle, ejection port and forward assist.
    this.box(g, 'black', 0.02, 0.026, 0.012, 0, 0.082, -0.15);
    this.box(g, 'black', 0.032, 0.007, 0.012, 0, 0.098, -0.15);
    this.box(g, 'black', 0.016, 0.036, 0.01, 0, 0.062, -0.43);
    this.box(g, 'white', 0.0035, 0.007, 0.005, 0, 0.084, -0.43);
    this.rbox(g, 'dark', 0.038, 0.012, 0.04, 0, 0.055, 0.12, 0.003).userData.hideAds = true;
    this.box(g, 'black', 0.012, 0.022, 0.05, 0.033, 0.032, -0.02);
    this.box(g, 'steel', 0.011, 0.016, 0.012, 0.034, 0.018, -0.075);
    // AN/PEQ box on the side rail.
    this.rbox(g, 'olive', 0.028, 0.026, 0.06, 0.044, 0.02, -0.24, 0.004);
    this.cylZ(g, 'black', 0.007, 0.007, 0.012, 0.044, 0.02, -0.272, 10);

    // Stubby foregrip and hand stop.
    this.rbox(g, 'black', 0.028, 0.075, 0.034, 0, -0.038, -0.32, 0.006, 2, 0.12);
    this.box(g, 'tanDark', 0.03, 0.018, 0.02, 0, -0.02, -0.44);
    this.torus(g, 'steel', 0.012, 0.003, 0, -0.052, 0.34, 0, Math.PI / 2, 0);
    this.box(g, 'olive', 0.014, 0.008, 0.2, -0.028, -0.055, 0.18, 0, 0.1, 0);

    this.addHand(g, new THREE.Vector3(0.0, -0.09, 0.1), new THREE.Euler(-0.32, 0.05, -0.12), 'right', 0.92);
    this.addHand(g, new THREE.Vector3(-0.005, -0.05, -0.32), new THREE.Euler(-1.15, 0.15, 1.25), 'left', 0.95);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.018, -0.79);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.035, 0.032, -0.02);
    g.add(port);

    const rig = this.makeRig(
      'rifle', g,
      { pos: new THREE.Vector3(0.185, -0.195, -0.44), rot: new THREE.Euler(0.015, 0.04, 0.02) },
      { pos: new THREE.Vector3(0, 0, -0.28), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.22, -0.26, -0.38), rot: new THREE.Euler(-0.5, 0.7, 0.18) },
      new THREE.Vector3(0, 0.093, 0.034)
    );
    rig.mag = mag;
    rig.magBaseY = -0.055;
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.4);
    rig.flash.userData.base = 0.4;
  }

  /* ----------------------------- Pistol ----------------------------- */
  private buildPistol() {
    const g = new THREE.Group();

    // Beretta-style open-slide M9.
    this.rbox(g, 'steelDark', 0.034, 0.04, 0.21, 0, 0.028, -0.06, 0.005);
    this.rbox(g, 'dark', 0.036, 0.012, 0.2, 0, 0.051, -0.06, 0.003);
    this.box(g, 'black', 0.019, 0.012, 0.11, 0, 0.043, -0.08); // open slide cut
    this.rbox(g, 'black', 0.03, 0.032, 0.18, 0, -0.002, -0.05, 0.004);
    this.box(g, 'steelDark', 0.026, 0.008, 0.15, 0, -0.02, -0.06);
    // Barrel through the open slide.
    this.cylZ(g, 'steel', 0.0115, 0.0115, 0.09, 0, 0.028, -0.15, 20);
    this.cylZ(g, 'black', 0.0095, 0.0095, 0.02, 0, 0.028, -0.205, 16);
    // Grip with checkered panels.
    this.rbox(g, 'black', 0.032, 0.112, 0.058, 0, -0.064, 0.04, 0.006, 2, -0.2);
    this.rbox(g, 'polymer', 0.036, 0.1, 0.012, 0, -0.064, 0.068, 0.004, 2, -0.2);
    for (let i = 0; i < 4; i++) this.box(g, 'black', 0.035, 0.004, 0.046, 0, -0.03 - i * 0.022, 0.035 + i * 0.004, -0.2);
    this.box(g, 'steelDark', 0.03, 0.008, 0.056, 0, -0.128, 0.055, -0.2); // magazine base
    this.screw(g, 0.017, -0.065, 0.06, 'x');
    this.screw(g, -0.017, -0.065, 0.06, 'x');
    // Trigger guard and trigger.
    this.torus(g, 'black', 0.026, 0.0045, 0, -0.028, -0.005, 0, 0, Math.PI);
    this.box(g, 'steel', 0.007, 0.022, 0.012, 0, -0.025, -0.005, -0.2);
    // Hammer, decocker and safety.
    this.rbox(g, 'steel', 0.011, 0.022, 0.012, 0, 0.04, 0.048, 0.002, 2, 0.2);
    this.box(g, 'black', 0.012, 0.01, 0.02, 0.018, 0.035, 0.04);
    this.box(g, 'steel', 0.008, 0.008, 0.014, -0.018, 0.035, 0.04);
    // Sights: a flat 3-dot setup. The front post and both rear ears share one
    // sight height (0.0625) with an open notch between the ears.
    this.box(g, 'black', 0.0045, 0.009, 0.008, 0, 0.058, -0.15);
    this.box(g, 'white', 0.0024, 0.0024, 0.002, 0, 0.061, -0.1465);
    this.box(g, 'black', 0.018, 0.004, 0.008, 0, 0.056, 0.025);
    this.box(g, 'black', 0.0055, 0.009, 0.008, -0.0085, 0.058, 0.025);
    this.box(g, 'black', 0.0055, 0.009, 0.008, 0.0085, 0.058, 0.025);
    this.box(g, 'white', 0.0024, 0.0024, 0.002, -0.0085, 0.061, 0.0295);
    this.box(g, 'white', 0.0024, 0.0024, 0.002, 0.0085, 0.061, 0.0295);
    // Slide serrations.
    for (let i = 0; i < 5; i++) this.box(g, 'black', 0.036, 0.003, 0.007, 0, 0.034, -0.12 + i * 0.011);

    this.addHand(g, new THREE.Vector3(0.0, -0.075, 0.07), new THREE.Euler(-0.35, 0.05, -0.12), 'right', 0.9);
    this.addHand(g, new THREE.Vector3(-0.038, -0.08, 0.05), new THREE.Euler(-0.3, 0, 1.35), 'left', 0.9);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.028, -0.215);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.02, 0.04, -0.02);
    g.add(port);

    const rig = this.makeRig(
      'pistol', g,
      { pos: new THREE.Vector3(0.155, -0.17, -0.42), rot: new THREE.Euler(0.01, 0.04, 0.015) },
      { pos: new THREE.Vector3(0, 0, -0.26), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.2, -0.24, -0.38), rot: new THREE.Euler(-0.48, 0.65, 0.14) },
      new THREE.Vector3(0, 0.0625, -0.15)
    );
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.28);
    rig.flash.userData.base = 0.28;
  }

  /* ----------------------------- SMG -------------------------------- */
  private buildSmg() {
    const g = new THREE.Group();

    // MP5SD stamped receiver and integral suppressor.
    this.rbox(g, 'black', 0.05, 0.058, 0.27, 0, 0.012, -0.02, 0.006);
    this.rbox(g, 'dark', 0.046, 0.044, 0.2, 0, -0.028, 0.0, 0.005);
    this.cylZ(g, 'gunmetal', 0.019, 0.019, 0.3, 0, 0.018, -0.34, 24);
    this.cylZ(g, 'steelDark', 0.0125, 0.0125, 0.2, 0, 0.018, -0.58, 20);
    for (let i = 0; i < 10; i++) this.cylY(g, 'black', 0.0025, 0.0025, 0.006, 0, 0.037, -0.47 - i * 0.022, 8);
    this.box(g, 'black', 0.034, 0.05, 0.06, 0, 0.022, -0.2);
    // Slim tropical handguard.
    this.rbox(g, 'polymer', 0.052, 0.048, 0.17, 0, -0.004, -0.22, 0.006);
    for (let i = 0; i < 6; i++) this.box(g, 'black', 0.054, 0.005, 0.012, 0, 0.02, -0.29 + i * 0.028);
    // Retractable stock.
    this.cylZ(g, 'steelDark', 0.011, 0.011, 0.14, 0, 0.012, 0.2, 14);
    this.rbox(g, 'black', 0.038, 0.078, 0.035, 0, 0.005, 0.285, 0.006).userData.hideAds = true;
    this.box(g, 'steelDark', 0.03, 0.012, 0.06, 0, 0.012, 0.13);
    // Grip and trigger group.
    this.rbox(g, 'polymer', 0.04, 0.102, 0.052, 0, -0.085, 0.09, 0.008, 2, -0.3);
    this.box(g, 'black', 0.046, 0.012, 0.07, 0, -0.05, 0.05);
    this.torus(g, 'black', 0.022, 0.004, 0, -0.04, 0.035, Math.PI / 2, 0, 0, Math.PI);
    this.box(g, 'steel', 0.008, 0.024, 0.038, 0, -0.055, 0.025, -0.18);
    // Curved magazine.
    const mag = new THREE.Group();
    mag.position.set(0, -0.05, -0.02);
    g.add(mag);
    for (let i = 0; i < 3; i++) this.rbox(mag, 'dark', 0.028, 0.05, 0.05, 0, -0.03 - i * 0.045, 0.01 + i * 0.012, 0.003, 2, -0.1 - i * 0.1);
    this.box(mag, 'black', 0.032, 0.012, 0.055, 0, -0.142, 0.034);
    // Claw-mount red dot.
    const optic = new THREE.Group();
    optic.userData.opticGroup = true;
    g.add(optic);
    this.box(optic, 'black', 0.034, 0.018, 0.1, 0, 0.05, -0.03);
    this.cylZ(optic, 'dark', 0.024, 0.024, 0.075, 0, 0.083, -0.03, 20);
    this.cylZ(optic, 'lens', 0.021, 0.021, 0.004, 0, 0.083, -0.069, 20);
    this.cylZ(optic, 'lens', 0.019, 0.019, 0.004, 0, 0.083, 0.009, 20);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.002, 12), this.mats.red);
    dot.position.set(0, 0.083, 0.012);
    optic.add(dot);
    // Cocking handle, paddle release and sling.
    this.cylX(g, 'steel', 0.009, 0.009, 0.05, 0.03, 0.035, 0.02, 10);
    this.box(g, 'steel', 0.014, 0.02, 0.018, 0.025, 0.035, 0.045);
    this.box(g, 'black', 0.012, 0.026, 0.04, -0.027, -0.02, 0.01);
    this.torus(g, 'steel', 0.012, 0.003, 0, -0.05, 0.3, 0, Math.PI / 2, 0);

    this.addHand(g, new THREE.Vector3(0.0, -0.088, 0.09), new THREE.Euler(-0.34, 0.05, -0.13), 'right', 0.92);
    this.addHand(g, new THREE.Vector3(-0.005, -0.045, -0.27), new THREE.Euler(-1.05, 0.15, 1.25), 'left', 0.92);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.018, -0.7);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.033, 0.03, 0.0);
    g.add(port);
    const rig = this.makeRig('smg', g,
      { pos: new THREE.Vector3(0.175, -0.19, -0.42), rot: new THREE.Euler(0.015, 0.035, 0.02) },
      { pos: new THREE.Vector3(0, 0, -0.27), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.22, -0.26, -0.36), rot: new THREE.Euler(-0.5, 0.7, 0.18) },
      new THREE.Vector3(0, 0.083, 0.012)
    );
    rig.mag = mag;
    rig.magBaseY = -0.05;
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.34);
    rig.flash.userData.base = 0.34;
  }

  /* ----------------------------- Shotgun ---------------------------- */
  private buildShotgun() {
    const g = new THREE.Group();

    // Remington 870 receiver.
    this.rbox(g, 'gunmetal', 0.058, 0.072, 0.3, 0, 0.02, -0.02, 0.006);
    this.rbox(g, 'black', 0.062, 0.016, 0.24, 0, 0.058, -0.02, 0.004);
    this.box(g, 'black', 0.014, 0.026, 0.07, 0.034, 0.02, 0.0); // ejection port
    this.box(g, 'steel', 0.012, 0.018, 0.05, 0.035, 0.01, -0.03);
    // Barrel, magazine tube and bead.
    this.cylZ(g, 'steelDark', 0.017, 0.017, 0.62, 0, 0.032, -0.52, 24);
    this.cylZ(g, 'black', 0.014, 0.014, 0.5, 0, -0.008, -0.48, 20);
    this.cylZ(g, 'black', 0.0195, 0.0195, 0.05, 0, 0.032, -0.845, 20);
    this.cylZ(g, 'steel', 0.006, 0.006, 0.02, 0, -0.008, -0.74, 12);
    // Ivory bead on a short pedestal off the rib, high enough to clear the
    // receiver so it reads from the eye.
    this.box(g, 'black', 0.007, 0.022, 0.007, 0, 0.064, -0.79);
    this.add(g, new THREE.SphereGeometry(0.006, 10, 8), this.mats.white, 0, 0.072, -0.79);
    // Rib.
    this.box(g, 'black', 0.012, 0.006, 0.5, 0, 0.05, -0.5);

    // Wood forend / pump.
    const pump = new THREE.Group();
    pump.position.set(0, -0.012, -0.48);
    g.add(pump);
    this.rbox(pump, 'wood', 0.064, 0.058, 0.2, 0, 0, 0, 0.01);
    for (let i = 0; i < 7; i++) this.box(pump, 'woodDark', 0.066, 0.005, 0.012, 0, 0.03, -0.08 + i * 0.026);
    this.box(pump, 'black', 0.05, 0.02, 0.03, 0, -0.02, 0);

    // Wood stock and recoil pad.
    this.rbox(g, 'wood', 0.058, 0.098, 0.28, 0, 0.002, 0.24, 0.01, 2, -0.06).userData.hideAds = true;
    this.rbox(g, 'woodDark', 0.062, 0.112, 0.04, 0, -0.005, 0.378, 0.008, 2, -0.06).userData.hideAds = true;
    this.box(g, 'black', 0.064, 0.116, 0.012, 0, -0.005, 0.398, -0.06).userData.hideAds = true;
    this.box(g, 'woodDark', 0.05, 0.03, 0.1, 0, -0.045, 0.22, -0.1);
    this.rbox(g, 'black', 0.045, 0.082, 0.055, 0, -0.08, 0.1, 0.006, 2, -0.35);
    this.torus(g, 'black', 0.022, 0.004, 0, -0.04, 0.035, Math.PI / 2, 0, 0, Math.PI);
    this.box(g, 'steel', 0.008, 0.024, 0.04, 0, -0.055, 0.025, -0.18);
    // Shell carrier.
    this.box(g, 'black', 0.03, 0.02, 0.06, 0.034, 0.0, 0.05);

    this.addHand(g, new THREE.Vector3(0.0, -0.09, 0.1), new THREE.Euler(-0.32, 0.05, -0.12), 'right', 0.94);
    this.addHand(g, new THREE.Vector3(-0.005, -0.045, -0.45), new THREE.Euler(-1.2, 0.15, 1.25), 'left', 0.95);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.032, -0.88);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.034, 0.04, 0.0);
    g.add(port);
    const rig = this.makeRig('shotgun', g,
      { pos: new THREE.Vector3(0.19, -0.2, -0.44), rot: new THREE.Euler(0.02, 0.03, 0.02) },
      { pos: new THREE.Vector3(0, 0, -0.28), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.23, -0.27, -0.38), rot: new THREE.Euler(-0.5, 0.68, 0.18) },
      new THREE.Vector3(0, 0.072, -0.79)
    );
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.62);
    rig.flash.userData.base = 0.62;
  }

  /* ----------------------------- DMR -------------------------------- */
  private buildDmr() {
    const g = new THREE.Group();

    // SCAR-H receiver with a monolithic upper.
    this.rbox(g, 'tanDark', 0.06, 0.075, 0.34, 0, 0.012, -0.02, 0.006);
    this.rbox(g, 'dark', 0.064, 0.02, 0.27, 0, 0.058, -0.02, 0.004);
    this.rail(g, 'black', 0.048, 0.072, -0.38, 0.12, 0.019);
    this.rbox(g, 'tan', 0.064, 0.06, 0.27, 0, 0.006, -0.28, 0.006);
    for (let i = 0; i < 8; i++) this.box(g, 'black', 0.068, 0.007, 0.014, 0, 0.041, -0.39 + i * 0.033);
    this.box(g, 'black', 0.014, 0.03, 0.08, 0.035, 0.02, -0.02); // ejection port
    // Heavy barrel and brake.
    this.cylZ(g, 'steelDark', 0.013, 0.012, 0.44, 0, 0.018, -0.63, 24);
    this.cylZ(g, 'black', 0.022, 0.019, 0.09, 0, 0.018, -0.89, 20);
    for (let i = 0; i < 3; i++) {
      this.box(g, 'black', 0.05, 0.007, 0.01, 0, 0.035, -0.86 - i * 0.024);
      this.box(g, 'black', 0.007, 0.022, 0.01, 0.025, 0.018, -0.86 - i * 0.024);
      this.box(g, 'black', 0.007, 0.022, 0.01, -0.025, 0.018, -0.86 - i * 0.024);
    }
    // Side-folding stock with cheek riser.
    this.rbox(g, 'tan', 0.054, 0.1, 0.27, 0, 0.005, 0.26, 0.008).userData.hideAds = true;
    this.rbox(g, 'tanDark', 0.058, 0.042, 0.2, 0, 0.061, 0.24, 0.006).userData.hideAds = true;
    this.rbox(g, 'black', 0.05, 0.12, 0.04, 0, -0.005, 0.405, 0.006).userData.hideAds = true;
    this.box(g, 'steelDark', 0.04, 0.03, 0.05, 0, 0.012, 0.13);
    this.box(g, 'black', 0.03, 0.012, 0.06, 0, 0.03, 0.16);
    // Grip and curved magazine.
    this.rbox(g, 'polymer', 0.046, 0.112, 0.056, 0, -0.09, 0.1, 0.008, 2, -0.28);
    for (let i = 0; i < 4; i++) this.box(g, 'rubber', 0.048, 0.004, 0.05, 0, -0.065 - i * 0.016, 0.085, -0.28);
    const mag = new THREE.Group();
    mag.position.set(0, -0.045, -0.02);
    g.add(mag);
    for (let i = 0; i < 4; i++) this.rbox(mag, 'dark', 0.04, 0.055, 0.06, 0, -0.02 - i * 0.045, -0.005 + i * 0.02, 0.004, 2, -0.12 - i * 0.1);
    this.box(mag, 'black', 0.044, 0.01, 0.065, 0, -0.2, 0.055);
    // ACOG with fiber optic.
    const optic = new THREE.Group();
    optic.userData.opticGroup = true;
    g.add(optic);
    this.rbox(optic, 'black', 0.03, 0.04, 0.14, 0, 0.078, -0.03, 0.004);
    this.cylZ(optic, 'dark', 0.03, 0.03, 0.18, 0, 0.12, -0.05, 24);
    this.cylZ(optic, 'black', 0.026, 0.03, 0.07, 0, 0.12, -0.17, 24);
    this.cylZ(optic, 'lens', 0.026, 0.026, 0.005, 0, 0.12, -0.2, 24);
    this.cylZ(optic, 'lens', 0.022, 0.022, 0.005, 0, 0.12, 0.05, 24);
    this.cylY(optic, 'dark', 0.01, 0.01, 0.028, 0, 0.148, -0.04, 12);
    this.cylX(optic, 'dark', 0.01, 0.01, 0.028, 0.032, 0.12, -0.04, 12);
    this.box(optic, 'amber', 0.006, 0.006, 0.06, 0, 0.142, -0.02);
    // Folding bipod and sling.
    this.cylZ(g, 'black', 0.005, 0.005, 0.2, -0.036, -0.03, -0.58, 8).rotation.y = 0.14;
    this.cylZ(g, 'black', 0.005, 0.005, 0.2, 0.036, -0.03, -0.58, 8).rotation.y = -0.14;
    this.torus(g, 'steel', 0.012, 0.003, 0, -0.055, 0.34, 0, Math.PI / 2, 0);

    this.addHand(g, new THREE.Vector3(0.0, -0.09, 0.1), new THREE.Euler(-0.32, 0.05, -0.12), 'right', 0.94);
    this.addHand(g, new THREE.Vector3(-0.005, -0.05, -0.32), new THREE.Euler(-1.15, 0.15, 1.25), 'left', 0.96);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.018, -0.94);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.036, 0.03, 0.0);
    g.add(port);
    const rig = this.makeRig('dmr', g,
      { pos: new THREE.Vector3(0.19, -0.2, -0.44), rot: new THREE.Euler(0.02, 0.035, 0.02) },
      { pos: new THREE.Vector3(0, 0, -0.29), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.23, -0.27, -0.38), rot: new THREE.Euler(-0.5, 0.7, 0.18) },
      new THREE.Vector3(0, 0.12, -0.2)
    );
    rig.mag = mag;
    rig.magBaseY = -0.045;
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.46);
    rig.flash.userData.base = 0.46;
  }

  /* ----------------------------- Revolver --------------------------- */
  private buildRevolver() {
    const g = new THREE.Group();

    // Smith & Wesson-style .44 frame.
    this.rbox(g, 'steelDark', 0.034, 0.042, 0.19, 0, 0.03, -0.08, 0.004);
    this.cylZ(g, 'steel', 0.014, 0.013, 0.23, 0, 0.032, -0.23, 24);
    this.box(g, 'steelDark', 0.022, 0.012, 0.17, 0, 0.054, -0.2); // vent rib
    // Sights: ramp front blade with a red insert, square rear notch with a
    // white outline. The notch top and the blade top are both at 0.073.
    this.box(g, 'steelDark', 0.01, 0.01, 0.03, 0, 0.063, -0.33, -0.18);
    this.box(g, 'black', 0.005, 0.014, 0.022, 0, 0.066, -0.33); // front blade
    this.box(g, 'red', 0.0035, 0.008, 0.004, 0, 0.0665, -0.318); // red insert
    this.box(g, 'black', 0.026, 0.006, 0.012, 0, 0.062, 0.035); // rear base
    this.box(g, 'black', 0.007, 0.011, 0.012, -0.0075, 0.0675, 0.035); // ears
    this.box(g, 'black', 0.007, 0.011, 0.012, 0.0075, 0.0675, 0.035);
    this.box(g, 'white', 0.0022, 0.009, 0.002, -0.0075, 0.0675, 0.0415);
    this.box(g, 'white', 0.0022, 0.009, 0.002, 0.0075, 0.0675, 0.0415);
    this.box(g, 'white', 0.013, 0.002, 0.002, 0, 0.0645, 0.0415);
    // Fluted cylinder with chambers.
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.078, 24), this.mats.dark);
    cyl.rotation.z = Math.PI / 2;
    cyl.position.set(0, 0.02, -0.02);
    g.add(cyl);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const round = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.082, 8), this.mats.brass);
      round.rotation.z = Math.PI / 2;
      round.position.set(0, 0.02 + Math.sin(a) * 0.021, -0.02 + Math.cos(a) * 0.021);
      g.add(round);
      const flute = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.006, 0.012), this.mats.steelDark);
      flute.position.set(0, 0.02 + Math.sin(a + 0.26) * 0.033, -0.02 + Math.cos(a + 0.26) * 0.033);
      flute.rotation.x = -a;
      g.add(flute);
    }
    this.cylX(g, 'steel', 0.006, 0.006, 0.09, 0, 0.02, -0.02, 10); // crane pin
    // Wood grip with medallion.
    this.rbox(g, 'wood', 0.036, 0.12, 0.058, 0, -0.07, 0.06, 0.008, 2, -0.28);
    this.rbox(g, 'woodDark', 0.04, 0.028, 0.062, 0, -0.128, 0.087, 0.006, 2, -0.28);
    this.cylX(g, 'brass', 0.009, 0.009, 0.037, 0, -0.06, 0.065, 12);
    // Hammer, trigger and guard.
    this.rbox(g, 'steel', 0.012, 0.03, 0.022, 0, 0.062, 0.05, 0.002, 2, 0.2);
    this.torus(g, 'black', 0.025, 0.004, 0, -0.02, 0.0, 0, 0, Math.PI);
    this.box(g, 'steel', 0.007, 0.024, 0.012, 0, -0.02, -0.005, -0.2);
    this.box(g, 'steelDark', 0.008, 0.03, 0.02, 0, 0.052, 0.07); // hammer spur

    this.addHand(g, new THREE.Vector3(0.0, -0.075, 0.07), new THREE.Euler(-0.35, 0.05, -0.12), 'right', 0.9);
    this.addHand(g, new THREE.Vector3(-0.038, -0.08, 0.05), new THREE.Euler(-0.3, 0, 1.35), 'left', 0.9);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.032, -0.35);
    g.add(muzzle);
    const port = new THREE.Object3D();
    port.position.set(0.02, 0.04, -0.02);
    g.add(port);
    const rig = this.makeRig('revolver', g,
      { pos: new THREE.Vector3(0.155, -0.17, -0.42), rot: new THREE.Euler(0.01, 0.04, 0.015) },
      { pos: new THREE.Vector3(0, 0, -0.27), rot: new THREE.Euler(0, 0, 0) },
      { pos: new THREE.Vector3(0.2, -0.24, -0.38), rot: new THREE.Euler(-0.48, 0.65, 0.14) },
      new THREE.Vector3(0, 0.073, -0.33)
    );
    rig.muzzle = muzzle;
    rig.port = port;
    rig.flash.position.copy(muzzle.position);
    rig.flashLight.position.copy(muzzle.position);
    rig.flash.scale.setScalar(0.34);
    rig.flash.userData.base = 0.34;
  }

  private addHand(g: THREE.Group, pos: THREE.Vector3, rot: THREE.Euler, side: 'left' | 'right', scale = 1) {
    const hand = new THREE.Group();
    hand.userData.handSide = side;
    hand.position.copy(pos);
    hand.rotation.copy(rot);
    hand.scale.setScalar(scale);
    g.add(hand);
    const s = side === 'right' ? 1 : -1;
    // Palm.
    this.box(hand, 'glove', 0.058, 0.075, 0.052, 0, 0, 0);
    this.box(hand, 'glovePad', 0.06, 0.058, 0.012, 0, 0, -0.028);
    // Fingers curled around the front.
    for (let i = 0; i < 4; i++) {
      const y = 0.028 - i * 0.019;
      this.box(hand, 'glove', 0.014, 0.017, 0.05, s * 0.022, y, -0.045, 0.55, 0, 0);
      this.box(hand, 'glove', 0.012, 0.014, 0.03, s * 0.032, y - 0.004, -0.072, 1.2, 0, 0);
    }
    // Thumb along the side.
    this.box(hand, 'glove', 0.015, 0.05, 0.018, -s * 0.026, 0.01, -0.02, 0, 0, s * 0.4);
    // Knuckle pad.
    this.box(hand, 'glovePad', 0.045, 0.02, 0.02, 0, 0.04, -0.04);
    // Sleeve and forearm, angled forward under the weapon so it stays out of
    // the optic picture when aiming.
    const wrist = new THREE.Vector3(0, 0.005, 0.035);
    const elbow = new THREE.Vector3(s * 0.13, -0.22, -0.14);
    const dir = new THREE.Vector3().subVectors(elbow, wrist);
    const len = dir.length();
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.044, len, 9), this.mat('sleeve'));
    sleeve.position.copy(wrist).addScaledVector(dir, 0.5);
    sleeve.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    sleeve.userData.hideAds = true;
    hand.add(sleeve);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.036, 0.028, 9), this.mat('sleeveCuff'));
    cuff.position.copy(wrist).addScaledVector(dir, 0.08);
    cuff.quaternion.copy(sleeve.quaternion);
    cuff.userData.hideAds = true;
    hand.add(cuff);
    return hand;
  }

  private buildCasingPool() {
    const geo = new THREE.CylinderGeometry(0.004, 0.0045, 0.022, 6);
    for (let i = 0; i < 14; i++) {
      const c = new THREE.Mesh(geo, this.mats.brass);
      c.visible = false;
      this.scene.add(c);
      this.casingPool.push(c);
    }
  }

  /* ----------------------------- Melee ------------------------------ */
  private buildMelee() {
    const addHand = (g: THREE.Group) => {
      const hand = new THREE.Group();
      hand.position.set(0, -0.04, 0);
      g.add(hand);
      this.box(hand, 'glove', 0.062, 0.085, 0.06, 0, 0, 0, 0, 0, 0.18);
      this.box(hand, 'glove', 0.018, 0.018, 0.06, 0.028, 0.024, -0.02, 0, 0, 0.2);
      const wrist = new THREE.Vector3(0, -0.08, 0);
      const elbow = new THREE.Vector3(0.06, -0.34, 0.16);
      const dir = new THREE.Vector3().subVectors(elbow, wrist);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.062, dir.length(), 4), this.mat('sleeve'));
      sleeve.position.copy(wrist).addScaledVector(dir, 0.5);
      sleeve.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      g.add(sleeve);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.05, 0.035, 4), this.mat('sleeveCuff'));
      cuff.position.copy(wrist).addScaledVector(dir, 0.08);
      cuff.quaternion.copy(sleeve.quaternion);
      g.add(cuff);
    };
    const make = (kind: MeleeTool) => {
      const g = new THREE.Group();
      if (kind === 'hands') {
        // Bare hands: two low-poly fists with rolled sleeves, no tool. This is
        // the spawn state, so it has to read clearly and punch left/right.
        const addFist = (side: number, z: number) => {
          const fist = new THREE.Group();
          fist.position.set(side * 0.13, -0.1, z);
          fist.rotation.set(-0.18, side * -0.22, side * 0.16);
          this.box(fist, 'glove', 0.078, 0.088, 0.082, 0, 0, 0);
          this.box(fist, 'glove', 0.021, 0.023, 0.065, side * 0.03, 0.028, -0.032);
          this.box(fist, 'glove', 0.024, 0.052, 0.03, -side * 0.044, 0.004, -0.006, 0, 0, side * 0.5);
          const wrist = new THREE.Vector3(0, -0.07, 0.01);
          const elbow = new THREE.Vector3(side * 0.06, -0.36, 0.2);
          const dir = new THREE.Vector3().subVectors(elbow, wrist);
          const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.064, dir.length(), 4), this.mat('sleeve'));
          sleeve.position.copy(wrist).addScaledVector(dir, 0.5);
          sleeve.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
          fist.add(sleeve);
          g.add(fist);
          this.handsFists.push(fist);
        };
        addFist(1, -0.03);
        addFist(-1, 0.05);
      } else if (kind === 'rock') {
        // A fist-sized chunk of valley granite: flat-shaded, chipped edges.
        const stone = new THREE.MeshStandardMaterial({ color: 0x6d6a5f, roughness: 0.96, metalness: 0.02, flatShading: true });
        const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.105, 0), stone);
        rock.scale.set(1.05, 0.82, 1.3);
        rock.position.set(0.015, 0.115, -0.01);
        rock.rotation.set(0.35, 0.7, 0.18);
        g.add(rock);
        const chip = new THREE.Mesh(new THREE.ConeGeometry(0.042, 0.1, 4), stone);
        chip.position.set(0.075, 0.14, -0.07);
        chip.rotation.set(1.1, 0.4, -0.7);
        g.add(chip);
        this.box(g, 'glovePad', 0.058, 0.026, 0.05, 0.008, 0.045, 0.01, 0.2, 0, 0.1);
      } else {
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.021, 0.52, 8), this.mat('tanDark'));
        handle.rotation.z = 0.18;
        handle.position.set(0, 0, 0);
        g.add(handle);
        const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.024, 0.16, 8), this.mat('black'));
        wrap.rotation.z = 0.18;
        wrap.position.set(0, -0.08, 0);
        g.add(wrap);
        if (kind === 'hatchet') {
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.16, 0.1), this.mat('steelDark'));
          head.position.set(0.075, 0.18, 0);
          g.add(head);
          const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.045, 6, 1, false, 0, Math.PI), this.mat('steel'));
          blade.rotation.z = Math.PI / 2;
          blade.position.set(0.115, 0.18, 0);
          blade.scale.set(1, 1, 0.75);
          g.add(blade);
          const poll = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), this.mat('steelDark'));
          poll.position.set(-0.03, 0.18, 0);
          g.add(poll);
        } else {
          const head = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.34), this.mat('steelDark'));
          head.position.set(0, 0.19, 0);
          head.rotation.x = 0.1;
          g.add(head);
          for (const s of [-1, 1]) {
            const spike = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.17, 5), this.mat('steel'));
            spike.position.set(0, 0.19, s * 0.24);
            spike.rotation.x = s > 0 ? Math.PI / 2 : -Math.PI / 2;
            g.add(spike);
          }
        }
      }
      addHand(g);
      g.visible = false;
      this.scene.add(g);
      this.meleeGroups[kind] = g;
    };
    make('rock');
    make('hatchet');
    make('pickaxe');
    make('bare');
  }

  /** 'hands' is the old name for the bare-fist rig; 'bare' is the game's. */
  private normalizeTool(tool: MeleeTool): MeleeTool {
    return tool === 'hands' ? 'bare' : tool;
  }

  setMelee(tool: MeleeTool, active: boolean) {
    tool = this.normalizeTool(tool);
    this.meleeActive = active;
    this.meleeTool = tool;
    if (active) {
      for (const rig of Object.values(this.rigs)) rig.group.visible = false;
      for (const [kind, group] of Object.entries(this.meleeGroups)) group.visible = kind === tool;
    } else {
      for (const group of Object.values(this.meleeGroups)) group.visible = false;
    }
  }

  setMeleeSwing(t: number) {
    this.meleeSwing = clamp01(t);
  }

  updateMelee(dt: number, player: Player, mainCamera: THREE.PerspectiveCamera) {
    const tool = this.normalizeTool(this.meleeTool);
    const g = this.meleeGroups[tool];
    if (!g) return;
    this.meleeTime += dt;

    const p = this.meleeSwing;
    const bob = Math.min(1, Math.hypot(player.vel.x, player.vel.z) / 6) * (1 - player.adsT * 0.7);

    if (tool === 'bare') {
      // Two-fist flurry: each fist follows the swing with a small delay, so
      // bare hands read as alternating jabs instead of one floating block.
      g.position.set(Math.cos(this.meleeTime * 5.4) * 0.004 * bob, -0.02 + Math.sin(this.meleeTime * 10.8) * 0.006 * bob, -0.1);
      g.rotation.set(0, 0, 0);
      for (let i = 0; i < this.handsFists.length; i++) {
        const f = this.handsFists[i];
        const side = i === 0 ? 1 : -1;
        const pp = clamp01((p - i * 0.1) / 0.75);
        const s = pp < 0.3 ? 0 : pp < 0.6 ? (pp - 0.3) / 0.3 : 1 - (pp - 0.6) / 0.4;
        const punch = 1 - Math.pow(1 - clamp01(s), 3);
        f.position.set(side * 0.13 - side * 0.045 * punch, -0.1 + 0.11 * punch + bob * 0.01, (i === 0 ? -0.03 : 0.05) - 0.36 * punch);
        f.rotation.set(-0.18 - 0.5 * punch, side * -0.22, side * 0.16);
      }
      return;
    }

    let windup = 0, strike = 0, recover = 0;
    if (p < 0.28) windup = p / 0.28;
    else if (p < 0.58) strike = (p - 0.28) / 0.3;
    else recover = (p - 0.58) / 0.42;

    const swingCurve = strike > 0 ? 1 - Math.pow(1 - strike, 3) : 0;
    const baseX = 0.2 + windup * 0.06 - swingCurve * 0.22 + recover * 0.16;
    const baseY = -0.28 + windup * 0.16 - swingCurve * 0.28 + recover * 0.12;
    const baseZ = -0.4 - windup * 0.06 + swingCurve * 0.12 - recover * 0.06;
    const rotX = 0.2 - windup * 0.55 + swingCurve * 1.35 - recover * 0.8;
    const rotZ = -0.15 - windup * 0.65 + swingCurve * 1.7 - recover * 1.1;
    const rotY = 0.35 + windup * 0.35 - swingCurve * 0.85 + recover * 0.5;

    g.position.set(
      baseX + Math.cos(this.meleeTime * 5.4) * 0.004 * bob,
      baseY + Math.sin(this.meleeTime * 10.8) * 0.006 * bob + Math.sin(this.meleeTime * 1.5) * 0.003,
      baseZ
    );
    g.rotation.set(rotX, rotY, rotZ);
  }

  activate(id: string) {
    this.meleeActive = false;
    for (const g of Object.values(this.meleeGroups)) g.visible = false;
    for (const [key, rig] of Object.entries(this.rigs)) rig.group.visible = key === id && this.lower <= 0.12;
    const rig = this.rigs[id];
    if (!rig) return;
    this.active = rig;
    this.lower = 0.0;
    this.firstFrame = false;
    rig.group.visible = true;
    // Reset pose.
    rig.group.position.copy(rig.hip.pos);
    rig.group.rotation.copy(rig.hip.rot);
  }

  kick(power = 1, adsT = 0, recovery = 1) {
    // Aiming braces the weapon: the visual kick is damped like the camera's.
    const scale = power * lerp(1, 0.55, clamp01(adsT));
    this.recoilVel += 2.8 * scale;
    this.recoilYawVel += (Math.random() - 0.5) * 1.4 * scale;
    // Heavier weapons settle slower; the spring constants stay in a safe band.
    this.recoilK = 240 * clamp(recovery, 0.6, 1.6);
    this.recoilC = 26 * Math.sqrt(clamp(recovery, 0.6, 1.6));
    this.flash();
  }

  flash() {
    const rig = this.active;
    if (!rig) return;
    rig.flashT = 0.055;
    rig.flash.visible = true;
    rig.flash.material.rotation = Math.random() * Math.PI * 2;
    rig.flashLight.intensity = 3.2;
    const casing = this.casingPool.find((c) => !c.visible);
    if (casing && rig.port) {
      casing.visible = true;
      casing.position.copy(rig.port.position);
      _v.set(1.0, 0.9, 0.15).applyEuler(rig.group.rotation);
      casing.userData.vel = _v.clone().multiplyScalar(0.55 + Math.random() * 0.4);
      casing.userData.spin = new THREE.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20);
      casing.userData.life = 0.75;
      casing.rotation.set(0, 0, 0);
    }
  }

  resetAfterRespawn() {
    this.lower = 0;
    this.prevYaw = 0;
    this.prevPitch = 0;
    this.firstFrame = true;
  }

  update(dt: number, weapon: Weapon, player: Player, mainCamera: THREE.PerspectiveCamera, scoped: boolean) {
    if (this.meleeActive) return;
    this.time += dt;

    // Weapon id from the active rig: find the one matching the weapon def.
    const rig = this.rigs[weapon.def.id];
    if (!rig) return;
    if (this.active !== rig) {
      this.activate(weapon.def.id);
    }
    const g = rig.group;

    // Mouse sway, driven by the camera delta.
    let dyaw = mainCamera.rotation.y - this.prevYaw;
    let dpitch = mainCamera.rotation.x - this.prevPitch;
    if (Math.abs(dyaw) > 0.5) dyaw = 0;
    this.prevYaw = mainCamera.rotation.y;
    this.prevPitch = mainCamera.rotation.x;
    const swayTargetX = clamp(-dyaw * 2.6, -0.045, 0.045);
    const swayTargetY = clamp(dpitch * 2.2, -0.035, 0.035);
    const sw = weapon.scoped ? 34 : 15;
    // Substep the springs: at 10 fps a single Euler step would explode.
    const springSteps = Math.max(1, Math.ceil(dt * 120));
    const sh = dt / springSteps;
    for (let i = 0; i < springSteps; i++) {
      this.swayVX += ((swayTargetX - this.swayX) * 150 - this.swayVX * sw) * sh;
      this.swayVY += ((swayTargetY - this.swayY) * 150 - this.swayVY * sw) * sh;
      this.swayX += this.swayVX * sh;
      this.swayY += this.swayVY * sh;
      this.recoilVel += (-this.recoil * this.recoilK - this.recoilVel * this.recoilC) * sh;
      this.recoil += this.recoilVel * sh;
      this.recoilYawVel += (-this.recoilYaw * this.recoilK - this.recoilYawVel * this.recoilC) * sh;
      this.recoilYaw += this.recoilYawVel * sh;
    }

    // Blend hip / ads / sprint pose.
    const ads = easeInOutCubic(weapon.adsT) * weapon.raised;
    const sprintAmt = clamp01((Math.hypot(player.vel.x, player.vel.z) - 5.6) / 2.4) * (1 - weapon.adsT) * (player.onGround ? 1 : 0.4);
    const pose = this.composePose(rig, ads, sprintAmt);
    // In ADS only the rear furniture between the eye and the optic is hidden.
    // The barrel, handguard, sights, magazine and hands all stay in frame.
    const hideRear = weapon.adsT > 0.62;
    const applyAdsVisibility = (obj: THREE.Object3D) => {
      for (const child of obj.children) {
        if (!child.userData?.keepVisible && child.userData?.hideAds) {
          child.visible = !hideRear;
        } else {
          child.visible = true;
          applyAdsVisibility(child);
        }
      }
    };
    for (const child of g.children) {
      if (child === rig.muzzle || child === rig.port || child === rig.flash) continue;
      if (child.userData?.hideAds) child.visible = !hideRear;
      else { child.visible = true; applyAdsVisibility(child); }
    }
    // The 3D optic fades out as the overlay sight picture fades in, so it can
    // never sit in front of the reticle.
    for (const child of g.children) {
      if (!child.userData?.opticGroup) continue;
      const k = 1 - smoothstep(0.45, 0.85, weapon.adsT);
      child.scale.setScalar(Math.max(0.001, k));
      child.visible = k > 0.02;
    }

    // Walk bob.
    const hspeed = Math.hypot(player.vel.x, player.vel.z);
    this.bobPhase += dt * (player.sprinting ? 10 : 7) * clamp01(hspeed / 5.5);
    const bobScale = (1 - weapon.adsT * 0.88) * clamp01(hspeed / 4);
    const bobX = Math.cos(this.bobPhase) * 0.008 * bobScale;
    const bobY = Math.sin(this.bobPhase * 2) * 0.006 * bobScale;

    // Idle breathing, steadied by aiming and by holding breath.
    const breathScale = (1 - weapon.adsT * 0.72) * (player.holdingBreath ? 0.22 : 1);
    const breathe = (Math.sin(this.time * 1.45) * 0.0035 + Math.sin(this.time * 0.63) * 0.002) * breathScale;

    // Reload pose.
    let reloadPose = 0;
    let reloadRot = 0;
    if (weapon.reloading) {
      const t = clamp01(weapon.reloadT / weapon.def.reloadTime);
      reloadPose = Math.sin(t * Math.PI);
      reloadRot = Math.sin(t * Math.PI);
      if (rig.mag) {
        const drop = t < 0.52 ? clamp01((t - 0.14) / 0.18) : clamp01((0.82 - t) / 0.2);
        rig.mag.position.y = rig.magBaseY - drop * 0.16;
        rig.mag.rotation.z = drop * 0.4;
      }
    } else if (rig.mag) {
      rig.mag.position.y = damp(rig.mag.position.y, rig.magBaseY, 20, dt);
      rig.mag.rotation.z = damp(rig.mag.rotation.z, 0, 20, dt);
    }

    // Bolt animation for the sniper.
    if (rig.bolt) {
      if (weapon.cycling) {
        const t = clamp01(weapon.cycleT / weapon.def.boltTime);
        const k = Math.sin(t * Math.PI);
        rig.bolt.rotation.z = k * 1.15;
        rig.bolt.position.z = 0.04 + k * 0.055;
      } else {
        rig.bolt.rotation.z = damp(rig.bolt.rotation.z, 0, 16, dt);
        rig.bolt.position.z = damp(rig.bolt.position.z, 0.04, 16, dt);
      }
    }

    // Lower for switch, reload, bolt cycle, scoped, or when a reflex/prism
    // overlay has fully taken over the sight picture.
    const actionLower = weapon.reloading || weapon.cycling ? 0.42 : 0;
    const overlaySight = weapon.def.sight === 'reddot' || weapon.def.sight === 'acog';
    const opticFull = overlaySight && weapon.adsT > 0.8;
    const targetLower = Math.max(weapon.scoped || opticFull ? 1 : 0, weapon.raised < 0.99 ? 0.55 : 0, actionLower);
    this.lower = damp(this.lower, targetLower, 18, dt);
    g.visible = this.lower < 0.92;
    const lowerOff = smoothstep(0, 1, this.lower);

    // Sprint / hip sway.
    const swayAmp = weapon.scoped ? 0.3 : 1;
    g.position.set(
      pose.pos.x + bobX + this.swayX * 0.35 * swayAmp,
      pose.pos.y + bobY + breathe + this.recoil * 0.02 - lowerOff * 0.22,
      pose.pos.z + this.recoil * 0.095 + lowerOff * 0.05
    );
    g.rotation.set(
      pose.rot.x + this.swayY * 0.5 + this.recoil * 0.24 + breathe * 0.55 + reloadRot * -0.25 - lowerOff * 0.5 + sprintAmt * -0.32,
      pose.rot.y + this.swayX * 0.6 + this.recoilYaw * 0.3 + reloadRot * 0.35 + sprintAmt * 0.5,
      pose.rot.z + this.swayX * 0.25 + this.recoilYaw * 0.4 + reloadPose * 0.22 + sprintAmt * 0.18
    );

    // Muzzle flash.
    if (rig.flashT > 0) {
      rig.flashT -= dt;
      if (rig.flashT <= 0) {
        rig.flash.visible = false;
        rig.flashLight.intensity = 0;
      } else {
        rig.flashLight.intensity = 3.2 * (rig.flashT / 0.055);
        rig.flash.scale.setScalar((rig.flash.userData.base ?? 0.3) * (0.8 + Math.random() * 0.5));
      }
    }

    // Casings.
    for (const c of this.casingPool) {
      if (!c.visible) continue;
      const vel = c.userData.vel as THREE.Vector3;
      const spin = c.userData.spin as THREE.Vector3;
      c.userData.life -= dt;
      if (c.userData.life <= 0) {
        c.visible = false;
        continue;
      }
      vel.y -= 3.2 * dt;
      c.position.addScaledVector(vel, dt);
      c.rotation.x += spin.x * dt;
      c.rotation.y += spin.y * dt;
      c.rotation.z += spin.z * dt;
    }
  }

  private composePose(rig: GunRig, ads: number, sprint: number): Pose {
    const hp = rig.hip, ap = rig.ads, sp = rig.sprint;
    const out: Pose = { pos: new THREE.Vector3(), rot: new THREE.Euler() };
    out.pos.lerpVectors(hp.pos, ap.pos, ads);
    out.pos.lerp(sp.pos, sprint * (1 - ads));
    out.rot.set(
      lerp(lerp(hp.rot.x, ap.rot.x, ads), sp.rot.x, sprint * (1 - ads)),
      lerp(lerp(hp.rot.y, ap.rot.y, ads), sp.rot.y, sprint * (1 - ads)),
      lerp(lerp(hp.rot.z, ap.rot.z, ads), sp.rot.z, sprint * (1 - ads))
    );
    return out;
  }

  muzzleWorld(mainCamera: THREE.PerspectiveCamera, out = new THREE.Vector3()) {
    if (!this.active) return out.copy(mainCamera.position);
    this.active.muzzle.getWorldPosition(out);
    return mainCamera.localToWorld(out);
  }
}

export class ViewModelPass extends Pass {
  constructor(private vm: ViewModel) {
    super();
    this.needsSwap = false;
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    if (!this.vm.vmVisible) return;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clearDepth();
    renderer.render(this.vm.scene, this.vm.camera);
    renderer.autoClear = autoClear;
  }
}
