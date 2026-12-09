import * as THREE from 'three';
import { Surface } from '../core/collision';
import { spriteTexture } from '../core/textures';
import { rand, clamp01 } from '../core/utils';

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  drag: number;
}

const PARTICLE_VERT = /* glsl */ `
attribute float aLife;
attribute float aSize;
attribute vec3 aColor;
varying float vLife;
varying vec3 vColor;
void main() {
  vLife = aLife;
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * (420.0 / max(0.001, -mv.z));
}
`;

const PARTICLE_FRAG = /* glsl */ `
uniform sampler2D uMap;
varying float vLife;
varying vec3 vColor;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  float a = t.a * clamp(vLife, 0.0, 1.0);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor * t.rgb, a);
}
`;

class ParticleSystem {
  points: THREE.Points;
  private parts: Particle[] = [];
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private lifeAttr: THREE.BufferAttribute;
  private sizeAttr: THREE.BufferAttribute;
  private max: number;

  constructor(scene: THREE.Scene, max = 900, blending: THREE.Blending = THREE.AdditiveBlending) {
    this.max = max;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(max * 3);
    const col = new Float32Array(max * 3);
    const life = new Float32Array(max);
    const size = new Float32Array(max);
    for (let i = 0; i < max; i++) pos[i * 3 + 1] = -1000;
    this.posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
    this.lifeAttr = new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aColor', this.colAttr);
    geo.setAttribute('aLife', this.lifeAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: spriteTexture('glow') } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.geo = geo;
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  spawn(pos: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, size: number, life: number, gravity = 9, drag = 1.5) {
    if (this.parts.length >= this.max) this.parts.shift();
    this.parts.push({
      pos: pos.clone(),
      vel: vel.clone(),
      life,
      maxLife: life,
      size,
      gravity,
      drag,
      colorR: color.r,
      colorG: color.g,
      colorB: color.b,
    });
  }

  update(dt: number) {
    const pos = this.posAttr.array as Float32Array;
    const col = this.colAttr.array as Float32Array;
    const life = this.lifeAttr.array as Float32Array;
    const size = this.sizeAttr.array as Float32Array;
    let i = 0;
    for (let p = this.parts.length - 1; p >= 0; p--) {
      const part = this.parts[p];
      part.life -= dt;
      if (part.life <= 0) {
        this.parts.splice(p, 1);
        continue;
      }
      part.vel.y -= part.gravity * dt;
      part.vel.multiplyScalar(Math.max(0, 1 - part.drag * dt));
      part.pos.addScaledVector(part.vel, dt);
      pos[i * 3] = part.pos.x;
      pos[i * 3 + 1] = part.pos.y;
      pos[i * 3 + 2] = part.pos.z;
      const a = clamp01(part.life / part.maxLife);
      col[i * 3] = part.colorR * a;
      col[i * 3 + 1] = part.colorG * a;
      col[i * 3 + 2] = part.colorB * a;
      life[i] = a;
      size[i] = part.size;
      i++;
    }
    for (let k = this.parts.length; k < this.max; k++) {
      life[k] = 0;
      pos[k * 3 + 1] = -1000;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.lifeAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }
}

// Extend particle with colour (kept out of the interface above for brevity).
interface Particle {
  colorR: number;
  colorG: number;
  colorB: number;
}

const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

export interface Tracer {
  mesh: THREE.Mesh;
  active: boolean;
  life: number;
  fade: number;
}

export class Effects {
  private particles: ParticleSystem;
  private decals: { mesh: THREE.Mesh; life: number }[] = [];
  private decalPool: THREE.Mesh[] = [];
  private tracerPool: Tracer[] = [];
  private lights: { light: THREE.PointLight; life: number; base: number }[] = [];
  private flashSprites: { sprite: THREE.Sprite; life: number; max: number }[] = [];
  private dust: THREE.Points;
  private dustPos: THREE.BufferAttribute;
  private dustData: { x: number; y: number; z: number; spd: number; phase: number }[] = [];
  private time = 0;

  constructor(private scene: THREE.Scene, private getFocus: () => THREE.Vector3) {
    this.particles = new ParticleSystem(scene, 1000);

    const holeTex = spriteTexture('hole');
    const bloodTex = spriteTexture('blood');
    for (let i = 0; i < 70; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          map: holeTex,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -4,
          color: 0xffffff,
          opacity: 0.9,
        })
      );
      m.visible = false;
      m.renderOrder = 3;
      scene.add(m);
      this.decalPool.push(m);
    }
    this.bloodTex = bloodTex;

