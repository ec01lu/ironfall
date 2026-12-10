import * as THREE from 'three';
import { createPalette, DayNightCycle, SkyPalette, worldClock } from '../survival/daynight';
import { PALETTE } from '../style/palette';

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
uniform vec3 uMoon;
uniform vec3 uMoonColor;
uniform float uTime;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uNight;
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

  // Sun disc with a soft limb; it sinks below the horizon instead of
  // glowing through the ground.
  float disc = smoothstep(0.99972, 0.99990, sd) * smoothstep(-0.03, 0.06, uSun.y);
  col += uSunColor * disc * 4.0;

  // Moon disc, halo and cheap procedural stars for the night half.
  float md = max(dot(d, uMoon), 0.0);
  float moonDisc = smoothstep(0.99955, 0.99988, md);
  col += uMoonColor * (moonDisc * 2.4 + pow(md, 140.0) * 0.12) * uNight;
  if (uNight > 0.02 && d.y > 0.02) {
    vec2 sp = d.xz / (d.y + 0.32) * 90.0;
    vec2 cell = floor(sp);
    vec2 f = fract(sp) - 0.5;
    float h = hash(cell);
    float pt = smoothstep(0.34, 0.02, length(f));
    float twinkle = 0.6 + 0.4 * sin(uTime * 0.9 + h * 47.0);
    float star = smoothstep(0.9955, 0.999, h) * pt * twinkle;
    col += vec3(0.78, 0.84, 1.0) * star * uNight * smoothstep(0.02, 0.2, d.y) * 0.85;
  }

  // Thin cirrus clouds projected onto a virtual plane.
  if (d.y > 0.01 && uDay > 0.02) {
    vec2 uv = d.xz / (d.y + 0.16) * 0.55;
    uv += vec2(uTime * 0.0018, uTime * 0.0011);
    float c1 = fbm(uv * 2.1 + 3.0);
    float c2 = fbm(uv * 5.3 - 7.0);
    float cloud = smoothstep(0.62, 0.9, c1 * 0.65 + c2 * 0.35);
    cloud *= smoothstep(0.0, 0.14, d.y);
    cloud *= 1.0 - smoothstep(0.45, 0.85, d.y) * 0.75;
    vec3 cloudCol = mix(vec3(0.92, 0.72, 0.55), vec3(1.25, 1.05, 0.86), pow(sd, 3.0));
    // Clouds go dark and thin out at night so they do not read as daylight.
    cloudCol *= mix(0.22, 1.0, uDay);
    col = mix(col, cloudCol, cloud * 0.26 * (0.3 + 0.7 * uDay));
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
  moonDir = new THREE.Vector3(0, -1, 0);
  mood: 'day' | 'dusk' | 'night' = 'day';
  /** Shared day/night clock driving the sun, moon, sky and lighting. */
  cycle: DayNightCycle = worldClock;
  /** Reusable palette; sampling never allocates. */
  palette: SkyPalette = createPalette();
  /** True when the day/night cycle advances and drives the lighting. */
  cycleEnabled = true;
  /** True when the shadow frustum moved since the last shadow render. */
  shadowMoved = true;
  /** True when a shadow caster was added, removed or moved since the last render. */
  shadowDirty = false;
  private shadowKey = new THREE.Vector3(NaN, NaN, NaN);
  private lastShadowSun = new THREE.Vector3(NaN, NaN, NaN);

  /** Mark the sun shadow map for a refresh on the next gated frame. */
  markShadowDirty() {
    this.shadowDirty = true;
  }

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.uniforms = {
      uSun: { value: SUN_DIR.clone() },
      uMoon: { value: new THREE.Vector3(0, -1, 0) },
      uMoonColor: { value: new THREE.Color(PALETTE.moon) },
      uTime: { value: 0 },
      uZenith: { value: new THREE.Color(PALETTE.skyDayZenith) },
      uHorizon: { value: new THREE.Color(PALETTE.skyDayHorizon) },
      uSunColor: { value: new THREE.Color(PALETTE.skyDaySun) },
      uNight: { value: 0 },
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

    scene.fog = new THREE.FogExp2(PALETTE.fogDay, 0.00058);

    this.sun = new THREE.DirectionalLight(PALETTE.sunLight, 3.2);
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

    this.hemi = new THREE.HemisphereLight(PALETTE.hemiDaySky, PALETTE.hemiDayGround, 0.9);
    scene.add(this.hemi);

    this.fill = new THREE.DirectionalLight(PALETTE.fillDay, 0.42);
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
      new THREE.MeshBasicMaterial({ color: PALETTE.hemiDayGround, side: THREE.DoubleSide })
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
    if (this.cycleEnabled) this.cycle.update(dt);
    this.applyCycle();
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
    // A moving sun invalidates the cached shadow map too, but only refresh it
    // when it has actually swung a little: the cycle is minutes long.
    if (this.lastShadowSun.dot(this.sunDir) < 0.9999) {
      this.lastShadowSun.copy(this.sunDir);
      this.shadowMoved = true;
    }
    // After sunset the sun is below the horizon; keep the light above it so
    // the ground is lit from the sky, not from underneath.
    const lightY = Math.max(0.12, this.sunDir.y);
    this.sun.position.set(px + this.sunDir.x * 170, py + lightY * 170 + 40, pz + this.sunDir.z * 170);
    this.sun.target.position.set(px, py, pz);
    this.sun.target.updateMatrixWorld();
  }

  /** Push the current clock time onto shader, lights, fog and exposure. */
  private applyCycle() {
    const p = this.cycle.sample(this.palette);
    this.cycle.sunDirection(this.sunDir);
    this.moonDir.copy(this.sunDir).negate();

    const u = this.uniforms;
    (u.uSun.value as THREE.Vector3).copy(this.sunDir);
    (u.uMoon.value as THREE.Vector3).copy(this.moonDir);
    (u.uMoonColor.value as THREE.Color).copy(p.moon);
    (u.uZenith.value as THREE.Color).copy(p.zenith);
    (u.uHorizon.value as THREE.Color).copy(p.horizon);
    (u.uSunColor.value as THREE.Color).copy(p.sun);
    u.uNight.value = p.night;
    u.uDay.value = p.day;

    this.sun.color.copy(p.sun);
    this.sun.intensity = p.sunIntensity;
    this.hemi.color.copy(p.hemiSky);
    this.hemi.groundColor.copy(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    // The fill light doubles as moonlight: it sits opposite the sun.
    this.fill.color.copy(p.fill);
    this.fill.intensity = p.fillIntensity;
    this.fill.position.set(
      this.sun.target.position.x - this.sunDir.x * 100,
      60,
      this.sun.target.position.z - this.sunDir.z * 100
    );
    this.scene.environmentIntensity = p.envIntensity;
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.color.copy(p.fog);
      fog.density = p.fogDensity;
    }
    this.renderer.toneMappingExposure = p.exposure;
    this.mood = this.cycle.phase();
  }

  /** 0..1 through the day, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset. */
  get timeOfDay() {
    return this.cycle.t;
  }

  /** Jump the clock to a time of day and refresh the lighting at once. */
  setTime(t: number) {
    this.cycle.setTime(t);
    this.applyCycle();
    this.shadowMoved = true;
  }

  /** Pause or resume the cycle (debug, photo mode). */
  setCycle(enabled: boolean) {
    this.cycleEnabled = enabled;
  }

  /**
   * Jump to a named part of the day. Kept for deployments and debug scripts;
   * the cycle keeps running from there.
   */
  setMood(mood: 'day' | 'dusk' | 'night') {
    this.mood = mood;
    this.cycle.setTime(mood === 'night' ? 0.92 : mood === 'dusk' ? 0.745 : 0.36);
    this.applyCycle();
    // The shadow map colouring changed: throw the cached map away.
    this.shadowKey.set(NaN, NaN, NaN);
    this.shadowMoved = true;
    this.shadowDirty = true;
    this.sun.shadow.needsUpdate = true;
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as any;
  }
}
