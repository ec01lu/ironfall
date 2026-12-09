import * as THREE from 'three';
import { clamp01 } from '../core/utils';

export const SUN_DIR = new THREE.Vector3(0.58, 0.42, 0.52).normalize();

const vert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w; // pin to far plane
}
`;

const frag = /* glsl */ `
uniform vec3 uSun;
uniform float uTime;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uDay;
varying vec3 vDir;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i), b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0)), d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += noise(p) * a; p *= 2.03; a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.15, 1.0);

  // Gradient with a thicker warm band near the horizon.
  float t = pow(clamp(h, 0.0, 1.0), 0.22);
  vec3 col = mix(uHorizon, uZenith, t);

  // Warm scattering around the sun, strongest near the horizon.
  float sd = max(dot(d, uSun), 0.0);
  col += uSunColor * pow(sd, 8.0) * 0.09 * (1.0 - h * 0.55);
  col += uSunColor * pow(sd, 80.0) * 0.16;

  // Sun disc with a soft limb.
  float disc = smoothstep(0.99972, 0.99990, sd);
  col += uSunColor * disc * 4.0 * smoothstep(-0.12, 0.02, d.y);

  // Moon and stars come out as the sun sets. Both are a few cheap steps.
  float night = 1.0 - uDay;
  if (night > 0.01) {
    float md = max(dot(d, -uSun), 0.0);
    col += vec3(0.76, 0.8, 0.9) * smoothstep(0.99955, 0.99985, md) * 1.6 * night;
    vec2 sp = d.xz / (d.y + 0.35) * 220.0;
    float star = step(0.9965, hash(floor(sp)));
    col += vec3(0.85, 0.9, 1.0) * star * smoothstep(0.02, 0.3, d.y) * night * 0.8;
  }

  // Thin cirrus clouds projected onto a virtual plane.
  if (d.y > 0.01) {
    vec2 uv = d.xz / (d.y + 0.16) * 0.55;
    uv += vec2(uTime * 0.0018, uTime * 0.0011);
    float c1 = fbm(uv * 2.1 + 3.0);
    float c2 = fbm(uv * 5.3 - 7.0);
    float cloud = smoothstep(0.62, 0.9, c1 * 0.65 + c2 * 0.35);
    cloud *= smoothstep(0.0, 0.14, d.y);
    cloud *= 1.0 - smoothstep(0.45, 0.85, d.y) * 0.75;
    vec3 cloudCol = mix(vec3(0.92, 0.72, 0.55), vec3(1.25, 1.05, 0.86), pow(sd, 3.0));
    col = mix(col, cloudCol, cloud * 0.26);
  }

  // Ground haze below the horizon so the ring never shows a hard edge.
  col = mix(col, uHorizon * 0.86, smoothstep(0.0, -0.12, d.y));

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Sky {
  mesh: THREE.Mesh;
  sun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  uniforms: Record<string, THREE.IUniform>;
  env: THREE.Texture | null = null;
  sunDir = SUN_DIR.clone();
  mood: 'day' | 'dusk' | 'night' = 'day';
  /** 0..1 through the day: 0.25 sunrise, 0.5 noon, 0.75 sunset, 0 midnight. */
  timeOfDay = 0.36;
  /** Seconds for a full day/night cycle. */
  dayLength = 900;
  autoCycle = true;
  private timeBucket = -1;
  /** True when the shadow frustum moved since the last shadow render. */
  shadowMoved = true;
  /** True when a shadow caster was added, removed or moved since the last render. */
  shadowDirty = false;
  private shadowKey = new THREE.Vector3(NaN, NaN, NaN);

  /** Mark the sun shadow map for a refresh on the next gated frame. */
  markShadowDirty() {
    this.shadowDirty = true;
  }

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.uniforms = {
      uSun: { value: SUN_DIR.clone() },
      uTime: { value: 0 },
      uZenith: { value: new THREE.Color(0x1a5c9c) },
      uHorizon: { value: new THREE.Color(0xd98a52) },
      uSunColor: { value: new THREE.Color(0xffd7a1) },
      uDay: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1600, 48, 32), mat);
    this.mesh.frustumCulled = false;
    // Draw the sky after the opaque world: its fragment shader is expensive and
    // the depth test then discards every pixel the world already covers.
    this.mesh.renderOrder = 1000;
    this.mesh.name = 'sky';
    scene.add(this.mesh);

    scene.fog = new THREE.FogExp2(0xbfa184, 0.00058);

    this.sun = new THREE.DirectionalLight(0xffd2a0, 3.2);
    this.sun.position.copy(SUN_DIR).multiplyScalar(160);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    sc.left = -85;
    sc.right = 85;
    sc.top = 85;
    sc.bottom = -85;
    sc.near = 10;
    sc.far = 420;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.5;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xa8c2dc, 0x9d7a52, 0.9);
    scene.add(this.hemi);

    this.fill = new THREE.DirectionalLight(0x9dbcda, 0.42);
    this.fill.position.set(-SUN_DIR.x * 100, 60, -SUN_DIR.z * 100);
    scene.add(this.fill);

    this.buildEnvironment();
  }

  private buildEnvironment() {
    const envScene = new THREE.Scene();
    const skyClone = new THREE.Mesh(this.mesh.geometry, this.mesh.material);
    skyClone.frustumCulled = false;
    envScene.add(skyClone);
    // A dim ground disc so downward reflections are sandy, not black.
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(500, 24),
      new THREE.MeshBasicMaterial({ color: 0x8a7154, side: THREE.DoubleSide })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    envScene.add(ground);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const rt = pmrem.fromScene(envScene, 0.04, 0.1, 1200);
    this.env = rt.texture;
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.42;
    pmrem.dispose();
  }

  update(dt: number, player: THREE.Vector3) {
    this.uniforms.uTime.value += dt;
    if (this.autoCycle) {
      this.timeOfDay = (this.timeOfDay + dt / this.dayLength) % 1;
      this.applyTime();
    }
    this.mesh.position.copy(player);
    // Keep the shadow frustum centred on the player with a stable texel grid.
    const step = 2;
    const px = Math.round(player.x / step) * step;
    const pz = Math.round(player.z / step) * step;
    const py = Math.round(player.y);
    if (px !== this.shadowKey.x || pz !== this.shadowKey.y || py !== this.shadowKey.z) {
      this.shadowKey.set(px, pz, py);
      this.shadowMoved = true;
    }
    this.sun.position.set(px + this.sunDir.x * 170, py + this.sunDir.y * 170 + 40, pz + this.sunDir.z * 170);
    this.sun.target.position.set(px, py, pz);
    this.sun.target.updateMatrixWorld();
  }

  /**
   * Continuous day/night palette. Cheap by design: it only re-colours the
   * lights and sky when the clock has moved half a percent of a day, and it
   * never rebuilds the environment map or the shadow map.
   */
  private applyTime() {
    const bucket = Math.round(this.timeOfDay * 200);
    if (bucket === this.timeBucket) return;
    this.timeBucket = bucket;

    const t = this.timeOfDay;
    const elev = Math.sin((t - 0.25) * Math.PI * 2);
    const day = clamp01((elev - 0.02) / 0.43);
    const dusk = Math.max(0, 1 - Math.abs(elev) / 0.3) * (1 - day * 0.4);
    const az = (t - 0.25) * Math.PI * 2;
    this.sunDir.set(Math.cos(az) * 0.85, Math.max(-0.6, elev), Math.sin(az) * 0.55).normalize();
    this.uniforms.uSun.value.copy(this.sunDir);
    this.uniforms.uDay.value = day;

    const mix = (night: number, dayC: number, duskC: number) => {
      const c = new THREE.Color(night).lerp(new THREE.Color(dayC), day);
      return c.lerp(new THREE.Color(duskC), dusk * 0.7);
    };
    (this.uniforms.uZenith.value as THREE.Color).copy(mix(0x040a1a, 0x1a5c9c, 0x2a3560));
    (this.uniforms.uHorizon.value as THREE.Color).copy(mix(0x1c2a3d, 0xd98a52, 0xe07a3e));
    (this.uniforms.uSunColor.value as THREE.Color).copy(mix(0x8ea6d8, 0xffd7a1, 0xff9b5c));

    this.sun.color.copy(mix(0x9db4e0, 0xffd2a0, 0xffa468));
    this.sun.intensity = 0.22 + day * 3.0;
    this.hemi.color.copy(mix(0x5f7ea8, 0xa8c2dc, 0x9f8fae));
    this.hemi.groundColor.copy(mix(0x3a3226, 0x9d7a52, 0x7c5a3e));
    this.hemi.intensity = 0.34 + day * 0.56;
    this.fill.color.copy(mix(0x6d88b8, 0x9dbcda, 0x7b6fa8));
    this.fill.intensity = 0.5 + day * -0.08;
    this.scene.environmentIntensity = 0.24 + day * 0.18;
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(mix(0x18222e, 0xbfa184, 0xa7785c));
      fog.density = 0.00095 - day * 0.00037;
    }
    this.renderer.toneMappingExposure = 1.32 - day * 0.26;
    this.mood = day > 0.6 ? 'day' : dusk > 0.35 ? 'dusk' : 'night';
    this.shadowMoved = true;
  }

  /** Swap the lighting palette for a deployment. */
  setMood(mood: 'day' | 'dusk' | 'night') {
    this.mood = mood;
    this.timeOfDay = mood === 'night' ? 0.0 : mood === 'dusk' ? 0.75 : 0.5;
    this.timeBucket = -1;
    this.applyTime();
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (mood === 'night') {
      this.sunDir.set(0.34, 0.5, -0.42).normalize();
      (this.uniforms.uZenith.value as THREE.Color).setHex(0x040a1a);
      (this.uniforms.uHorizon.value as THREE.Color).setHex(0x1c2a3d);
      (this.uniforms.uSunColor.value as THREE.Color).setHex(0x8ea6d8);
      this.uniforms.uSun.value.copy(this.sunDir);
      this.sun.color.setHex(0x9db4e0);
      this.sun.intensity = 1.15;
      this.hemi.color.setHex(0x5f7ea8);
      this.hemi.groundColor.setHex(0x3a3226);
      this.hemi.intensity = 0.82;
      this.fill.color.setHex(0x6d88b8);
      this.fill.intensity = 0.7;
      this.scene.environmentIntensity = 0.24;
      if (fog) { fog.color.setHex(0x18222e); fog.density = 0.00095; }
      this.scene.background = null;
      this.renderer.toneMappingExposure = 1.32;
    } else if (mood === 'dusk') {
      this.sunDir.set(-0.62, 0.24, 0.44).normalize();
      (this.uniforms.uZenith.value as THREE.Color).setHex(0x2a3560);
      (this.uniforms.uHorizon.value as THREE.Color).setHex(0xe07a3e);
      (this.uniforms.uSunColor.value as THREE.Color).setHex(0xff9b5c);
      this.uniforms.uSun.value.copy(this.sunDir);
      this.sun.color.setHex(0xffa468);
      this.sun.intensity = 2.4;
      this.hemi.color.setHex(0x9f8fae);
      this.hemi.groundColor.setHex(0x7c5a3e);
      this.hemi.intensity = 0.75;
      this.fill.color.setHex(0x7b6fa8);
      this.fill.intensity = 0.6;
      this.scene.environmentIntensity = 0.32;
      if (fog) { fog.color.setHex(0xa7785c); fog.density = 0.0007; }
      this.renderer.toneMappingExposure = 1.1;
    } else {
      this.sunDir.copy(SUN_DIR);
      (this.uniforms.uZenith.value as THREE.Color).setHex(0x1a5c9c);
      (this.uniforms.uHorizon.value as THREE.Color).setHex(0xd98a52);
      (this.uniforms.uSunColor.value as THREE.Color).setHex(0xffd7a1);
      this.uniforms.uSun.value.copy(this.sunDir);
      this.sun.color.setHex(0xffd2a0);
      this.sun.intensity = 3.2;
      this.hemi.color.setHex(0xa8c2dc);
      this.hemi.groundColor.setHex(0x9d7a52);
      this.hemi.intensity = 0.9;
      this.fill.color.setHex(0x9dbcda);
      this.fill.intensity = 0.42;
      this.scene.environmentIntensity = 0.42;
      if (fog) { fog.color.setHex(0xbfa184); fog.density = 0.00058; }
      this.renderer.toneMappingExposure = 1.06;
    }
    // The shadow map colouring is static per deployment.
    this.shadowKey.set(NaN, NaN, NaN);
    this.shadowMoved = true;
    this.shadowDirty = true;
    this.sun.shadow.needsUpdate = true;
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as any;
  }
}