    for (let i = 0; i < 28; i++) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshBasicMaterial({
          color: 0xffe2b0,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        })
      );
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracerPool.push({ mesh, active: false, life: 0, fade: 1 });
    }

    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffbb77, 0, 22, 2);
      scene.add(light);
      this.lights.push({ light, life: 0, base: 0 });
    }
    const flashTex = spriteTexture('muzzle');
    for (let i = 0; i < 6; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: flashTex,
          color: 0xffd49a,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          toneMapped: false,
        })
      );
      sprite.visible = false;
      scene.add(sprite);
      this.flashSprites.push({ sprite, life: 0, max: 0.05 });
    }

    // Ambient dust motes around the player.
    const dustCount = 420;
    const positions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 26;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = Math.random() * 8 + 0.2;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      this.dustData.push({ x, y, z, spd: 0.15 + Math.random() * 0.5, phase: Math.random() * 10 });
    }
    const dg = new THREE.BufferGeometry();
    this.dustPos = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
    dg.setAttribute('position', this.dustPos);
    dg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const dustMat = new THREE.PointsMaterial({
      size: 0.035,
      map: spriteTexture('glow'),
      color: 0xffe8c8,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.dust = new THREE.Points(dg, dustMat);
    this.dust.frustumCulled = false;
    scene.add(this.dust);
  }

  private bloodTex: THREE.Texture;

  acquireTracer(): Tracer {
    let t = this.tracerPool.find((t) => !t.active);
    if (!t) {
      t = this.tracerPool[0];
    }
    t.active = true;
    t.mesh.visible = true;
    t.life = 0.9;
    t.fade = 1;
    return t;
  }

  updateTracer(t: Tracer, pos: THREE.Vector3, dir: THREE.Vector3, len = 7, width = 0.02) {
    if (!t.active) return;
    _q.setFromUnitVectors(Z, dir);
    t.mesh.position.copy(pos).addScaledVector(dir, -len * 0.5);
    t.mesh.quaternion.copy(_q);
    t.mesh.scale.set(width, width, len);
    (t.mesh.material as THREE.MeshBasicMaterial).opacity = 0.75;
  }

  releaseTracer(t: Tracer) {
    t.active = false;
    t.mesh.visible = false;
  }

  muzzleFlashWorld(pos: THREE.Vector3, scale = 0.4, enemy = false) {
    const s = this.flashSprites.find((f) => f.life <= 0) ?? this.flashSprites[0];
    s.sprite.visible = true;
    s.sprite.position.copy(pos);
    s.sprite.scale.setScalar(scale);
    s.sprite.material.rotation = Math.random() * Math.PI * 2;
    s.life = 0.055;
    s.max = 0.055;
    const l = this.lights.find((l) => l.life <= 0) ?? this.lights[0];
    l.light.position.copy(pos);
    l.light.color.setHex(enemy ? 0xffaa66 : 0xffcc88);
    l.life = 0.06;
    l.base = enemy ? 9 : 16;
    l.light.intensity = l.base;
  }

  impact(point: THREE.Vector3, normal: THREE.Vector3, mat: Surface) {
    const color = new THREE.Color();
    let n = 7;
    let size = 0.16;
    let speed = 3.2;
    if (mat === 'metal') {
      color.setRGB(1.0, 0.78, 0.42);
      n = 9;
      speed = 4.5;
      size = 0.09;
    } else if (mat === 'concrete' || mat === 'stone') {
      color.setRGB(0.9, 0.85, 0.76);
      n = 8;
      size = 0.12;
    } else if (mat === 'wood') {
      color.setRGB(0.75, 0.55, 0.33);
      n = 6;
      size = 0.1;
    } else {
      color.setRGB(0.82, 0.7, 0.52);
      n = 8;
      size = 0.2;
    }
    for (let i = 0; i < n; i++) {
      _dir.copy(normal).multiplyScalar(0.7).add(_v.randomDirection()).normalize();
      this.particles.spawn(
        point, _dir.clone().multiplyScalar(speed * (0.35 + Math.random())),
        color, size * (0.6 + Math.random() * 0.9),
        0.25 + Math.random() * 0.5,
        mat === 'metal' ? 6 : 7,
        2.2
      );
    }
    // Dust puff.
    for (let i = 0; i < 4; i++) {
      _dir.copy(normal).multiplyScalar(0.3).add(_v.randomDirection().multiplyScalar(0.6));
      this.particles.spawn(point, _dir.clone().multiplyScalar(0.6), new THREE.Color(0.72, 0.64, 0.5), 0.35 + Math.random() * 0.3, 0.7 + Math.random() * 0.6, 0.4, 1.2);
    }
    this.addDecal(point, normal, 'hole', 0.11 + Math.random() * 0.06);
  }

  bloodBurst(point: THREE.Vector3, dir: THREE.Vector3) {
    const c = new THREE.Color(0.55, 0.06, 0.05);
    for (let i = 0; i < 10; i++) {
      _dir.copy(dir).multiplyScalar(0.4).add(_v.randomDirection().multiplyScalar(1.4)).normalize();
      this.particles.spawn(
        point, _dir.clone().multiplyScalar(1 + Math.random() * 2.6), c,
        0.1 + Math.random() * 0.12, 0.3 + Math.random() * 0.4, 8, 1.4
      );
    }
  }

  /** Big, wet headshot burst: spray, dark chunks and a hanging mist. */
  headshot(point: THREE.Vector3, dir: THREE.Vector3) {
    const spray = new THREE.Color(0.62, 0.03, 0.02);
    const dark = new THREE.Color(0.3, 0.01, 0.01);
    for (let i = 0; i < 26; i++) {
      _dir.copy(dir).multiplyScalar(0.7).add(_v.randomDirection().multiplyScalar(2.2)).normalize();
      this.particles.spawn(
        point, _dir.clone().multiplyScalar(2 + Math.random() * 5), spray,
        0.09 + Math.random() * 0.16, 0.35 + Math.random() * 0.6, 8.5, 1.3
      );
    }
    for (let i = 0; i < 10; i++) {
      _dir.copy(dir).multiplyScalar(0.3).add(_v.randomDirection().multiplyScalar(1.6)).normalize();
      this.particles.spawn(
        point, _dir.clone().multiplyScalar(1.2 + Math.random() * 2.4), dark,
        0.18 + Math.random() * 0.22, 0.5 + Math.random() * 0.5, 10, 1.0
      );
    }
    for (let i = 0; i < 7; i++) {
      _dir.copy(dir).multiplyScalar(0.2).add(_v.randomDirection().multiplyScalar(0.8)).normalize();
      this.particles.spawn(
        point, _dir.clone().multiplyScalar(0.4 + Math.random()), spray,
        0.45 + Math.random() * 0.5, 0.7 + Math.random() * 0.7, 0.25, 2.2
      );
    }
  }

  debris(point: THREE.Vector3, dir: THREE.Vector3, count = 4) {
    const c = new THREE.Color(0.6, 0.52, 0.4);
    for (let i = 0; i < count; i++) {
      _dir.copy(dir).add(_v.randomDirection().multiplyScalar(1.2)).normalize();
      this.particles.spawn(point, _dir.clone().multiplyScalar(1.5 + Math.random() * 2), c, 0.12, 0.5, 9, 0.8);
    }
  }

  smoke(point: THREE.Vector3, radius = 0.6) {
    const c = new THREE.Color(0.35, 0.33, 0.3);
    for (let i = 0; i < 5; i++) {
      this.particles.spawn(
        point.clone().add(_v.randomDirection().multiplyScalar(radius)),
        new THREE.Vector3(rand(-0.2, 0.2), rand(0.5, 1.2), rand(-0.2, 0.2)),
        c, 0.8, 1.5, -0.2, 0.4
      );
    }
  }

  addDecal(point: THREE.Vector3, normal: THREE.Vector3, kind: 'hole' | 'blood', size: number) {
    let mesh = this.decalPool.find((m) => !m.visible);
    if (!mesh) mesh = this.decalPool[0];
    mesh.visible = true;
    const mat = mesh.material as THREE.MeshBasicMaterial;
    mat.map = kind === 'blood' ? this.bloodTex : spriteTexture('hole');
    mat.color.setHex(kind === 'blood' ? 0x8a1410 : 0xffffff);
    mat.opacity = kind === 'blood' ? 0.85 : 0.95;
    mesh.position.copy(point).addScaledVector(normal, 0.012);
    _q.setFromUnitVectors(Z, normal);
    mesh.quaternion.copy(_q);
    mesh.rotateZ(Math.random() * Math.PI * 2);
    mesh.scale.setScalar(size * (0.8 + Math.random() * 0.4));
    // Pull decals out of the list when they are reused.
    this.decals.push({ mesh, life: 30 });
  }

  update(dt: number, focus: THREE.Vector3) {
    this.time += dt;
    this.particles.update(dt);

    for (const t of this.tracerPool) {
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        t.mesh.visible = false;
      }
    }
    for (const d of this.decals) {
      d.life -= dt;
      if (d.life <= 0) d.mesh.visible = false;
    }

    for (const l of this.lights) {
      if (l.life > 0) {
        l.life -= dt;
        l.light.intensity = Math.max(0, l.base * (l.life / 0.06));
        if (l.life <= 0) l.light.intensity = 0;
      }
    }
    for (const s of this.flashSprites) {
      if (s.life > 0) {
        s.life -= dt;
        s.sprite.scale.setScalar(s.sprite.scale.x * (1 + dt * 1.2));
        if (s.life <= 0) s.sprite.visible = false;
      }
    }

    // Dust drift around the camera.
    const arr = this.dustPos.array as Float32Array;
    for (let i = 0; i < this.dustData.length; i++) {
      const d = this.dustData[i];
      d.x += Math.sin(this.time * 0.3 + d.phase) * d.spd * dt;
      d.y += Math.sin(this.time * 0.7 + d.phase * 2) * 0.08 * dt;
      d.z += Math.cos(this.time * 0.24 + d.phase) * d.spd * dt;
      // Wrap into a 56m box around the player.
      let x = d.x - focus.x, y = d.y - focus.y, z = d.z - focus.z;
      const B = 28;
      if (x > B) { d.x -= B * 2; x -= B * 2; }
      if (x < -B) { d.x += B * 2; x += B * 2; }
      if (z > B) { d.z -= B * 2; z -= B * 2; }
      if (z < -B) { d.z += B * 2; z += B * 2; }
      if (y > 9) { d.y -= 9; y -= 9; }
      if (y < 0.2) { d.y += 9; y += 9; }
      arr[i * 3] = focus.x + x;
      arr[i * 3 + 1] = focus.y + y;
      arr[i * 3 + 2] = focus.z + z;
    }
    this.dustPos.needsUpdate = true;
  }
}
