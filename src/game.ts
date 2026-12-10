import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { clamp, clamp01, damp, DEG, formatTime, lerp, rand, smoothstep, TAU } from './core/utils';
import { Input } from './core/input';
import { CollisionWorld, Surface } from './core/collision';
import { AudioEngine } from './core/audio';

import { Heightfield, LOCATIONS, PLAY_RADIUS } from './world/heightfield';
import { createWorldApi, WorldApi } from './world/api';
import { buildTerrain, TerrainStreamer } from './world/terrain';
import { Sky } from './world/sky';
import { Level } from './world/outpost';
import { ResourceField } from './world/resources';
import { SurvivalSystem } from './survival/survival'; // survival-hook: wildlife, drops, campfire comfort
import {
  ACTIVITIES, ActivityId, ActivityState, ActivityStates, activitiesComplete, activityById,
  freshActivities, MONUMENTS, MonumentDef, setMonumentLayout, setWorldMonuments,
} from './world/monuments';
import { CaptureNetwork, CaptureSave, CAPTURE_TICKETS, conquestFlags } from './world/capture';
import { MISSION_MONUMENTS, MonumentEvent, MonumentInstance, MonumentLoot, MonumentManager, MonumentSave } from './world/monuments/index';

import { Player } from './entities/player';
import { Arsenal, Weapon, WeaponId, WEAPONS } from './entities/weapon';
import { ViewModel, ViewModelPass } from './entities/viewmodel';
import { Enemy, EnemySpawn, EnemyType } from './entities/enemy';
import { SquadMate, SquadOrder, SquadShot } from './entities/squad';
import { createVehicles, Vehicle } from './entities/vehicle';

import { Effects } from './fx/effects';
import { HUD, GameSettings, HotSlot, KitView, ContactView, CONTACT_RANGE } from './ui/hud';
import { OpticOverlay } from './ui/optic';
import { WorldMap, WorldMapData } from './ui/worldmap';
import { WEAPON_ICON, MELEE_ICONS, iconSvg } from './items/icons';
import { Inventory } from './items/inventory';
import { Hotbar, HotbarEntry, MeleeId } from './items/hotbar';
import { AMMO_FOR, ITEMS, ItemId, START_INVENTORY } from './items/items';
import { canCraft, payCost, RECIPES } from './items/crafting';
import { BUILD_DEFS, BuildType, BuildingSystem } from './building/building';
import { spriteTexture } from './core/textures';

type State = 'loading' | 'menu' | 'playing' | 'paused' | 'dead' | 'victory';

interface Bullet {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  weapon: Weapon;
  tracer: { mesh: THREE.Mesh } & any;
  life: number;
  dist: number;
}

interface LootBag {
  mesh: THREE.Group;
  x: number;
  z: number;
  items: { id: ItemId; count: number }[];
  weapon?: WeaponId;
}

interface LootCrate {
  id: string;
  x: number;
  z: number;
  y: number;
  label: string;
  items: { id: ItemId; count: number }[];
  weapon?: WeaponId;
  opened: boolean;
  group: THREE.Group;
  lid: THREE.Group;
  glow: THREE.Mesh;
}

const GRADE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uRes: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uRes;
    varying vec2 vUv;
    void main() {
      vec2 c = vUv - 0.5;
      float d = length(c);
      float ca = d * d * 0.0035;
      vec3 col;
      col.r = texture2D(tDiffuse, vUv + c * ca).r;
      col.g = texture2D(tDiffuse, vUv).g;
      col.b = texture2D(tDiffuse, vUv - c * ca).b;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.055);
      col *= 1.0 - d * d * 0.22;
      float n = fract(sin(dot(vUv * uRes + uTime, vec2(12.9898, 78.233))) * 43758.5453);
      col += (n - 0.5) * 0.012;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

const SAVE_KEY = 'ironfall.save.v1';
const BEST_KEY = 'ironfall.bests.v1';

// Scratch vectors reused by the per-frame simulation so it allocates nothing.
const _step = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pt = new THREE.Vector3();

export class Game {
  renderer!: THREE.WebGLRenderer;
  camera!: THREE.PerspectiveCamera;
  scene = new THREE.Scene();
  composer!: EffectComposer;
  renderPass!: RenderPass;
  vmPass!: ViewModelPass;
  bloom!: UnrealBloomPass;
  grade!: ShaderPass;
  output!: OutputPass;

  input!: Input;
  hud = new HUD();
  optic = new OpticOverlay();
  audio = new AudioEngine();
  hf = new Heightfield();
  terrain!: TerrainStreamer;
  /** Shared open-world contract; the world lane grows the real implementation. */
  world: WorldApi = createWorldApi(this.hf);
  /** Named places in the world, for the map, saves and debug tooling. */
  readonly locations = LOCATIONS;
  collision = new CollisionWorld();
  sky!: Sky;
  level!: Level;
  resources!: ResourceField;
  survival!: SurvivalSystem; // survival-hook
  building!: BuildingSystem;
  player!: Player;
  viewmodel!: ViewModel;
  effects!: Effects;
  arsenal!: Arsenal;

  inventory = new Inventory();
  enemies: Enemy[] = [];
  /** Two friendly bots that follow the player and give covering fire. */
  squad: SquadMate[] = [];
  /** Downed state: bleed out once per life, a squadmate or a bandage can revive. */
  downed = false;
  downedT = 0;
  downedUsed = false;
  reviveT = 0;
  selfRepairT = 0;
  private readonly DOWNED_TIME = 25;
  private readonly REVIVE_TIME = 3;
  private readonly SELF_REPAIR_TIME = 4;
  /** Conquest flags for assault deployments (null in the other modes). */
  private capture: CaptureNetwork | null = null;
  /** The monument layer built on the shared world contract. */
  monuments!: MonumentManager<Enemy>;
  private monumentSave: MonumentSave | null = null;
  lootBags: LootBag[] = [];
  crates: LootCrate[] = [];
  vehicles: Vehicle[] = [];
  driving: Vehicle | null = null;
  private seatVec = new THREE.Vector3();
  private driveHudCache = '';
  bullets: Bullet[] = [];
  private goneEnemies: Enemy[] = [];
  enemyTracers: { from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number; tracer: any }[] = [];

  state: State = 'loading';
  paused = false;
  buildMode = false;
  selectedSlot = 3;
  mode: 'gun' | 'melee' = 'gun';
  meleeTool: MeleeId = 'bare';
  meleeSwinging = false;
  meleeT = 0;
  meleeHit = false;
  meleeCooldown = 0;

  /** The open-world mission board: every activity and where it stands. */
  activities: ActivityStates = freshActivities();
  /** Six quick slots, assigned from the inventory panel. */
  hotbar = new Hotbar();
  selectedHotbar = 0;
  /** Full-screen map (M). The simulation pauses underneath it. */
  mapOpen = false;
  worldMap!: WorldMap;

  /** Foothold camp chain, independent of the other activities. */
  footholdStage = 0;
  conquestActive = false;
  raidActive = false;
  cellInstalled = false;
  defenseTotal = 90;
  private clearBanner = false;
  /** True once the reinforcement pool has emptied, so the win fires once. */
  private captureVictory = false;
  /** Which Conquest win path to show on the end screen. */
  private winReason: 'clear' | 'tickets' = 'clear';
  /** Queued end-of-run transitions; resetWorld cancels them so a restart never
   *  inherits a victory the previous run was still waiting to show. */
  private victoryTimer: ReturnType<typeof setTimeout> | null = null;
  private endScreenTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every reset; a timer from an older run compares and bails. */
  private runToken = 0;
  /** Coarse mirror of the activity chain for saves and the debug API. */
  missionStage = 0;
  hasFuelCell = false;
  bagPlaced = false;
  campfirePlaced = false;
  respawnPoint: { x: number; z: number } | null = null;
  defenseT = 0;
  defenseWave = 0;

  /** Weapons the player currently owns. A fresh drop starts with the revolver. */
  unlocked: Set<WeaponId> = new Set<WeaponId>(['revolver']);
  threat = 1;
  siegeStarted = false;
  siegeCleared = false;
  siegeGroup: Enemy[] = [];
  raidCounter = false;
  huntT = 0;
  huntGroups = 0;

  hunger = 92;
  thirst = 88;
  score = 0;
  stats = { kills: 0, heads: 0, shots: 0, hits: 0, longestShot: 0, startTime: 0, elapsed: 0 };
  deathT = 0;
  respawnIn = 0;
  /** Seconds of post-insertion / post-respawn damage immunity. */
  spawnProtectT = 0;

  wind = new THREE.Vector2(1, 0);
  windStrength = 1.4;
  rangeReading: number | null = null;
  rangeT = 0;
  interaction: { key: string; label: string; kind: string; id?: string } | null = null;
  private interactionCache = '';

  time = 0;
  menuTime = 0;
  private lastFrame = performance.now();
  private frameId = 0;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private lowFpsTime = 0;
  private goodFpsTime = 0;
  private perfTier = 0;
  private baseDpr = 1;
  private renderCount = 0;
  private realDt = 0.016;
  private saveTimer = 0;
  private triggerWarned = false;
  private thirstWarned = false;
  private hungerWarned = false;
  private expectUnlock = false;
  private settings: GameSettings;
  private scopedAlpha = 0;
  private wasLocked = false;
  private menuBest = { score: 0, time: 0, shot: 0 };
  private baseFov = 80;
  private lastHudVitals = 0;
  private lastPickup: string | null = null;
  private fuelCellMeshes: THREE.Object3D[] = [];
  private relayMesh!: THREE.Group;
  private relayBeacon!: THREE.Mesh;
  private waterMarks: THREE.Mesh[] = [];
  private debugScope = false;
  flashlight!: THREE.SpotLight;
  flashlightOn = false;

  constructor() {
    this.settings = this.hud.settings;
    this.baseFov = this.settings.fov;
  }

  /* ================================================================== */
  /* Boot                                                                */
  /* ================================================================== */

  async boot() {
    this.hud.showLoading(true);
    this.hud.showMenu(false);
    this.hud.setLoading(0.02, 'INITIALIZING RENDER CORE');

    const canvasHost = document.getElementById('stage')!;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.quality === 'high' ? 1.25 : this.settings.quality === 'medium' ? 1.0 : 0.85);
    this.baseDpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.info.autoReset = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // The world is static and enemies use fake contact shadows, so the sun map
    // can be refreshed a few times a second instead of every frame.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    canvasHost.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(this.baseFov, window.innerWidth / window.innerHeight, 0.06, 2600);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    // Weapon-mounted light for night deployments.
    this.flashlight = new THREE.SpotLight(0xffe2b8, 0, 55, 0.42, 0.55, 1.35);
    this.flashlight.position.set(0.18, -0.08, 0);
    this.flashlight.target.position.set(0, 0, -1);
    this.flashlight.castShadow = false;
    this.camera.add(this.flashlight);
    this.camera.add(this.flashlight.target);

    this.input = new Input(this.renderer.domElement);
    this.input.sensitivity = this.settings.sensitivity;
    this.input.onLockChange = (locked) => this.onLockChange(locked);
    this.input.onLockFail = () => this.onPointerLockFail();
    // If capture is lost, a plain canvas click retries it as a last resort.
    this.renderer.domElement.addEventListener('click', () => {
      if (this.state === 'playing' && !this.paused && !this.input.locked) this.input.lock();
    });

    this.hud.init({
      onStart: () => this.startNew(),
      onContinue: () => this.loadGame(),
      onResume: () => this.resume(),
      onAbort: () => this.toMenu(true),
      onRedeploy: () => this.startNew(),
      onMenu: () => this.toMenu(false),
      onPanelClose: () => this.closePanels(),
      onUseItem: (id) => this.useItem(id),
      onAssign: (slot, entry) => this.assignHotbar(slot, entry),
      onCraft: (id) => this.craft(id),
      onBuildSelect: (t) => this.selectBuild(t),
      onSettings: (s) => this.applySettings(s),
    });

    this.hud.setLoading(0.14, 'SCULPTING KILO VALLEY');
    await frameWait();
    this.sky = new Sky(this.scene, this.renderer);
    // The day/night clock lives in the sky; the world contract reads it.
    this.world.timeOfDay = () => this.sky.timeOfDay;

    this.hud.setLoading(0.3, 'GROWING SCRUB AND ROCK');
    await frameWait(16);
    this.terrain = buildTerrain(this.scene, this.hf, this.collision);

    this.hud.setLoading(0.5, 'RAISING OUTPOST KILO');
    await frameWait();
    this.level = new Level(this.hf, this.collision, this.scene, false);

    this.hud.setLoading(0.66, 'SCATTERING HARVESTABLES');
    await frameWait();
    this.resources = new ResourceField(this.scene, this.hf, this.collision, () => this.sky?.markShadowDirty(), this.world); // survival-hook: shared world for scatter

    this.hud.setLoading(0.78, 'PREPARING FIELD KIT');
    await frameWait();
    this.building = new BuildingSystem(this.scene, this.hf, this.collision, () => this.sky?.markShadowDirty(), this.world); // survival-hook: shared world for ground
    this.survival = new SurvivalSystem(this.scene); // survival-hook: wildlife and supply drops
    this.player = new Player(this.hf, this.collision, this.camera);
    this.player.spawn(LOCATIONS.spawn.x + 2, LOCATIONS.spawn.z + 10, 0.09);
    this.effects = new Effects(this.scene, () => this.player.camera.position);
    this.viewmodel = new ViewModel(this.camera);
    this.viewmodel.resize(window.innerWidth / window.innerHeight, 64);
    if (this.sky.env) this.viewmodel.setEnvironment(this.sky.env);

    this.hud.setLoading(0.9, 'ZEROING OPTICS');
    await frameWait();
    this.setupComposer();
    this.wirePlayer();
    this.arsenal = new Arsenal('revolver', 'revolver');
    this.arsenal.allowed = this.unlocked;
    this.wireArsenal();
    this.worldMap = new WorldMap();
    this.fuelCellMeshes = [];
    this.createRelay();
    this.createWaterMarks();
    this.mergeStaticScene();

    this.hud.setLoading(1, 'IRONFALL READY');
    await sleep(280);
    this.hud.showLoading(false);
    this.toMenu(false);
    this.loop();
  }

  private setupComposer() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const samples = this.settings.quality === 'low' ? 0 : this.settings.quality === 'medium' ? 0 : 2;
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.vmPass = new ViewModelPass(this.viewmodel);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.32, 0.5, 0.98);
    this.grade = new ShaderPass(GRADE_SHADER);
    this.output = new OutputPass();
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.vmPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.grade);
    this.composer.addPass(this.output);
    this.bloom.enabled = this.settings.quality === 'high';
  }

  private applySettings(s: GameSettings) {
    this.settings = s;
    this.baseFov = s.fov;
    this.input.sensitivity = s.sensitivity;
    this.audio.setVolume(s.volume);
    const maxDpr = s.quality === 'high' ? 1.25 : s.quality === 'medium' ? 1.0 : 0.85;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.baseDpr = dpr;
    this.perfTier = 0;
    this.renderer.setPixelRatio(dpr);
    this.composer?.setPixelRatio(dpr);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
    if (this.bloom) this.bloom.enabled = s.quality === 'high';
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.needsUpdate = true;
    if (this.sky) {
      this.sky.sun.castShadow = true;
      this.sky.sun.shadow.mapSize.set(s.quality === 'low' ? 512 : 1024, s.quality === 'low' ? 512 : 1024);
      this.sky.sun.shadow.map?.dispose();
      this.sky.sun.shadow.map = null as any;
    }
    if (!s.cameraShake) this.player && (this.player.shake = 0);
  }

  private wirePlayer() {
    this.player.onFootstep = (surface, vol) => this.audio.footstep(surface, vol);
    this.player.onLand = (vol) => this.audio.land(vol);
    this.player.onDamage = (amount) => {
      this.audio.hurt();
      this.hud.damage(0);
      const dv = document.getElementById('damage-vignette')!;
      dv.style.opacity = String(Math.min(0.9, 0.35 + amount * 0.02));
      setTimeout(() => (dv.style.opacity = '0'), 180);
    };
    this.player.onDeath = () => this.onPlayerDeath();
  }

  private wireArsenal() {
    for (const id of Object.keys(WEAPONS) as WeaponId[]) {
      const w = this.arsenal.weapons[id];
      w.onFire = (e) => this.onWeaponFire(e);
      w.onReloadStep = (step) => this.audio.reloadStep(step);
      w.onBoltCycle = () => setTimeout(() => this.audio.boltCycle(), 160);
      w.onDryFire = () => this.audio.dryFire();
      w.onScopedChange = (s) => {
        if (s) this.audio.scopedIn();
      };
      w.onTakeAmmo = (n) => {
        const item = AMMO_FOR[id];
        const have = this.inventory.count(item);
        const take = Math.min(n, have);
        if (take > 0) this.inventory.remove(item, take);
        return take;
      };
      w.onAmmoChange = () => this.syncHudNow();
    }
    this.arsenal.onChange = (w) => {
      this.selectedSlot = w.def.slot === 'primary' ? 3 : 2;
      this.syncHudNow();
    };
    // Starting loads.
    for (const w of Object.values(this.arsenal.weapons)) w.mag = w.def.magSize;
  }

  /* ================================================================== */
  /* Reset / load / save                                                 */
  /* ================================================================== */

  private clearDynamic() {
    this.driving = null;
    this.capture?.dispose(this.scene);
    this.capture = null;
    for (const v of this.vehicles) v.dispose();
    this.vehicles = [];
    for (const e of this.enemies) e.dispose(this.scene);
    this.enemies = [];
    for (const m of this.squad) m.dispose(this.scene);
    this.squad = [];
    for (const b of this.lootBags) {
      this.scene.remove(b.mesh);
      disposeObject(b.mesh);
    }
    this.lootBags = [];
    for (const c of this.crates) {
      this.scene.remove(c.group);
      disposeObject(c.group);
    }
    this.crates = [];
    for (const b of this.bullets) this.effects.releaseTracer(b.tracer);
    this.bullets = [];
    for (const t of this.enemyTracers) this.effects.releaseTracer(t.tracer);
    this.enemyTracers = [];
  }

  /** A fresh drop into the one open world: a rock, a revolver and a few rounds. */
  private resetWorld() {
    this.cancelEndTimers();
    this.clearDynamic();
    this.hud.clearToasts();
    this.building.clear();
    this.resources.resetAll();
    this.activities = freshActivities();
    this.footholdStage = 0;
    this.conquestActive = false;
    this.raidActive = false;
    this.cellInstalled = false;
    this.siegeStarted = false;
    this.siegeCleared = false;
    this.siegeGroup = [];
    this.raidCounter = false;
    this.huntT = 0;
    this.huntGroups = 0;
    this.score = 0;
    this.stats = { kills: 0, heads: 0, shots: 0, hits: 0, longestShot: 0, startTime: this.time, elapsed: 0 };
    this.missionStage = 0;
    this.hasFuelCell = false;
    this.bagPlaced = false;
    this.campfirePlaced = false;
    this.respawnPoint = null;
    this.defenseTotal = 90;
    this.defenseT = this.defenseTotal;
    this.defenseWave = 0;
    this.clearBanner = false;
    this.captureVictory = false;
    this.winReason = 'clear';
    this.hunger = 96;
    this.thirst = 94;
    this.deathT = 0;
    this.respawnIn = 0;
    this.spawnProtectT = 2;
    this.clearDowned();
    this.buildMode = false;
    this.building.setSelected(null);
    this.hud.closeBuildDock();
    this.hud.closePanels();
    this.worldMap?.close();
    this.mapOpen = false;
    this.mode = 'melee';
    this.meleeTool = 'bare';
    this.selectedHotbar = 0;
    this.selectedSlot = 0;
    this.player.scoped = false;
    this.player.adsT = 0;
    this.input.mouse = [false, false, false];
    this.input.mousePressed = [false, false, false];
    this.input.wheel = 0;
    this.meleeSwinging = false;
    this.meleeT = 0;
    this.triggerWarned = false;
    this.thirstWarned = false;
    this.hungerWarned = false;

    this.inventory = new Inventory();
    // A Rust-style start: the rock in hand, a six-shot revolver and a handful
    // of rounds. Every other weapon is scavenged or taken off the dead.
    const kit: { id: ItemId; count: number }[] = [
      { id: 'ammo44', count: 18 },
      { id: 'bandage', count: 1 },
      { id: 'canteen', count: 1 },
      { id: 'berry', count: 2 },
    ];
    for (const it of kit) this.inventory.add(it.id, it.count);
    this.inventory.setCanteenSips(2);
    this.inventory.onChange = () => this.syncHudNow();

    this.unlocked = new Set<WeaponId>(['revolver']);
    this.arsenal = new Arsenal('revolver', 'revolver');
    this.arsenal.allowed = this.unlocked;
    this.wireArsenal();
    for (const w of Object.values(this.arsenal.weapons)) w.mag = 0;
    this.arsenal.current.mag = this.arsenal.current.def.magSize;
    this.arsenal.currentIndex = 0;
    this.hotbar = new Hotbar();
    this.hotbar.assign(0, { kind: 'melee', id: 'bare' });
    this.hotbar.assign(1, { kind: 'weapon', id: 'revolver' });
    this.hotbar.onChange = () => this.syncHudNow();
    this.threat = this.computeThreat();

    for (const m of this.fuelCellMeshes) m.visible = true;
    this.viewmodel.setVisible(true);
    this.showMeleeRig(true);
    if (this.relayBeacon) this.relayBeacon.material = this.relayBeacon.material;
    const spawn = this.world.spawn();
    this.player.spawn(spawn.x, spawn.z, 0.3);
    this.player.health = 100;
    this.setupMonuments();
    this.spawnGarrison();
    this.createLootCrates();
    this.setupCapture();
    this.vehicles = createVehicles(this.scene, this.hf, this.collision);
    for (const v of this.vehicles) v.onBoundaryHit = () => this.hud.toast('VALLEY BOUNDARY — TURN BACK', 'bad');
    this.windAngle = Math.random() * TAU;
    this.windStrength = 0.7 + Math.random() * 1.4;
    this.setWind();
    this.saveTimer = 0;
  }

  /** Starts the open world. The old level/loadout arguments survive for the debug API only. */
  startNew(_levelId?: string, primary?: WeaponId, secondary?: WeaponId) {
    if (this.state === 'loading') return;
    this.audio.init();
    if (this.arsenal) this.hud.closePanels();
    this.startNewCore(primary, secondary);
  }

  private startNewCore(primary?: WeaponId, secondary?: WeaponId) {
    this.monumentSave = null;
    this.resetWorld();
    if (primary) this.grantWeapon(primary, true);
    if (secondary) this.grantWeapon(secondary, false);
    this.spawnSquad();
    this.state = 'playing';
    this.paused = false;
    this.hud.showMenu(false);
    this.hud.showEnd(false);
    this.hud.showPause(false);
    this.hud.showHUD(true);
    this.hud.setRespawn(null);
    this.hud.setClickPrompt(false);
    this.hud.banner('KILO VALLEY // INSERTION', 'ONE VALLEY, NO EXTRACTION', 'FIND THE MONUMENTS. SCAVENGE. SURVIVE. [M] MAP', 4);
    this.input.lock();
    this.audio.init();
    this.audio.setVolume(this.settings.volume);
    this.player.updateCamera(0.016);
    this.camera.updateMatrixWorld();
    this.state = 'playing';
    this.save();
  }

  save() {
    if (this.state !== 'playing' && this.state !== 'paused' && this.state !== 'dead') return;
    try {
      const data = {
        v: 4,
        seed: this.world.config.seed,
        extent: this.world.config.extent,
        px: this.player.pos.x, py: this.player.pos.y, pz: this.player.pos.z,
        yaw: this.player.yaw, pitch: this.player.pitch,
        health: this.player.health,
        hunger: this.hunger, thirst: this.thirst,
        inv: this.inventory.serialize(),
        owned: [...this.unlocked],
        hotbar: this.hotbar.serialize(),
        slot: this.selectedHotbar,
        weapon: this.arsenal.current.def.id,
        melee: this.meleeTool,
        mode: this.mode,
        activities: this.activities,
        foothold: this.footholdStage,
        siegeCleared: this.siegeCleared,
        raidActive: this.raidActive,
        conquestActive: this.conquestActive,
        cellInstalled: this.cellInstalled,
        raidCounter: this.raidCounter,
        huntGroups: this.huntGroups,
        threat: this.threat,
        mags: Object.fromEntries(Object.entries(this.arsenal.weapons).map(([id, w]) => [id, w.mag])),
        mission: this.missionStage,
        cell: this.hasFuelCell,
        bag: this.bagPlaced,
        fire: this.campfirePlaced,
        respawn: this.respawnPoint,
        buildings: this.building.serialize(),
        nodes: this.resources.serialize(),
        crates: this.crates.map((c) => c.opened),
        score: this.score,
        stats: this.stats,
        time: this.time,
        defenseT: this.defenseT,
        defenseWave: this.defenseWave,
        windAngle: this.windAngle,
        windStrength: this.windStrength,
        cap: this.capture ? this.capture.serialize() : null,
        monuments: this.monuments ? this.monuments.serialize() : null,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch {
      /* storage full or blocked */
    }
  }

  hasSave() {
    try {
      return !!localStorage.getItem(SAVE_KEY);
    } catch {
      return false;
    }
  }

  loadGame() {
    let data: any = null;
    try {
      data = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    } catch { /* ignore */ }
    if (!data) {
      this.startNewCore();
      return;
    }
    this.audio.init();
    this.monumentSave = data.monuments ?? null;
    this.resetWorld();
    this.inventory.load(data.inv ?? []);
    this.inventory.onChange = () => this.syncHudNow();
    // Older saves carry `unlocked`; they get exactly what they had.
    const owned = (data.owned ?? data.unlocked) as WeaponId[] | undefined;
    this.unlocked = owned && owned.length ? new Set(owned) : new Set<WeaponId>(['revolver']);
    this.arsenal.allowed = this.unlocked;
    for (const w of Object.values(this.arsenal.weapons)) w.mag = data.mags?.[w.def.id] ?? (this.unlocked.has(w.def.id) ? w.def.magSize : 0);
    this.hotbar.restore(data.hotbar);
    // Older saves spawned with a rock; bare hands replaced it.
    for (let i = 0; i < Hotbar.SIZE; i++) {
      const e = this.hotbar.get(i);
      if (e?.kind === 'melee' && e.id === 'rock') this.hotbar.slots[i] = { kind: 'melee', id: 'bare' };
    }
    if (!this.hotbar.slots.some(Boolean)) {
      this.hotbar.assign(0, { kind: 'melee', id: 'bare' });
      this.hotbar.assign(1, { kind: 'weapon', id: 'revolver' });
    }
    this.hotbar.onChange = () => this.syncHudNow();
    this.selectedHotbar = clamp(data.slot ?? 0, 0, 5);
    this.meleeTool = (data.melee as MeleeId) ?? 'bare';
    if (this.meleeTool === 'rock') this.meleeTool = 'bare';
    this.mode = data.mode === 'melee' ? 'melee' : 'gun';
    const cur = data.weapon as WeaponId | undefined;
    if (cur && this.unlocked.has(cur)) this.arsenal.current = this.arsenal.weapons[cur];
    this.activities = { ...freshActivities(), ...(data.activities ?? {}) };
    this.footholdStage = data.foothold ?? 0;
    this.conquestActive = this.activities.conquest === 'active';
    this.raidActive = !!data.raidActive || this.activities.raid === 'active';
    this.cellInstalled = !!data.cellInstalled;
    this.siegeCleared = !!data.siegeCleared;
    this.raidCounter = !!data.raidCounter;
    this.huntGroups = data.huntGroups ?? 0;
    this.missionStage = data.mission ?? 0;
    this.hasFuelCell = !!data.cell;
    this.bagPlaced = !!data.bag;
    this.campfirePlaced = !!data.fire;
    this.respawnPoint = data.respawn ?? null;
    this.score = data.score ?? 0;
    this.stats = data.stats ?? this.stats;
    this.stats.startTime = this.time - (this.stats.elapsed ?? 0);
    this.hunger = data.hunger ?? 90;
    this.thirst = data.thirst ?? 85;
    this.defenseT = data.defenseT ?? 0;
    this.defenseWave = data.defenseWave ?? 0;
    this.windAngle = data.windAngle ?? 0;
    this.windStrength = data.windStrength ?? 1.2;
    this.setWind();

    this.clearDynamic();
    // clearDynamic also drops the vehicles resetWorld just built, so put the
    // drivable fleet back before the saved world is populated.
    this.vehicles = createVehicles(this.scene, this.hf, this.collision);
    for (const v of this.vehicles) v.onBoundaryHit = () => this.hud.toast('VALLEY BOUNDARY — TURN BACK', 'bad');
    this.spawnGarrison(true);
    this.createLootCrates();
    this.setupCapture(data.cap ?? undefined);
    for (let i = 0; i < this.crates.length; i++) {
      if (data.crates?.[i]) this.lootCrate(this.crates[i], true);
    }
    this.building.clear();
    if (data.buildings) this.building.load(data.buildings);
    if (data.nodes) this.resources.load(data.nodes);
    this.player.spawn(data.px ?? LOCATIONS.spawn.x, data.pz ?? LOCATIONS.spawn.z, data.yaw ?? 0);
    this.player.pitch = data.pitch ?? 0;
    this.player.health = Math.max(35, data.health ?? 100);
    this.spawnSquad();
    if (this.mode === 'melee') this.showMeleeRig(true);
    else this.viewmodel.activate(this.arsenal.current.def.id);
    this.threat = this.computeThreat();
    this.applyThreat();
    if (this.activities.foothold === 'active' && this.footholdStage === 1 && this.bagPlaced && this.campfirePlaced && !this.siegeCleared) {
      this.startSiege();
    }
    if (this.hasFuelCell) for (const m of this.fuelCellMeshes) m.visible = false;
    if (this.activities.defense === 'active') {
      this.defenseT = data.defenseT ?? 90;
      this.defenseWave = data.defenseWave ?? 1;
      this.startDefense(false);
    }
    this.state = 'playing';
    this.paused = false;
    this.hud.showMenu(false);
    this.hud.showEnd(false);
    this.hud.showHUD(true);
    this.hud.setRespawn(null);
    this.hud.setClickPrompt(false);
    this.hud.banner('WELCOME BACK', 'KILO VALLEY', 'YOUR FOOTPRINT REMAINS IN THE SAND.', 2.6);
    this.input.lock();
    this.player.updateCamera(0.016);
    this.camera.updateMatrixWorld();
    this.state = 'playing';
    this.save();
  }

  private getBests() {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) || '{"score":0,"time":0,"shot":0}');
    } catch {
      return { score: 0, time: 0, shot: 0 };
    }
  }

  private saveBests(victory: boolean) {
    const best = this.getBests();
    if (this.score > best.score) best.score = this.score;
    if (this.stats.longestShot > best.shot) best.shot = this.stats.longestShot;
    if (victory && (!best.time || this.stats.elapsed < best.time)) best.time = this.stats.elapsed;
    localStorage.setItem(BEST_KEY, JSON.stringify(best));
    this.menuBest = best;
  }

  private toMenu(saveFirst: boolean) {
    if (saveFirst) this.save();
    this.closeMap();
    this.state = 'menu';
    this.paused = false;
    this.buildMode = false;
    this.hud.closePanels();
    this.hud.closeBuildDock();
    this.building.setSelected(null);
    this.hud.showHUD(false);
    this.hud.showPause(false);
    this.hud.showEnd(false);
    this.hud.setRespawn(null);
    this.hud.setDowned(null);
    this.hud.setClickPrompt(false);
    this.hud.showMenu(true);
    this.hud.setMenuStats(this.getBests().score || null, this.getBests().time || null, this.getBests().shot || null, this.hasSave());
    this.input.unlock();
    this.menuTime = this.time;
    this.viewmodel.setVisible(false);
    if (this.state === 'menu') this.saveBestRefresh();
  }

  private saveBestRefresh() {
    this.menuBest = this.getBests();
    this.hud.setMenuStats(this.menuBest.score || null, this.menuBest.time || null, this.menuBest.shot || null, this.hasSave());
  }

  /* ================================================================== */
  /* Menu / pause / panels                                               */
  /* ================================================================== */

  private onLockChange(locked: boolean) {
    if (locked) {
      this.wasLocked = true;
      this.hud.setClickPrompt(false);
      return;
    }
    if (this.expectUnlock) return;
    if (this.state === 'playing' && !this.buildMode && !this.paused) {
      this.pause();
    } else if (this.state === 'dead') {
      // Browsers swallow the Escape keydown when it is what exits pointer
      // lock, so the death screen opens the pause menu on the unlock instead.
      this.pauseFromDeath();
    }
  }

  /** Pointer lock was refused: show the click-to-capture fallback. */
  private onPointerLockFail() {
    if (this.state !== 'playing' || this.paused || this.buildMode) return;
    this.hud.setClickPrompt(true);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.closeMap();
    this.state = 'paused';
    this.paused = true;
    this.hud.setClickPrompt(false);
    this.hud.setPauseStats(this.score, this.stats.kills, this.stats.shots ? (this.stats.hits / this.stats.shots) * 100 : 0);
    this.hud.showPause(true);
    this.input.unlock();
    this.save();
  }

  resume() {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    const wasDead = this.player?.dead === true;
    this.state = wasDead ? 'dead' : 'playing';
    this.paused = false;
    this.hud.showPause(false);
    this.hud.showEnd(false);
    this.hud.setClickPrompt(false);
    if (wasDead) this.hud.setRespawn(Math.max(0, 5 - this.deathT), this.respawnWhere());
    this.input.lock();
  }

  /** The death screen is not a dead end: pause / abort works from it. */
  private pauseFromDeath() {
    if (this.state !== 'dead') return;
    this.state = 'paused';
    this.paused = true;
    this.hud.setClickPrompt(false);
    this.hud.setRespawn(null);
    this.hud.setPauseStats(this.score, this.stats.kills, this.stats.shots ? (this.stats.hits / this.stats.shots) * 100 : 0);
    this.hud.showPause(true);
    this.input.unlock();
    this.save();
  }

  private respawnWhere() {
    return this.respawnPoint ? 'YOUR SLEEPING BAG' : 'FORWARD OPERATING BASE';
  }

  private closePanels() {
    if (this.state !== 'playing' && this.state !== 'paused') return;
    if (this.state === 'paused') return;
    this.hud.closePanels();
    this.hud.closeBuildDock();
    this.buildMode = false;
    this.building.setSelected(null);
    this.viewmodel.setVisible(true);
    this.paused = false;
    this.input.lock();
  }

  /* ================================================================== */
  /* World map (M)                                                       */
  /* ================================================================== */

  private openMap() {
    if (this.state !== 'playing' || this.paused || this.mapOpen) return;
    if (this.buildMode) this.exitBuild();
    if (this.hud.panelOpen) this.hud.closePanels();
    this.mapOpen = true;
    this.worldMap.open(this.mapData());
    this.audio.uiClick();
  }

  closeMap() {
    if (!this.mapOpen) return;
    this.mapOpen = false;
    this.worldMap.close();
  }

  private mapData(): WorldMapData {
    return {
      extent: this.world.config.extent,
      roads: this.world.roads(),
      player: { x: this.player.pos.x, z: this.player.pos.z, yaw: this.player.yaw },
      enemies: this.enemies.filter((e) => !e.dead).map((e) => ({ x: e.pos.x, z: e.pos.z })),
      activities: { ...this.activities },
      flags: this.conquestActive
        ? (this.capture?.points ?? []).map((p) => ({ id: p.def.id, label: p.def.label, x: p.def.x, z: p.def.z, owner: p.owner }))
        : [],
    };
  }

  private openInventory() {
    if (this.state !== 'playing' || this.paused) return;
    this.paused = true;
    this.expectUnlock = true;
    this.input.unlock();
    this.expectUnlock = false;
    this.hud.openInventory(this.inventory, this.kitView());
    if (this.buildMode) this.exitBuild();
    this.save();
  }

  /** Snapshot of everything the quick bar can hold. */
  private kitView(): KitView {
    const mags: Partial<Record<WeaponId, number>> = {};
    for (const [id, w] of Object.entries(this.arsenal.weapons)) mags[id as WeaponId] = w.mag;
    return {
      hotbar: this.hotbar.serialize(),
      weapons: [...this.unlocked],
      melee: this.ownedMelee(),
      mags,
    };
  }

  /** Inventory panel asked for a quick-slot change. */
  assignHotbar(slot: number, entry: HotbarEntry | null) {
    this.hotbar.assign(slot, entry);
    this.syncHudNow();
    this.hud.refreshInventory(this.inventory, this.kitView());
    this.save();
  }

  private openCrafting() {
    if (this.state !== 'playing' || this.paused) return;
    this.paused = true;
    this.expectUnlock = true;
    this.input.unlock();
    this.expectUnlock = false;
    this.hud.openCrafting(this.inventory, this.building.hasWorkbenchNear(this.player.pos));
    if (this.buildMode) this.exitBuild();
  }

  /* ================================================================== */
  /* Input / interaction                                                 */
  /* ================================================================== */

  private updateInput(dt: number) {
    const input = this.input;
    if (this.state !== 'playing') return;
    if (this.paused) return;

    if (input.tapped('Escape')) {
      // In build mode Esc drops the ghost instead of pausing.
      if (this.buildMode) {
        this.exitBuild();
        return;
      }
      if (this.hud.panelOpen) return;
      this.pause();
      return;
    }
    // Downed: no weapons, tools, building or interaction; crawl only.
    if (this.downed) return;
    if (this.driving) {
      if (input.tapped('KeyE')) this.exitVehicle();
      if (input.tapped('KeyF')) this.toggleFlashlight();
      return;
    }
    if (input.tapped('KeyM')) {
      this.openMap();
      return;
    }
    if (input.tapped('Tab')) {
      if (this.paused) return;
      this.openInventory();
      return;
    }
    if (input.tapped('KeyC')) {
      if (this.paused) return;
      this.openCrafting();
      return;
    }

    if (input.tapped('KeyB')) {
      if (this.buildMode) this.exitBuild();
      else this.enterBuild(this.building.selected ?? 'foundation');
    }

    if (this.buildMode) {
      const keys: [string, BuildType][] = [
        ['Digit1', 'foundation'], ['Digit2', 'wall'], ['Digit3', 'doorway'], ['Digit4', 'ceiling'],
        ['Digit5', 'barricade'], ['Digit6', 'campfire'], ['Digit7', 'sleeping_bag'], ['Digit8', 'workbench'],
      ];
      for (const [k, t] of keys) if (input.tapped(k)) this.selectBuild(t);
      return;
    }

    // Quick slots 1-6. Every weapon, tool and usable item lives in a slot the
    // player controls from the inventory panel.
    for (let i = 0; i < Hotbar.SIZE; i++) if (input.tapped(`Digit${i + 1}`)) this.selectHotbarSlot(i);
    if (input.wheel !== 0 && !this.arsenal.current.scoped) this.cycleHotbar(input.wheel > 0 ? 1 : -1);
    if (input.tapped('KeyX') && this.mode === 'melee') this.cycleMelee();
    if (input.tapped('KeyR')) {
      if (this.mode === 'gun') {
        const w = this.arsenal.current;
        const reserve = this.ammoReserve(w.def.id);
        if (reserve <= 0) this.hud.toast('NO AMMUNITION', 'bad');
        else w.reload();
      }
    }
    if (input.tapped('KeyZ') && this.mode === 'gun' && this.arsenal.current.def.scoped) {
      const steps = [100, 200, 300, 400, 500];
      const i = steps.indexOf(this.arsenal.current.zero);
      this.arsenal.current.zero = steps[(i + 1) % steps.length];
      this.hud.toast(`ZERO ${this.arsenal.current.zero}M`, '');
    }
    if (input.tapped('KeyQ')) this.rangefind();
    if (input.tapped('KeyE')) this.interact();
    if (input.tapped('KeyF')) this.toggleFlashlight();
    if (input.tapped('KeyG')) this.setSquadOrder('follow');
    if (input.tapped('KeyH')) this.setSquadOrder('hold');
  }

  private toggleFlashlight() {
    this.flashlightOn = !this.flashlightOn;
    this.flashlight.intensity = this.flashlightOn ? 45 : 0;
    this.audio.uiClick();
    this.hud.toast(this.flashlightOn ? 'WEAPON LIGHT ON' : 'WEAPON LIGHT OFF', '');
  }

  private lookSensitivity(weapon: Weapon | null) {
    let mul = 1;
    if (weapon) {
      mul = lerp(1, 0.6, weapon.adsT);
      if (weapon.scoped) mul = 0.5 * Math.pow(4 / weapon.zoom, 0.55);
      else if (weapon.def.sight === 'acog') mul *= lerp(1, 0.55, weapon.adsT);
      mul *= 1 - clamp01(weapon.def.hipSpread) * 0.2;
    }
    return this.settings.sensitivity * mul;
  }

  /** Bare hands are always with you; the hatchet and pickaxe are crafted or found. */
  hasMelee(id: MeleeId) {
    return id === 'bare' || (id !== 'rock' && this.inventory.count(id) > 0);
  }

  private ownedMelee(): MeleeId[] {
    const list: MeleeId[] = ['bare'];
    for (const id of ['hatchet', 'pickaxe'] as const) if (this.inventory.count(id) > 0) list.push(id);
    return list;
  }

  /**
   * Show the melee rig for what is in hand. Bare hands have no rig yet, so
   * hide every tool rather than drawing a rock the player does not have.
   */
  private showMeleeRig(active: boolean) {
    if (this.meleeTool === 'bare') this.viewmodel.setMelee('bare', active); // survival-hook: bare-hands rig
    else this.viewmodel.setMelee(this.meleeTool, active);
  }

  selectMelee() {
    if (this.state !== 'playing' || this.paused || this.buildMode) return;
    this.mode = 'melee';
    this.selectedSlot = 0;
    this.arsenal.current.scoped = false;
    this.arsenal.current.adsT = 0;
    this.player.scoped = false;
    this.player.adsT = 0;
    this.viewmodel.setVisible(true);
    this.showMeleeRig(true);
    this.audio.weaponSwitch();
    this.syncHudNow();
  }

  /** Equip one of the six quick slots. Empty slots do nothing. */
  selectHotbarSlot(i: number) {
    if (this.state !== 'playing' || this.paused || this.buildMode) return;
    const entry = this.hotbar.get(i);
    if (!entry) return;
    this.selectedHotbar = i;
    if (entry.kind === 'melee') {
      if (!this.hasMelee(entry.id)) {
        this.hud.toast(`NO ${entry.id.toUpperCase()} IN KIT`, 'bad');
        return;
      }
      this.meleeTool = entry.id;
      this.selectMelee();
    } else if (entry.kind === 'weapon') {
      this.equipWeapon(entry.id, i);
    } else {
      this.useItem(entry.id);
      this.syncHudNow();
    }
  }

  /** Draw an owned weapon without touching the hotbar. */
  equipWeapon(id: WeaponId, slot = this.hotbar.indexOf({ kind: 'weapon', id })) {
    if (this.state !== 'playing' || this.paused || this.buildMode) return;
    if (!this.unlocked.has(id)) return;
    this.mode = 'gun';
    this.selectedSlot = slot >= 0 ? slot : 0;
    if (slot >= 0) this.selectedHotbar = slot;
    this.viewmodel.setVisible(true);
    this.showMeleeRig(false);
    this.arsenal.select(id);
    this.viewmodel.activate(id);
    this.audio.weaponSwitch();
    this.syncHudNow();
  }

  cycleHotbar(dir: number) {
    for (let step = 1; step <= Hotbar.SIZE; step++) {
      const i = (this.selectedHotbar + dir * step + Hotbar.SIZE * 4) % Hotbar.SIZE;
      if (this.hotbar.get(i)) {
        this.selectHotbarSlot(i);
        return;
      }
    }
  }

  cycleMelee() {
    const owned = this.ownedMelee();
    if (owned.length < 2) {
      this.hud.toast('CRAFT A HATCHET OR PICKAXE FOR A BETTER TOOL', 'bad');
      return;
    }
    const i = owned.indexOf(this.meleeTool);
    this.meleeTool = owned[(i + 1) % owned.length];
    this.hotbar.assign(0, { kind: 'melee', id: this.meleeTool });
    this.showMeleeRig(this.mode === 'melee');
    this.audio.weaponSwitch();
    this.syncHudNow();
  }

  /** Pick a weapon up into the inventory. Never swaps what is in your hands. */
  grantWeapon(id: WeaponId, draw = false) {
    const known = this.unlocked.has(id);
    if (!known) {
      this.unlocked.add(id);
      this.arsenal.allowed = this.unlocked;
      let slot = this.hotbar.firstFree();
      if (slot < 0) slot = this.hotbar.firstOfKind('weapon');
      if (slot >= 0) this.hotbar.assign(slot, { kind: 'weapon', id });
      this.hud.toast(`${WEAPONS[id].name} ADDED TO INVENTORY${slot >= 0 ? ` — [${slot + 1}]` : ''}`, 'good');
      this.hud.pickup(`+ ${WEAPONS[id].name}`, 'good');
    }
    if (draw) this.equipWeapon(id);
    this.syncHudNow();
  }

  private enterVehicle(v: Vehicle) {
    if (this.driving) return;
    if (this.buildMode) this.exitBuild();
    this.driving = v;
    v.occupied = true;
    this.sky?.markShadowDirty();
    this.mode = 'gun';
    this.player.scoped = false;
    this.arsenal.current.scoped = false;
    this.arsenal.current.adsT = 0;
    this.player.adsT = 0;
    this.viewmodel.setVisible(false);
    const panel = document.getElementById('weapon-panel');
    if (panel) panel.style.display = 'none';
    this.hud.setInteraction(`<kbd>E</kbd> EXIT · <b>W A S D</b> DRIVE · <b>SPACE</b> BRAKE`);
    this.interactionCache = 'driving';
    this.audio.uiClick();
    this.hud.toast(`${v.name} STARTED`, 'good');
  }

  private exitVehicle(respawn = true) {
    const v = this.driving;
    if (!v) return;
    v.occupied = false;
    this.driving = null;
    const side = new THREE.Vector3(Math.cos(v.yaw), 0, -Math.sin(v.yaw)).multiplyScalar(2.2);
    if (respawn) this.player.spawn(v.pos.x + side.x, v.pos.z + side.z, v.yaw);
    this.sky?.markShadowDirty();
    this.viewmodel.setVisible(true);
    this.viewmodel.activate(this.arsenal.current.def.id);
    const panel = document.getElementById('weapon-panel');
    if (panel) panel.style.display = '';
    this.hud.setInteraction(null);
    this.interactionCache = '';
    this.audio.uiClick();
  }

  private updateDriving(dt: number) {
    const v = this.driving;
    if (!v) return;
    v.update(dt, this.input, true);
    const seat = v.seat(this.seatVec);
    this.player.pos.copy(seat);
    this.player.vel.set(0, 0, 0);
    this.player.curEye = 0;
    this.player.yaw = v.yaw;
    this.player.pitch = damp(this.player.pitch, -0.02, 6, dt);
    this.player.shake = damp(this.player.shake, 0, 10, dt);
    this.player.swayYaw = damp(this.player.swayYaw, 0, 12, dt);
    this.player.swayPitch = damp(this.player.swayPitch, 0, 12, dt);
    this.player.recoilPitch = damp(this.player.recoilPitch, 0, 12, dt);
    this.player.recoilYaw = damp(this.player.recoilYaw, 0, 12, dt);
    this.player.fov = this.settings.fov + clamp(v.speedKmh / 100, 0, 1) * 5;
    this.player.scoped = false;
    this.player.adsT = 0;
    this.player.onGround = true;
    this.player.updateCamera(dt);
    this.camera.updateMatrixWorld();
    const label = `<kbd>E</kbd> EXIT · <b>${Math.round(v.speedKmh)} KM/H</b> · W A S D DRIVE · SPACE BRAKE`;
    if (label !== this.driveHudCache) {
      this.driveHudCache = label;
      this.hud.setInteraction(label);
    }
  }

  private enterBuild(type: BuildType) {
    if (this.paused) return;
    this.buildMode = true;
    this.mode = 'melee';
    this.player.scoped = false;
    this.arsenal.current.scoped = false;
    this.arsenal.current.adsT = 0;
    this.viewmodel.setVisible(false);
    this.building.setSelected(type);
    this.building.update(this.player);
    this.hud.openBuildDock(type, this.inventory);
    this.audio.uiClick();
  }

  private exitBuild() {
    this.buildMode = false;
    this.building.setSelected(null);
    this.hud.closeBuildDock();
    this.viewmodel.setVisible(true);
    this.mode = 'gun';
    this.showMeleeRig(false);
    this.viewmodel.activate(this.arsenal.current.def.id);
  }

  private selectBuild(type: BuildType) {
    this.building.setSelected(type);
    this.hud.openBuildDock(type, this.inventory);
    this.audio.uiHover();
  }

  /* ================================================================== */
  /* Interaction                                                         */
  /* ================================================================== */

  private findInteraction() {
    const p = this.player.pos;
    const candidates: { kind: string; id?: string; label: string; dist: number }[] = [];
    const consider = (kind: string, x: number, z: number, label: string, id?: string, max = 3.2) => {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < max) candidates.push({ kind, id, label, dist: d });
    };
    for (const c of this.crates) {
      if (c.opened) continue;
      consider('crate', c.x, c.z, `LOOT <b>${c.label}</b>`, c.id, 3.0);
    }
    const monumentLoot = this.monuments?.nearestLoot(p);
    if (monumentLoot) consider('monument-loot', monumentLoot.loot.x, monumentLoot.loot.z, `LOOT <b>${monumentLoot.loot.label}</b>`, monumentLoot.loot.id, 2.8);
    for (const b of this.lootBags) {
      const extra = b.weapon ? ` · ${WEAPONS[b.weapon].name}` : '';
      consider('bag', b.x, b.z, `RECOVER <b>HOSTILE KIT</b>${extra}`, undefined, 2.8);
    }
    for (let i = 0; i < this.vehicles.length; i++) {
      const v = this.vehicles[i];
      if (v.occupied) continue;
      consider('vehicle', v.pos.x, v.pos.z, `ENTER <b>${v.name}</b>`, String(i), 4.2);
    }
    // Monument activities: stand in the ring and press E to begin.
    for (const m of MONUMENTS) {
      if (!m.activity || this.activities[m.activity] !== 'idle') continue;
      // Carrying the cell to the relay is an install, not a fresh defense run.
      if (m.activity === 'defense' && this.hasFuelCell) continue;
      consider('activity', m.x, m.z, `BEGIN <b>${activityById(m.activity).name}</b>`, m.activity, m.radius);
    }
    if (this.raidActive && !this.hasFuelCell) {
      consider('cell', this.consolePos().x, this.consolePos().z, 'EXTRACT <b>FUEL CELL</b>', undefined, 3.4);
    }
    if (this.hasFuelCell) {
      consider('relay', this.relayPos().x, this.relayPos().z, 'INSTALL <b>FUEL CELL</b>', undefined, 3.8);
    }
    if (this.inventory.canteenSips() < 3) {
      consider('water', LOCATIONS.water.x, LOCATIONS.water.z, 'REFILL <b>CANTEEN</b>', undefined, 3.0);
      consider('water', LOCATIONS.well.x, LOCATIONS.well.z, 'REFILL <b>CANTEEN</b>', undefined, 3.0);
    }
    const wb = this.building.nearestInteractable(p, 3.2);
    if (wb) consider('bench', wb.piece.x, wb.piece.z, 'USE <b>WORKBENCH</b>', undefined, 3.3);
    candidates.sort((a, b) => a.dist - b.dist);
    const best = candidates[0] ?? null;

    const key = best ? `${best.kind}:${best.id ?? ''}:${best.label}` : '';
    if (key !== this.interactionCache) {
      this.interactionCache = key;
      this.interaction = best ? { kind: best.kind, id: best.id, label: best.label, key: 'E' } : null;
      this.hud.setInteraction(best ? `<kbd>E</kbd> ${best.label}` : null);
    }
    return best;
  }

  private interact() {
    const hit = this.findInteraction();
    if (!hit) return;
    if (hit.kind === 'crate') {
      const c = this.crates.find((k) => k.id === hit.id);
      if (c) this.lootCrate(c);
    } else if (hit.kind === 'bag') {
      const b = this.lootBags.find((k) => Math.hypot(k.x - this.player.pos.x, k.z - this.player.pos.z) < 2.8);
      if (b) this.collectBag(b);
    } else if (hit.kind === 'cell') {
      this.takeFuelCell();
    } else if (hit.kind === 'relay') {
      this.installFuelCell();
    } else if (hit.kind === 'activity') {
      this.startActivity(hit.id as ActivityId);
    } else if (hit.kind === 'monument-loot') {
      const ml = this.monuments.nearestLoot(this.player.pos);
      if (ml) this.monuments.openLoot(ml.monument, ml.loot);
    } else if (hit.kind === 'water') {
      this.drinkFromSource();
    } else if (hit.kind === 'bench') {
      this.openCrafting();
    } else if (hit.kind === 'vehicle') {
      const v = this.vehicles[Number(hit.id)];
      if (v && !v.occupied) this.enterVehicle(v);
    }
  }

  private takeFuelCell() {
    if (!this.raidActive || this.hasFuelCell) return;
    this.hasFuelCell = true;
    this.missionStage = 3;
    for (const m of this.fuelCellMeshes) m.visible = false;
    this.audio.uiClick();
    this.hud.banner('OBJECTIVE UPDATED', 'FUEL CELL SECURED', 'CARRY IT TO THE RIDGE RELAY — NORTH-WEST', 3.2);
    this.hud.setInteraction(null);
    this.raidCounter = true;
    this.spawnCounterattack();
    this.save();
  }

  private installFuelCell() {
    if (!this.hasFuelCell) return;
    if (this.buildMode) this.exitBuild();
    this.hasFuelCell = false;
    this.cellInstalled = true;
    this.missionStage = 4;
    for (const m of this.fuelCellMeshes) m.visible = false;
    this.hud.banner('RELAY ONLINE', 'DEFEND THE UPLINK', 'INSTALLATION COMPLETE — HOSTILES INBOUND', 3.4);
    this.completeActivity('raid');
    if (this.activities.defense === 'idle') this.startActivity('defense');
    else if (this.activities.defense === 'active') this.startDefense(false, this.defenseTotal);
    this.save();
  }

  private drinkFromSource() {
    if (this.inventory.canteenSips() >= 3) {
      this.hud.toast('CANTEEN ALREADY FULL', '');
      return;
    }
    this.inventory.setCanteenSips(3);
    this.audio.uiClick();
    this.hud.toast('CANTEEN REFILLED — 3 SIPS', 'good');
    this.hud.pickup('+ WATER', 'good');
  }

  /* ================================================================== */
  /* Items / building / crafting                                         */
  /* ================================================================== */

  private useItem(id: ItemId) {
    if (this.state === 'menu' || this.state === 'loading') return;
    const def = ITEMS[id];
    if (id === 'canteen') {
      const sips = this.inventory.canteenSips();
      if (sips <= 0) {
        this.hud.toast('CANTEEN EMPTY — REFILL AT A WATER SOURCE', 'bad');
        return;
      }
      if (this.thirst >= 99) {
        this.hud.toast('NOT THIRSTY', '');
        return;
      }
      this.inventory.setCanteenSips(sips - 1);
      this.thirst = Math.min(100, this.thirst + (def.water ?? 30));
      this.audio.uiClick();
      this.hud.pickup('+ WATER', 'good');
    } else if (def.heal) {
      if (this.player.health >= 99.5) {
        this.hud.toast('HEALTH IS FULL', '');
        return;
      }
      if (!this.inventory.remove(id, 1)) return;
      this.player.health = Math.min(100, this.player.health + def.heal);
      this.audio.reloadStep(0);
      this.hud.pickup(`+${def.heal} HEALTH`, 'good');
    } else if (def.food || def.water) {
      if (this.hunger >= 99 && this.thirst >= 99) {
        this.hud.toast('NOT HUNGRY', '');
        return;
      }
      if (!this.inventory.remove(id, 1)) return;
      this.hunger = Math.min(100, this.hunger + (def.food ?? 0));
      this.thirst = Math.min(100, this.thirst + (def.water ?? 0));
      this.audio.reloadStep(1);
      this.hud.pickup(`+${def.food ?? 0} FOOD`, 'good');
    }
    this.hud.refreshInventory(this.inventory, this.kitView());
    this.syncHudNow();
    this.save();
  }

  private useHeal() {
    const id = this.inventory.bestHeal();
    if (!id) {
      this.hud.toast('NO MEDICAL SUPPLIES', 'bad');
      return;
    }
    this.useItem(id);
  }

  private consume() {
    if (this.thirst < 70 && this.inventory.canteenSips() > 0) {
      this.useItem('canteen');
      return;
    }
    const id = this.inventory.bestFood();
    if (!id) {
      if (this.inventory.canteenSips() > 0) this.useItem('canteen');
      else this.hud.toast('NO FOOD OR WATER', 'bad');
      return;
    }
    this.useItem(id);
  }

  private craft(recipeId: string) {
    const r = RECIPES.find((x) => x.id === recipeId);
    if (!r) return;
    const bench = this.building.hasWorkbenchNear(this.player.pos);
    if (!canCraft(r, this.inventory, bench)) {
      this.hud.toast('INSUFFICIENT MATERIALS', 'bad');
      return;
    }
    payCost(r, this.inventory);
    const left = this.inventory.add(r.out.id, r.out.count);
    if (left > 0) this.hud.toast('INVENTORY FULL — ITEMS LOST', 'bad');
    this.audio.uiClick();
    this.hud.toast(`${r.name.toUpperCase()} CRAFTED`, 'good');
    if (r.out.id === 'hatchet' || r.out.id === 'pickaxe') {
      this.meleeTool = r.out.id;
      this.hotbar.assign(0, { kind: 'melee', id: r.out.id });
      if (this.mode === 'melee') this.showMeleeRig(true);
    }
    this.hud.refreshCrafting(this.inventory);
    this.hud.refreshInventory(this.inventory, this.kitView());
    this.syncHudNow();
    this.checkStage();
    this.save();
  }

  private buildCost(type: BuildType) {
    return BUILD_DEFS[type].cost as Partial<Record<ItemId, number>>;
  }

  private canAfford(type: BuildType) {
    const cost = this.buildCost(type);
    return Object.entries(cost).every(([id, n]) => this.inventory.count(id as ItemId) >= (n as number));
  }

  private placeBuilding() {
    const type = this.building.selected;
    if (!type) return;
    if (!this.canAfford(type)) {
      this.hud.toast(`NEED ${Object.entries(this.buildCost(type)).map(([k, v]) => `${v} ${ITEMS[k as ItemId].short.toUpperCase()}`).join(' · ')}`, 'bad');
      return;
    }
    this.building.update(this.player);
    if (!this.building.target.valid) {
      this.hud.toast('CANNOT BUILD HERE', 'bad');
      return;
    }
    const piece = this.building.place();
    if (!piece) return;
    for (const [id, n] of Object.entries(this.buildCost(type))) this.inventory.remove(id as ItemId, n as number);
    if (type === 'sleeping_bag') {
      this.bagPlaced = true;
      this.respawnPoint = { x: piece.x, z: piece.z };
      this.hud.toast('RESPAWN POINT SET', 'good');
    }
    if (type === 'campfire') {
      this.campfirePlaced = true;
      this.hud.toast('CAMPFIRE LIT', 'good');
    }
    this.audio.reloadStep(1);
    this.hud.openBuildDock(type, this.inventory);
    this.hud.refreshInventory(this.inventory, this.kitView());
    this.syncHudNow();
    this.checkStage();
    this.save();
  }

  /* ================================================================== */
  /* Combat                                                              */
  /* ================================================================== */

  private ammoReserve(id: WeaponId) {
    return this.inventory.count(AMMO_FOR[id]);
  }

  private onWeaponFire(e: { weapon: Weapon; projectile: boolean; spread: number }) {
    const w = e.weapon;
    this.stats.shots++;
    const fwd = this.camera.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const a = Math.random() * TAU;
    // Suppressed hands are less steady: same recoil, wider cone.
    const spread = e.spread * (1 + this.player.suppression * 1.2);
    const r = Math.sqrt(Math.random()) * spread;
    fwd.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

    const muzzle = this.viewmodel.muzzleWorld(this.camera);
    // gunfeel hook: every weapon has its own synthesized voice.
    this.audio.shot(w.def.id, 0, 0);
    const flashSize = w.def.id === 'sniper' || w.def.id === 'dmr' ? 0.6 : w.def.id === 'shotgun' ? 0.55 : 0.3;
    this.effects.muzzleFlashWorld(muzzle, flashSize);
    // gunfeel hook: viewmodel kick follows the weapon's recoil profile.
    this.viewmodel.kick(w.def.recoilKick, w.adsT, w.def.recoilRecovery);
    this.hud.flash();
    this.player.shake = Math.max(this.player.shake, w.def.recoilKick * 0.22);
    this.alertEnemies(this.player.pos, w.def.projectile ? 280 : 190, true);
    this.suppressEnemiesNear(this.camera.position, fwd);

    if (e.projectile) {
      this.spawnBullet(w, fwd, muzzle);
    } else {
      const pellets = Math.max(1, w.def.pellets);
      for (let p = 0; p < pellets; p++) {
        let dir = fwd;
        if (pellets > 1) {
          const pa = Math.random() * TAU;
          const pr = Math.sqrt(Math.random()) * spread;
          dir = fwd.clone().addScaledVector(right, Math.cos(pa) * pr).addScaledVector(up, Math.sin(pa) * pr).normalize();
        }
        this.hitscan(w, dir, muzzle, p === 0);
      }
    }
  }

  /** Whizzing rounds pin enemies down: anything close to the shot line loses accuracy. */
  private suppressEnemiesNear(origin: THREE.Vector3, dir: THREE.Vector3) {
    // Cover stops the round and the panic with it: a hostile behind the wall
    // the shot just hit never hears it pass, so the shot only pins enemies in
    // front of the first impact (raycastWorld is the same test the round uses).
    const impact = this.raycastWorld(origin, dir, 90);
    const reach = impact ? impact.dist - 0.5 : 90;
    if (reach < 1) return;
    const v = new THREE.Vector3();
    for (const e of this.enemies) {
      if (e.dead) continue;
      v.set(e.pos.x - origin.x, e.pos.y + 1.1 - origin.y, e.pos.z - origin.z);
      const along = v.dot(dir);
      if (along < 1 || along > reach) continue;
      const perp = v.addScaledVector(dir, -along).length();
      if (perp < 2.2) e.suppress();
    }
  }

  private spawnBullet(w: Weapon, dir: THREE.Vector3, muzzle: THREE.Vector3) {
    const speed = w.def.bulletSpeed;
    const theta = Math.atan((9.81 * w.zero) / (2 * speed * speed));
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const shotDir = dir.clone().multiplyScalar(Math.cos(theta)).addScaledVector(up, Math.sin(theta)).normalize();
    const pos = this.camera.position.clone().addScaledVector(shotDir, 0.6);
    const tracer = this.effects.acquireTracer();
    this.bullets.push({
      pos,
      vel: shotDir.clone().multiplyScalar(speed),
      weapon: w,
      tracer,
      life: 2.2,
      dist: 0.6,
    });
  }

  private hitscan(w: Weapon, dir: THREE.Vector3, muzzle?: THREE.Vector3, tracer = false) {
    const origin = this.camera.position.clone();
    const hit = this.raycastShot(origin, dir, 900);
    const beast = this.survival.wildlife.rayHit(origin, dir, hit ? hit.dist : 900);
    const falloffAt = (d: number) => 1 - clamp((d - w.def.falloffStart) / Math.max(1, w.def.falloffEnd - w.def.falloffStart), 0, 1) * (1 - w.def.falloffMin);
    if (beast) {
      if (tracer && muzzle) this.addTracer(muzzle, origin.clone().addScaledVector(dir, beast.t));
      this.survival.wildlife.damage(beast.animal, w.def.damage * falloffAt(beast.t), dir, this);
      return;
    }
    if (!hit) return;
    if (tracer && muzzle) this.addTracer(muzzle, hit.point);
    if (hit.enemy) {
      const falloff = falloffAt(hit.dist);
      const dmg = w.def.damage * falloff * (hit.part === 'head' ? w.def.headMult : 1);
      this.stats.hits++;
      this.stats.longestShot = Math.max(this.stats.longestShot, hit.dist);
      this.effects.bloodBurst(hit.point, dir);
      this.damageEnemy(hit.enemy, dmg, hit.part === 'head', hit.point, dir, hit.dist, w.def.name);
    } else {
      this.effects.impact(hit.point, hit.normal, hit.mat);
      this.audio.impact(hit.mat, hit.dist, 0);
    }
  }

  private addTracer(from: THREE.Vector3, to: THREE.Vector3) {
    const tracer = this.effects.acquireTracer();
    const dist = from.distanceTo(to);
    this.enemyTracers.push({ from: from.clone(), to: to.clone(), t: 0, dur: 0.05 + dist / 900, tracer });
  }

  private raycastShot(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): {
    enemy: Enemy | null;
    part: 'head' | 'body';
    point: THREE.Vector3;
    normal: THREE.Vector3;
    mat: Surface;
    dist: number;
  } | null {
    let bestDist = maxDist;
    let enemyHit: { enemy: Enemy; part: 'head' | 'body' } | null = null;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const h = e.rayHit(origin, dir, bestDist);
      if (h && h.t < bestDist - 0.05) {
        bestDist = h.t;
        enemyHit = { enemy: e, part: h.part };
      }
    }
    const wh = this.raycastWorld(origin, dir, bestDist);
    if (enemyHit) {
      const point = origin.clone().addScaledVector(dir, bestDist);
      return { enemy: enemyHit.enemy, part: enemyHit.part, point, normal: dir.clone().negate(), mat: 'sand', dist: bestDist };
    }
    if (wh) return { enemy: null, part: 'body', ...wh };
    return null;
  }

  private raycastWorld(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { point: THREE.Vector3; normal: THREE.Vector3; mat: Surface; dist: number } | null {
    let dist = maxDist;
    let normal: THREE.Vector3 | null = null;
    let mat: Surface = 'sand';
    const ch = this.collision.raycast(origin, dir, maxDist);
    if (ch && ch.dist < dist) {
      dist = ch.dist;
      normal = ch.normal.clone();
      mat = ch.mat;
    }
    const t = this.hf.raycast(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist);
    if (t < dist) {
      dist = t;
      const p = origin.clone().addScaledVector(dir, t);
      const n = this.hf.normal(p.x, p.z);
      normal = new THREE.Vector3(n.x, n.y, n.z);
      mat = 'sand';
    }
    if (!normal) return null;
    return { point: origin.clone().addScaledVector(dir, dist), normal, mat, dist };
  }

  private damageEnemy(enemy: Enemy, dmg: number, head: boolean, point: THREE.Vector3, dir: THREE.Vector3, dist: number, weaponName: string, source: 'player' | 'squad' = 'player') {
    const wasDead = enemy.dead;
    enemy.hit(dmg, head, dir);
    if (!wasDead && enemy.dead) {
      // One owner rule: every hostile death counts once for the run, whoever
      // fired the round, so the kill stat, the Conquest ticket bleed and the
      // all-hostiles-down banner always agree. Only the player's own kills
      // earn score, headshot credit and the personal hitmarker.
      this.capture?.addKill();
      this.stats.kills++;
      if (source === 'player') {
        this.audio.hitmarker(true, head);
        if (head) this.stats.heads++;
        const bonus = head ? 200 : 0;
        const rangeBonus = dist > 300 ? 100 : dist > 150 ? 50 : 0;
        this.score += 100 + bonus + rangeBonus;
        this.hud.hitmarker(true, head);
        this.hud.killfeed('YOU', weaponName, 'INSURGENT', head);
        this.hud.pickup(`+${100 + bonus + rangeBonus}`, head ? 'good' : '');
        if (head) this.hud.toast('HEADSHOT +200', 'good');
        if (rangeBonus && dist > 150) this.hud.toast(`LONG SHOT — ${Math.round(dist)}M`, 'good');
      } else {
        this.hud.killfeed('SQUAD', weaponName, 'INSURGENT', head);
      }
      this.dropLoot(enemy, dist);
      this.alertEnemies(enemy.pos, 55, true);
      this.saveBests(false);
      if (this.conquestActive && !this.captureVictory && this.enemies.every((e) => e.dead)) {
        this.winReason = 'clear';
        this.score += 1000;
        this.completeActivity('conquest');
      }
    } else if (source === 'player') {
      this.audio.hitmarker(false, head);
      this.hud.hitmarker(false, head);
    }
    if (head && source === 'player') this.audio.headshotCrunch();
    if (head && enemy.dead) {
      this.effects.headshot(point, dir);
      this.effects.addDecal(new THREE.Vector3(enemy.pos.x, enemy.pos.y + 0.03, enemy.pos.z), new THREE.Vector3(0, 1, 0), 'blood', 1.25);
    } else {
      this.effects.bloodBurst(point, dir);
    }
    if (source === 'player') this.damageFeedback();
  }

  private damageFeedback() {
    const el = document.getElementById('hitmarker');
    if (el) el.style.opacity = '1';
  }

  private onEnemyShoot(e: Enemy, origin: THREE.Vector3, dir: THREE.Vector3, hit: boolean, dmg: number) {
    const dist = this.player.pos.distanceTo(origin);
    const pan = this.panFor(origin);
    this.effects.muzzleFlashWorld(origin, e.type === 'marksman' ? 0.4 : 0.28, true);
    this.audio.shot(e.type === 'marksman' ? 'enemySniper' : 'enemyRifle', dist, pan);
    const end = hit
      ? this.player.camera.position.clone().add(new THREE.Vector3(rand(-0.2, 0.2), rand(-0.2, 0.2), rand(-0.2, 0.2)))
      : origin.clone().addScaledVector(dir, 240);
    const tracer = this.effects.acquireTracer();
    this.enemyTracers.push({ from: origin.clone(), to: end, t: 0, dur: 0.07 + dist / 1100, tracer });
    if (hit) {
      // Rounds cracking past the head rattle the aim even when they miss.
      this.player.suppress(dist < 30 ? 0.45 : 0.3);
      // The insertion / respawn grace window lets the player clear the drop
      // zone; the shot still lands and alerts, but does no damage.
      if (this.spawnProtectT <= 0) {
        // The campaign is tuned for a lone operator: incoming damage is softened.
        this.player.damage(dmg * 0.85);
        this.hud.damage(this.damageAngle(origin));
        this.audio.hurt();
        if (this.player.dead) return;
      }
    } else if (dist < 30) {
      this.player.suppress(0.25 + 0.35 * (1 - dist / 30));
      this.audio.whiz(this.panFor(origin.clone().addScaledVector(dir, 20)));
    }
    if (e.shots === 1) this.alertEnemies(e.pos, 70, true);
  }

  private panFor(pos: THREE.Vector3) {
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const to = pos.clone().sub(this.camera.position).normalize();
    return clamp(right.dot(to), -1, 1) * 0.9;
  }

  private damageAngle(from: THREE.Vector3) {
    const dir = from.clone().sub(this.player.pos).setY(0).normalize();
    const fwd = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
    const right = new THREE.Vector3(Math.cos(this.player.yaw), 0, -Math.sin(this.player.yaw));
    return Math.atan2(right.dot(dir), fwd.dot(dir)) - Math.PI / 2;
  }

  private updateBullets(dt: number) {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.effects.releaseTracer(b.tracer);
        this.bullets.splice(i, 1);
        continue;
      }
      b.vel.y -= 9.81 * dt;
      b.vel.x += this.wind.x * 1.35 * dt;
      b.vel.z += this.wind.y * 1.35 * dt;
      const step = _step.copy(b.vel).multiplyScalar(dt);
      const len = step.length();
      if (len < 1e-4) continue;
      const dir = _dir.copy(step).normalize();
      let bestDist = len;
      let hitEnemy: Enemy | null = null;
      let part: 'head' | 'body' = 'body';
      for (const e of this.enemies) {
        if (e.dead) continue;
        const h = e.rayHit(b.pos, dir, bestDist);
        if (h && h.t < bestDist) {
          bestDist = h.t;
          hitEnemy = e;
          part = h.part;
        }
      }
      const beast = this.survival.wildlife.rayHit(b.pos, dir, bestDist);
      const world = this.raycastWorld(b.pos, dir, beast ? beast.t : bestDist);
      if (beast && !world) {
        this.survival.wildlife.damage(beast.animal, b.weapon.def.damage, dir, this);
        this.effects.releaseTracer(b.tracer);
        this.bullets.splice(i, 1);
        continue;
      }
      if (hitEnemy) {
        const point = _pt.copy(b.pos).addScaledVector(dir, bestDist);
        const dmg = b.weapon.def.damage * (part === 'head' ? b.weapon.def.headMult : 1);
        this.stats.hits++;
        const totalDist = b.dist + bestDist;
        this.stats.longestShot = Math.max(this.stats.longestShot, totalDist);
        this.effects.bloodBurst(point, dir);
        this.damageEnemy(hitEnemy, dmg, part === 'head', point, dir, totalDist, b.weapon.def.name);
        this.effects.releaseTracer(b.tracer);
        this.bullets.splice(i, 1);
        continue;
      }
      if (world && world.dist < len) {
        this.effects.impact(world.point, world.normal, world.mat);
        this.audio.impact(world.mat, b.dist + world.dist, this.panFor(world.point));
        this.effects.releaseTracer(b.tracer);
        this.bullets.splice(i, 1);
        continue;
      }
      b.pos.add(step);
      b.dist += len;
      this.effects.updateTracer(b.tracer, _pt.copy(b.pos).addScaledVector(dir, -0.6), dir, 7, 0.022);
    }
  }

  private updateEnemyTracers(dt: number) {
    for (let i = this.enemyTracers.length - 1; i >= 0; i--) {
      const tr = this.enemyTracers[i];
      tr.t += dt / tr.dur;
      if (tr.t >= 1) {
        this.effects.releaseTracer(tr.tracer);
        this.enemyTracers.splice(i, 1);
        continue;
      }
      const p = _pt.copy(tr.from).lerp(tr.to, clamp01(tr.t));
      const dir = _dir.copy(tr.to).sub(tr.from).normalize();
      this.effects.updateTracer(tr.tracer, p, dir, 4.5, 0.014);
    }
  }

  private meleeHitTest() {
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const origin = this.camera.position.clone();
    const node = this.resources.pick(origin, dir, 3.0);
    const now = performance.now();
    this.player.shake = Math.max(this.player.shake, 0.06);
    if (node) {
      const before = node.dead;
      const yields = this.resources.harvest(node, this.meleeTool === 'bare' ? 'none' : this.meleeTool, dir);
      const point = new THREE.Vector3(node.x, node.y + 1.1, node.z);
      this.effects.debris(point, dir, 5);
      this.audio.impact(node.type === 'tree' || node.type === 'hemp' || node.type === 'berry' ? 'wood' : 'stone', 1, 0);
      for (const y of yields) {
        const left = this.inventory.add(y.id, y.count);
        if (left < y.count) this.hud.pickup(`+${y.count - left} ${ITEMS[y.id].short.toUpperCase()}`);
        if (left > 0) this.hud.toast('INVENTORY FULL', 'bad');
      }
      if (!before && node.dead) this.hud.pickup(node.type === 'tree' ? 'TREE FELLED' : 'NODE DEPLETED', 'good');
      this.syncHudNow();
      this.checkStage();
      return;
    }
    // Enemies within reach.
    let best: Enemy | null = null;
    let bestDist = 2.7;
    for (const e of this.enemies) {
      if (e.dead) continue;
      const to = e.pos.clone().setY(e.pos.y + 1.1).sub(origin);
      const dist = to.length();
      if (dist > bestDist) continue;
      if (to.normalize().dot(dir) < 0.55) continue;
      best = e;
      bestDist = dist;
    }
    const dmg = this.meleeTool === 'hatchet' ? 58 : this.meleeTool === 'pickaxe' ? 42 : this.meleeTool === 'bare' ? 16 : 30;
    const beast = best ? null : this.survival.wildlife.rayHit(origin, dir, 3.0);
    if (beast) {
      this.survival.wildlife.damage(beast.animal, dmg, dir, this);
      this.audio.impact('wood', 1, 0);
    } else if (best) {
      const point = origin.clone().addScaledVector(dir, 1.7);
      this.effects.bloodBurst(point, dir);
      this.damageEnemy(best, dmg, false, point, dir, bestDist, this.meleeTool.toUpperCase());
      this.audio.impact('wood', 1, 0);
    } else {
      this.audio.uiHover();
    }
  }

  private alertEnemies(pos: THREE.Vector3, radius: number, heard: boolean) {
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.pos.distanceTo(pos) < radius) e.alertTo(this.player.pos.clone(), heard);
    }
  }

  private dropLoot(enemy: Enemy, dist: number) {
    const items: { id: ItemId; count: number }[] = [];
    if (enemy.type === 'marksman') items.push({ id: 'ammo308', count: 4 + Math.floor(Math.random() * 5) });
    else if (Math.random() < 0.22) items.push({ id: 'ammo12g', count: 4 + Math.floor(Math.random() * 4) });
    else if (Math.random() < 0.18) items.push({ id: 'ammo44', count: 3 + Math.floor(Math.random() * 4) });
    else items.push({ id: 'ammo556', count: enemy.type === 'heavy' ? 25 + Math.floor(Math.random() * 12) : 10 + Math.floor(Math.random() * 12) });
    if (Math.random() < 0.35) items.push({ id: 'bandage', count: 1 });
    if (Math.random() < 0.3) items.push({ id: 'scrap', count: 2 + Math.floor(Math.random() * 5) });
    if (Math.random() < 0.22) items.push({ id: 'ration', count: 1 });
    if (Math.random() < 0.3) items.push({ id: 'cloth', count: 3 + Math.floor(Math.random() * 5) });

    // Weapon loot: tougher enemies carry better hardware.
    let weapon: WeaponId | undefined;
    const roll = Math.random();
    if (enemy.type === 'marksman') weapon = roll < 0.35 ? 'sniper' : roll < 0.62 ? 'dmr' : undefined;
    else if (enemy.type === 'heavy') weapon = roll < 0.25 ? 'dmr' : roll < 0.5 ? 'shotgun' : undefined;
    else weapon = roll < 0.1 ? 'rifle' : roll < 0.2 ? 'smg' : roll < 0.28 ? 'shotgun' : undefined;
    if (weapon && this.unlocked.has(weapon)) {
      items.push({ id: AMMO_FOR[weapon], count: 8 + Math.floor(Math.random() * 10) });
      weapon = undefined;
    }

    const group = new THREE.Group();
    const pouch = new THREE.Mesh(
      new THREE.SphereGeometry(0.28, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x6d6247, roughness: 0.9 })
    );
    pouch.scale.set(1, 0.7, 0.8);
    pouch.castShadow = true;
    group.add(pouch);
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 4, 8), new THREE.MeshStandardMaterial({ color: 0x2e2b22, roughness: 1 }));
    strap.rotation.x = Math.PI / 2;
    group.add(strap);
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: spriteTexture('glow'),
        color: 0xd8b36c,
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    glow.scale.setScalar(1.3);
    glow.position.y = 0.2;
    group.add(glow);
    if (weapon) {
      const gun = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.07, 0.11),
        new THREE.MeshStandardMaterial({ color: 0x282b2b, roughness: 0.42, metalness: 0.8 })
      );
      gun.name = 'bag-weapon';
      gun.position.set(0, 0.26, 0);
      gun.rotation.z = 0.28;
      gun.castShadow = true;
      group.add(gun);
    }
    group.position.set(enemy.pos.x, enemy.pos.y + 0.15, enemy.pos.z);
    this.scene.add(group);
    this.sky?.markShadowDirty();
    this.lootBags.push({ mesh: group, x: enemy.pos.x, z: enemy.pos.z, items, weapon });
    if (this.lootBags.length > 24) {
      const old = this.lootBags.shift();
      if (old) {
        this.scene.remove(old.mesh);
        disposeObject(old.mesh);
        this.sky?.markShadowDirty();
      }
    }
  }

  private removeLootBag(bag: LootBag) {
    this.scene.remove(bag.mesh);
    disposeObject(bag.mesh);
    this.lootBags = this.lootBags.filter((b) => b !== bag);
    this.sky?.markShadowDirty();
  }

  private collectBag(bag: LootBag) {
    if (bag.weapon) {
      this.acquireWeapon(bag.weapon);
      bag.weapon = undefined;
      const gun = bag.mesh.getObjectByName('bag-weapon');
      if (gun) {
        gun.removeFromParent();
        disposeObject(gun);
      }
    }
    const leftovers: { id: ItemId; count: number }[] = [];
    for (const it of bag.items) {
      const left = this.inventory.add(it.id, it.count);
      if (left < it.count) this.hud.pickup(`+${it.count - left} ${ITEMS[it.id].short.toUpperCase()}`, 'good');
      if (left > 0) leftovers.push({ id: it.id, count: left });
    }
    this.audio.uiClick();
    this.syncHudNow();
    if (leftovers.length === 0) {
      this.removeLootBag(bag);
    } else {
      bag.items = leftovers;
      this.hud.toast('INVENTORY FULL — SOME ITEMS LEFT', 'bad');
    }
  }

  /* ================================================================== */
  /* Crates / world objects                                              */
  /* ================================================================== */

  private createLootCrates() {
    const defs: {
      id: string; x: number; z: number; label: string; items: { id: ItemId; count: number }[]; weapon?: WeaponId;
    }[] = [
      { id: 'fob', x: LOCATIONS.spawn.x + 10, z: LOCATIONS.spawn.z - 10, label: 'RESUPPLY CRATE', items: [{ id: 'ammo9', count: 36 }, { id: 'bandage', count: 2 }, { id: 'ration', count: 1 }] },
      { id: 'cp', x: LOCATIONS.checkpoint.x + 14, z: LOCATIONS.checkpoint.z + 8, label: 'CHECKPOINT CACHE', items: [{ id: 'ammo12g', count: 16 }, { id: 'ammo9', count: 24 }, { id: 'medkit', count: 1 }, { id: 'scrap', count: 6 }], weapon: 'shotgun' },
      { id: 'outA', x: LOCATIONS.compound.x + 12, z: LOCATIONS.compound.z + 16, label: 'SUPPLY CRATE', items: [{ id: 'ammo556', count: 45 }, { id: 'ration', count: 2 }, { id: 'cloth', count: 12 }], weapon: 'rifle' },
      { id: 'outB', x: LOCATIONS.compound.x + 19, z: LOCATIONS.compound.z - 14, label: 'WEAPONS LOCKER', items: [{ id: 'ammo9', count: 60 }, { id: 'ammo12g', count: 24 }, { id: 'scrap', count: 15 }], weapon: 'smg' },
      { id: 'outC', x: LOCATIONS.compound.x - 21, z: LOCATIONS.compound.z - 14, label: 'MEDICAL CACHE', items: [{ id: 'medkit', count: 2 }, { id: 'bandage', count: 2 }, { id: 'cloth', count: 10 }], weapon: 'dmr' },
      { id: 'outD', x: LOCATIONS.compound.x - 16, z: LOCATIONS.compound.z - 12, label: 'COMMAND CRATE', items: [{ id: 'ammo308', count: 10 }, { id: 'medkit', count: 1 }], weapon: 'sniper' },
      { id: 'ridge', x: LOCATIONS.ridge.x - 4, z: LOCATIONS.ridge.z + 2, label: 'RELAY CACHE', items: [{ id: 'ammo308', count: 10 }, { id: 'ammo556', count: 45 }, { id: 'medkit', count: 1 }, { id: 'bandage', count: 2 }] },
      { id: 'village', x: LOCATIONS.village.x + 10, z: LOCATIONS.village.z - 8, label: 'VILLAGE STASH', items: [{ id: 'ration', count: 2 }, { id: 'cloth', count: 10 }, { id: 'scrap', count: 5 }], weapon: 'revolver' },
    ];
    for (const d of defs) {
      const y = this.hf.height(d.x, d.z);
      const group = new THREE.Group();
      group.position.set(d.x, y, d.z);
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(1.15, 0.66, 0.82),
        new THREE.MeshStandardMaterial({ color: 0x4d5a43, roughness: 0.62, metalness: 0.3 })
      );
      body.position.y = 0.36;
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);
      const lidPivot = new THREE.Group();
      lidPivot.position.set(0, 0.7, -0.4);
      group.add(lidPivot);
      const lid = new THREE.Mesh(
        new THREE.BoxGeometry(1.17, 0.1, 0.84),
        new THREE.MeshStandardMaterial({ color: 0x3e4a37, roughness: 0.6, metalness: 0.35 })
      );
      lid.position.set(0, 0.02, 0.4);
      lid.castShadow = true;
      lidPivot.add(lid);
      const stripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 0.07, 0.02),
        new THREE.MeshStandardMaterial({ color: 0xd7b269, roughness: 0.5, metalness: 0.4 })
      );
      stripe.position.set(0, 0.38, 0.42);
      group.add(stripe);
      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.06, 0.04),
        new THREE.MeshBasicMaterial({ color: 0xffc063, toneMapped: false })
      );
      glow.position.set(0.48, 0.38, 0.42);
      group.add(glow);
      group.rotation.y = Math.random() * 0.4 - 0.2;
      this.scene.add(group);
      this.crates.push({ ...d, y, opened: false, group, lid: lidPivot, glow });
    }
  }

  private lootCrate(c: LootCrate, silent = false) {
    if (c.opened) return;
    c.opened = true;
    c.lid.rotation.x = -1.2;
    c.glow.visible = false;
    this.sky?.markShadowDirty();
    this.effects.smoke(new THREE.Vector3(c.x, c.y + 0.6, c.z), 0.5);
    this.audio.reloadStep(1);
    if (!silent) {
      for (const it of c.items) {
        const left = this.inventory.add(it.id, it.count);
        if (left < it.count) this.hud.pickup(`+${it.count - left} ${ITEMS[it.id].short.toUpperCase()}`, 'good');
        if (left > 0) this.hud.toast('INVENTORY FULL — ITEMS LEFT IN CRATE', 'bad');
      }
      if (c.weapon) this.acquireWeapon(c.weapon);
      this.hud.toast(`${c.label} OPENED`, 'good');
    }
    this.syncHudNow();
    this.save();
  }

  private acquireWeapon(id: WeaponId) {
    const w = this.arsenal.weapons[id];
    w.mag = Math.max(w.mag, w.def.magSize);
    this.inventory.add(AMMO_FOR[id], w.def.magSize * 2);
    this.grantWeapon(id, false);
    this.audio.uiClick();
  }

  /**
   * Collapse the static world's leftover micro-meshes (fences, antenna braces,
   * shadow decals, wires) into one mesh per material. This is the single
   * biggest draw-call win: ~350 calls become a dozen.
   */
  private mergeStaticScene() {
    const keep = new Set(['sky', 'terrain', 'far-mountains', 'fuelcell', 'fuelcellGlow']);
    const buckets = new Map<string, { mat: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
    for (const child of [...this.scene.children]) {
      if (!(child as THREE.Mesh).isMesh) continue;
      const mesh = child as THREE.Mesh;
      if ((mesh as any).isInstancedMesh || (mesh as any).isSkinnedMesh) continue;
      if (keep.has(mesh.name) || mesh.userData.noMerge) continue;
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      if (!mat || !mesh.geometry?.attributes?.position) continue;
      if ((mesh as any).isSprite || (mat as any).isShaderMaterial) continue;
      mesh.updateWorldMatrix(true, false);
      const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      // Keep attribute sets merge-compatible.
      for (const name of Object.keys(geo.attributes)) {
        if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
      }
      if (!geo.attributes.uv) {
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
      }
      const key = `${mat.uuid}|${mesh.castShadow}|${mesh.receiveShadow}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = { mat, cast: mesh.castShadow, receive: mesh.receiveShadow, geos: [], meshes: [] }));
      b.geos.push(geo);
      b.meshes.push(mesh);
    }
    for (const b of buckets.values()) {
      if (b.meshes.length < 2) continue;
      const merged = mergeGeometries(b.geos, false);
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.mat);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = b.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.name = 'static-merged';
      this.scene.add(mesh);
      for (const old of b.meshes) old.removeFromParent();
      for (const g of b.geos) g.dispose();
    }
  }

  private createRelay() {
    const relay = new THREE.Group();
    const r = LOCATIONS.relay;
    const y = this.hf.height(r.x, r.z);
    const pedestal = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.7), new THREE.MeshStandardMaterial({ color: 0x4b4d43, roughness: 0.7, metalness: 0.3 }));
    pedestal.position.set(0, 0.5, 0);
    pedestal.castShadow = true;
    relay.add(pedestal);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.05), new THREE.MeshBasicMaterial({ color: 0x74c9a0, toneMapped: false }));
    screen.position.set(0, 1.15, -0.36);
    screen.rotation.x = -0.3;
    relay.add(screen);
    this.relayBeacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.16, 6, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x8fe0b0, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    this.relayBeacon.position.set(0, 3.2, 0);
    relay.add(this.relayBeacon);
    relay.position.set(r.x, y, r.z);
    this.scene.add(relay);
    this.relayMesh = relay;
  }

  private createWaterMarks() {
    const mat = new THREE.MeshBasicMaterial({ color: 0x6fa6b4, transparent: true, opacity: 0.5, toneMapped: false });
    for (const [x, z] of [[LOCATIONS.water.x, LOCATIONS.water.z], [LOCATIONS.well.x, LOCATIONS.well.z]]) {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.6, 16), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, this.hf.height(x, z) + 0.06, z);
      this.scene.add(m);
      this.waterMarks.push(m);
    }
  }

  /* ================================================================== */
  /* Enemies                                                             */
  /* ================================================================== */

  private spawnEnemyAt(x: number, z: number, type: EnemyType = 'grunt', y?: number, patrol = true, yaw = 0) {
    const e = new Enemy(
      { x, z, type, y, patrol, yaw },
      this.hf,
      this.collision,
      this.player,
      this.scene,
      (en, origin, dir, hit, dmg) => this.onEnemyShoot(en, origin, dir, hit, dmg),
      () => { /* rewards handled by the shot that killed it */ },
      (pos) => this.panFor(pos)
    );
    e.setThreat(this.threat);
    this.enemies.push(e);
    return e;
  }

  /** Difficulty rises as the valley reacts: more activities, more heat. */
  private computeThreat() {
    const done = Object.values(this.activities).filter((s) => s === 'complete').length;
    const active = Object.values(this.activities).filter((s) => s === 'active').length;
    return 1 + done * 0.22 + active * 0.1 +
      (this.siegeStarted && !this.siegeCleared ? 0.15 : 0) +
      (this.activities.defense === 'active' ? this.defenseWave * 0.08 : 0);
  }

  private applyThreat(t = this.computeThreat()) {
    this.threat = t;
    for (const e of this.enemies) if (!e.dead) e.setThreat(t);
  }

  /** Mission anchors follow the monuments; LOCATIONS is only the fallback. */
  private monumentAnchor(kind: string, fallback: { x: number; z: number }) {
    const a = this.monuments?.anchor(kind);
    return a ? { x: a.x, z: a.z } : fallback;
  }

  private relayPos() {
    return this.monumentAnchor('ridge-relay', LOCATIONS.relay);
  }

  private consolePos() {
    return this.monumentAnchor('outpost-kilo', LOCATIONS.console);
  }

  /** Re-home the relay mast and the fuel cell onto their monuments. */
  private refreshMissionMeshes() {
    this.fuelCellMeshes = [
      this.scene.getObjectByName('fuelcell'),
      this.scene.getObjectByName('fuelcellGlow'),
    ].filter(Boolean) as THREE.Object3D[];
    const relay = this.relayPos();
    this.relayMesh?.position.set(relay.x, this.hf.height(relay.x, relay.z), relay.z);
  }

  /**
   * Build the monument layer for this run: sites claimed from the world,
   * low-poly footprints, distance-streamed garrisons. The mission board keeps
   * only the monuments that host an activity; the rest are discovered by
   * walking the world.
   */
  private setupMonuments() {
    this.monuments?.dispose();
    this.monuments = new MonumentManager<Enemy>(this.world, this.scene, this.collision, {
      spawnEnemy: (x, z, type) => this.spawnEnemyAt(x, z, type, undefined, true),
      despawnEnemy: (e) => {
        if (!e.removed) e.dispose(this.scene);
        // Compact in place: the frame loop keeps a reference to this array.
        const at = this.enemies.indexOf(e);
        if (at >= 0) this.enemies.splice(at, 1);
      },
      isEnemyDead: (e) => e.dead,
      shouldHold: (m) =>
        (!!m.def.activity && this.activities[m.def.activity] === 'active') ||
        (m.flags.length > 0 && this.conquestActive),
      onEvent: (ev) => this.onMonumentEvent(ev),
      onLoot: (m, loot) => this.onMonumentLoot(m, loot),
      ground: this.hf,
      spawn: this.world.spawn(),
      save: this.monumentSave,
    });
    const all = this.monuments.layout();
    setWorldMonuments(all);
    // The mission board keeps exactly the five legacy places; the rest of the
    // world's monuments are discovered on foot and listed in WORLD_MONUMENTS.
    setMonumentLayout(all.filter((m) => (MISSION_MONUMENTS as string[]).includes(m.kind)));
    this.refreshMissionMeshes();
    this.monumentSave = null;
  }

  private onMonumentEvent(ev: MonumentEvent) {
    if (ev.type === 'cleared') {
      this.score += 120;
      this.hud.toast(`${ev.monument.def.name} CLEARED +120`, 'good');
    } else if (ev.type === 'enter' && !ev.monument.def.activity && !ev.monument.cleared) {
      this.hud.toast(ev.monument.def.name, '');
    }
  }

  private onMonumentLoot(m: MonumentInstance, loot: MonumentLoot) {
    const grants: Record<string, { id: ItemId; count: number }[]> = {
      crate: [{ id: 'ammo9', count: 24 }, { id: 'bandage', count: 1 }, { id: 'scrap', count: 4 }],
      toolbox: [{ id: 'scrap', count: 8 }, { id: 'wood', count: 20 }, { id: 'ammo9', count: 12 }],
      military: [{ id: 'ammo556', count: 30 }, { id: 'medkit', count: 1 }, { id: 'scrap', count: 10 }],
      medical: [{ id: 'bandage', count: 2 }, { id: 'medkit', count: 1 }, { id: 'cloth', count: 6 }],
      food: [{ id: 'ration', count: 1 }, { id: 'berry', count: 2 }],
      fuel: [{ id: 'scrap', count: 6 }, { id: 'cloth', count: 4 }],
    };
    for (const g of grants[loot.kind] ?? grants.crate) {
      const left = this.inventory.add(g.id, g.count);
      if (left === 0) this.hud.pickup(`+${g.count} ${ITEMS[g.id].short.toUpperCase()}`, 'good');
    }
    this.hud.toast(`${loot.label} OPENED`, 'good');
    this.audio.uiClick();
    this.syncHudNow();
    this.save();
  }

  private spawnGarrison(loaded = false) {
    // Monument garrisons are the monuments manager's job now: they stream in
    // by distance instead of existing all at once. Only roaming patrols are
    // spawned here, and they keep the valley from feeling empty on the road.
    const fob = LOCATIONS.spawn;
    this.spawnEnemyAt(fob.x + 24, fob.z - 18, 'grunt');
    this.spawnEnemyAt(fob.x + 28, fob.z - 25, 'grunt');
    this.spawnEnemyAt(fob.x + 32, fob.z - 38, 'grunt');
    this.spawnEnemyAt(LOCATIONS.compound.x - 14, LOCATIONS.compound.z - 12, 'grunt');
    this.spawnEnemyAt(LOCATIONS.compound.x - 19, LOCATIONS.compound.z - 7, 'grunt');
    this.spawnEnemyAt(LOCATIONS.compound.x - 30, LOCATIONS.compound.z - 20, 'grunt');
    this.spawnEnemyAt(LOCATIONS.village.x + 10, LOCATIONS.village.z + 6, 'grunt');
    this.spawnEnemyAt(LOCATIONS.ridge.x - 8, LOCATIONS.ridge.z - 10, 'grunt', undefined, false);
    // Every Conquest flag keeps a garrison so no point falls unopposed. A
    // flag that already has two hostiles in its ring is left as it is.
    for (const def of conquestFlags()) {
      const inside = this.enemies.filter((e) => Math.hypot(e.pos.x - def.x, e.pos.z - def.z) <= def.radius).length;
      for (let i = inside; i < 2; i++) {
        const a = (i / 2) * Math.PI * 2 + 0.7;
        this.spawnEnemyAt(def.x + Math.cos(a) * def.radius * 0.45, def.z + Math.sin(a) * def.radius * 0.45, 'grunt');
      }
    }
    for (const e of this.enemies) e.dormant = true;
    if (loaded && this.cellInstalled) {
      // Outpost already raided: the monument manager restores it as cleared.
      const cx = LOCATIONS.compound.x, cz = LOCATIONS.compound.z;
      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (Math.hypot(e.pos.x - cx, e.pos.z - cz) >= 45) continue;
        e.dispose(this.scene);
        this.enemies.splice(i, 1);
      }
    }
  }

  private startDefense(fresh: boolean, total = this.defenseTotal) {
    this.activities.defense = 'active';
    this.defenseTotal = total;
    this.hasFuelCell = false;
    if (fresh) {
      this.defenseT = total;
      this.defenseWave = 0;
      this.audio.victory();
      this.hud.banner('ACTIVITY // HOLD THE RELAY', 'DEFEND THE UPLINK', `HOSTILES INBOUND — ${Math.round(total)} SECONDS`, 4);
      this.saveBests(false);
    } else {
      this.hud.banner('DEFENSE RESUMED', 'HOLD THE RELAY', `${Math.ceil(this.defenseT)} SECONDS REMAINING`, 3);
    }
    this.relayBeacon.material = new THREE.MeshBasicMaterial({ color: 0x8fe0b0, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false });
    this.spawnDefenseWave();
    this.save();
  }

  private spawnDefenseWave() {
    const r = this.relayPos();
    const wave = this.defenseWave;
    const count = 5;
    for (let i = 0; i < count; i++) {
      const a = wave * 1.7 + (i / count) * TAU + Math.random() * 0.4;
      const dist = 62 + Math.random() * 26;
      let x = r.x + Math.cos(a) * dist;
      let z = r.z + Math.sin(a) * dist;
      // Keep spawns inside the playable valley.
      const len = Math.hypot(x, z);
      if (len > PLAY_RADIUS - 40) {
        x *= (PLAY_RADIUS - 40) / len;
        z *= (PLAY_RADIUS - 40) / len;
      }
      const type: EnemyType = wave >= 3 && i === 1 ? 'heavy' : i === 0 && wave > 0 ? 'marksman' : 'grunt';
      const e = this.spawnEnemyAt(x, z, type, undefined, true, 0);
      e.alertTo(this.player.pos.clone(), true);
      e.state = 'combat';
      e.reaction = 0.4;
    }
    this.defenseWave++;
    this.applyThreat();
    this.audio.shot('enemySniper', 260, 0);
    this.hud.toast(`HOSTILE WAVE ${this.defenseWave} INBOUND`, 'bad');
  }

  private updateDefense(dt: number) {
    this.defenseT -= dt;
    const total = this.defenseTotal;
    const elapsed = total - this.defenseT;
    // Five escalating waves instead of three.
    for (let wave = 1; wave <= 4; wave++) {
      if (this.defenseWave === wave && elapsed > total * (wave * 0.2)) this.spawnDefenseWave();
    }
    if (this.defenseT <= 0) {
      this.defenseT = 0;
      this.completeActivity('defense');
    }
  }

  /* ================================================================== */
  /* Survival campaign                                                   */
  /* ================================================================== */

  private startSiege() {
    if (this.siegeStarted) return;
    this.siegeStarted = true;
    this.siegeCleared = false;
    this.siegeGroup = [];
    const base = this.player.pos;
    const n = 4;
    const hasPrimary = [...this.unlocked].some((id) => WEAPONS[id].slot === 'primary');
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + Math.random() * 0.6;
      const r = 30 + Math.random() * 12;
      const x = clamp(base.x + Math.cos(a) * r, -PLAY_RADIUS + 40, PLAY_RADIUS - 40);
      const z = clamp(base.z + Math.sin(a) * r, -PLAY_RADIUS + 40, PLAY_RADIUS - 40);
      // The armoured heavy only joins once the player has a real primary.
      const type: EnemyType = i === 0 ? 'marksman' : i === 1 && hasPrimary ? 'heavy' : 'grunt';
      const e = this.spawnEnemyAt(x, z, type);
      e.dormant = false;
      e.alertTo(this.player.pos.clone(), true);
      e.state = 'combat';
      e.reaction = 0.55;
      this.siegeGroup.push(e);
    }
    this.applyThreat();
    this.hud.banner('SIEGE', 'DEFEND YOUR CAMP', 'HOSTILES ARE HITTING THE FOOTHOLD', 4);
    this.hud.toast('SIEGE — HOLD THE CAMP', 'bad');
    this.audio.shot('enemySniper', 220, 0);
    this.save();
  }

  private spawnCounterattack() {
    const c = this.consolePos();
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU;
      const e = this.spawnEnemyAt(
        c.x + Math.cos(a) * 26,
        c.z + Math.sin(a) * 26,
        i === 0 ? 'heavy' : i < 3 ? 'marksman' : 'grunt'
      );
      e.dormant = false;
      e.alertTo(this.player.pos.clone(), true);
      e.state = 'combat';
      e.reaction = 0.45;
    }
    this.applyThreat();
    this.hud.banner('COUNTERATTACK', 'THE GARRISON IS HUNTING YOU', 'FIGHT YOUR WAY OUT WITH THE FUEL CELL', 4);
    this.audio.shot('enemySniper', 200, 0);
  }

  private spawnHunters() {
    const dx = this.relayPos().x - this.player.pos.x;
    const dz = this.relayPos().z - this.player.pos.z;
    const baseAng = Math.atan2(dx, dz);
    for (let i = 0; i < 3; i++) {
      const a = baseAng + (i - 1) * 0.5 + (Math.random() - 0.5) * 0.3;
      const d = 42 + Math.random() * 16;
      const e = this.spawnEnemyAt(
        this.player.pos.x + Math.sin(a) * d,
        this.player.pos.z + Math.cos(a) * d,
        i === 0 ? 'marksman' : 'grunt'
      );
      e.dormant = false;
      e.alertTo(this.player.pos.clone(), true);
      e.state = 'combat';
      e.reaction = 0.6;
    }
    this.applyThreat();
    this.hud.banner('HUNTERS', 'CONTACTS ON YOUR TRAIL', 'GET THE CELL TO THE RELAY', 3.4);
    this.hud.toast('HUNTER KILL TEAM INBOUND', 'bad');
  }

  /* ================================================================== */
  /* Activities                                                          */
  /* ================================================================== */

  /** Begin a monument activity. Each one is optional and runs on its own. */
  startActivity(id: ActivityId) {
    if (this.activities[id] !== 'idle') return;
    this.activities[id] = 'active';
    switch (id) {
      case 'foothold':
        this.footholdStage = 0;
        break;
      case 'conquest':
        this.conquestActive = true;
        this.captureVictory = false;
        this.winReason = 'clear';
        this.capture?.setVisible(true);
        if (this.capture) this.capture.tickets = Math.max(CAPTURE_TICKETS, this.capture.tickets);
        this.wakeNear(this.monumentAnchor('checkpoint', LOCATIONS.checkpoint).x, this.monumentAnchor('checkpoint', LOCATIONS.checkpoint).z, 190);
        break;
      case 'raid':
        this.raidActive = true;
        this.raidCounter = false;
        this.wakeNear(this.consolePos().x, this.consolePos().z, 70);
        break;
      case 'defense':
        this.startDefense(true, this.defenseTotal);
        break;
    }
    const def = activityById(id);
    if (id !== 'defense') this.hud.banner(`ACTIVITY // ${def.name}`, 'THE VALLEY IS OPEN', def.brief, 3.6);
    this.audio.uiClick();
    this.applyThreat();
    this.syncHudNow();
    this.save();
  }

  private wakeNear(x: number, z: number, r: number) {
    for (const e of this.enemies) if (!e.dead && Math.hypot(e.pos.x - x, e.pos.z - z) < r) e.dormant = false;
  }

  completeActivity(id: ActivityId) {
    if (this.activities[id] === 'complete') return;
    this.activities[id] = 'complete';
    this.score += 500;
    const def = activityById(id);
    this.hud.banner(`ACTIVITY COMPLETE // ${def.name}`, 'THE VALLEY REMEMBERS', 'PRESS [M] FOR THE MAP.', 3.4);
    this.hud.toast(`${def.name} COMPLETE +500`, 'good');
    this.audio.victory();
    this.save();
    this.syncHudNow();
    if (activitiesComplete(this.activities)) this.scheduleVictory(3200);
  }

  /** Per-frame activity logic: foothold siege, fuel-cell hunters, Conquest. */
  private updateActivities(dt: number) {
    this.applyThreat();
    if (this.activities.foothold === 'active') {
      if (this.footholdStage === 0) {
        if (this.inventory.count('wood') >= 30 && this.inventory.count('stone') >= 20) {
          this.footholdStage = 1;
          this.hud.banner('FOOTHOLD // SHELTER', 'BUILD YOUR CAMP', 'PLACE A SLEEPING BAG AND CAMPFIRE — [B]', 3.6);
          this.save();
        }
      } else if (this.bagPlaced && this.campfirePlaced) {
        if (!this.siegeStarted) this.startSiege();
        else if (this.siegeGroup.length > 0 && this.siegeGroup.every((e) => e.dead)) {
          this.siegeCleared = true;
          this.siegeGroup = [];
          this.completeActivity('foothold');
        }
      }
    }
    if (this.raidActive && this.hasFuelCell) {
      this.huntT += dt;
      if (this.huntGroups === 0 || (this.huntGroups < 2 && this.huntT > 45)) {
        this.huntT = 0;
        this.huntGroups++;
        this.spawnHunters();
      }
    }
    if (this.conquestActive) this.updateCapture(dt);
  }

  /* ================================================================== */
  /* Mission                                                             */
  /* ================================================================== */

  /** The three Conquest flags live at the checkpoint, the outpost and the village. */
  private setupCapture(saved?: CaptureSave) {
    this.capture = new CaptureNetwork(this.scene, this.hf, conquestFlags());
    this.capture.restore(saved);
    this.capture.setVisible(this.conquestActive);
    if (this.conquestActive) this.assignCaptureObjectives();
    this.hud.setCapture(this.conquestActive ? this.capture.snapshot() : null, this.capture.tickets);
  }

  /**
   * Point every hostile at a flag: defend its own, or retake a lost one when
   * it is within reach. Otherwise the other points keep their garrison.
   */
  private assignCaptureObjectives() {
    const net = this.capture;
    if (!net) return;
    const pts = net.points;
    for (const e of this.enemies) {
      if (e.dead) continue;
      let home = pts[0];
      let homeDist = Infinity;
      for (const p of pts) {
        const d = Math.hypot(e.pos.x - p.def.x, e.pos.z - p.def.z);
        if (d < homeDist) {
          homeDist = d;
          home = p;
        }
      }
      let target = home;
      let urgent = home.owner === 'player';
      if (!urgent) {
        let best = 60;
        for (const p of pts) {
          if (p.owner !== 'player') continue;
          const d = Math.hypot(e.pos.x - p.def.x, e.pos.z - p.def.z);
          if (d < best) {
            best = d;
            target = p;
            urgent = true;
          }
        }
      }
      // A column sent to retake a lost flag cannot be asleep on the job.
      if (urgent) e.dormant = false;
      e.setObjective(target.def.x, target.def.z, target.def.radius, urgent);
    }
  }

  private updateCapture(dt: number) {
    if (!this.capture || !this.conquestActive) return;
    const tick = this.capture.update(
      dt,
      { x: this.player.pos.x, z: this.player.pos.z, dead: this.player.dead || this.downed },
      this.enemies
    );
    this.assignCaptureObjectives();
    this.hud.setCapture(this.capture.snapshot(), this.capture.tickets);
    if (tick.captured) {
      this.score += 150;
      this.hud.toast(`${tick.captured.def.label} SECURED`, 'good');
    }
    if (tick.lost) this.hud.toast(`${tick.lost.def.label} LOST`, 'bad');
    if (tick.victory && this.state === 'playing' && !this.captureVictory) {
      this.captureVictory = true;
      this.winReason = 'tickets';
      this.score += 1000;
      this.completeActivity('conquest');
    }
  }

  /** The foothold's gather phase advances the moment 30 wood and 20 stone are in the bag. */
  private checkStage(silent = false) {
    if (this.activities.foothold !== 'active' || this.footholdStage !== 0) return;
    if (this.inventory.count('wood') >= 30 && this.inventory.count('stone') >= 20) {
      this.footholdStage = 1;
      if (!silent) this.hud.banner('FOOTHOLD // SHELTER', 'BUILD YOUR CAMP', 'PLACE A SLEEPING BAG AND CAMPFIRE — [B]', 3.6);
      this.save();
    }
  }

  private bearingTo(x: number, z: number): number {
    return ((Math.atan2(x - this.player.pos.x, -(z - this.player.pos.z)) * 180) / Math.PI + 360) % 360;
  }

  private missionView() {
    const total = Object.keys(this.activities).length;
    const done = Object.values(this.activities).filter((s) => s === 'complete').length;
    const active = MONUMENTS.find((m) => m.activity && this.activities[m.activity] === 'active') ?? null;
    let sector = `VALLEY / ${done}/${total} COMPLETE`;
    let name = done === 0 ? 'DROP IN AND SCAVENGE' : 'CHOOSE YOUR NEXT MONUMENT';
    let desc = done === 0
      ? 'You have a rock, a six-shot revolver and a handful of rounds. Find a monument and press E.'
      : 'Every activity on the map is yours to start, in any order. Press [M] for the monuments.';
    let tasks: { label: string; done: boolean; progress?: string }[] = [];
    let progress = done / total;
    let target: { x: number; z: number } | null = null;
    if (!active) {
      tasks = MONUMENTS.filter((m) => m.activity).map((m) => ({
        label: activityById(m.activity!).name,
        done: this.activities[m.activity!] === 'complete',
      }));
      let best: MonumentDef | null = null;
      let bd = Infinity;
      for (const m of MONUMENTS) {
        if (!m.activity || this.activities[m.activity] === 'complete') continue;
        const d = Math.hypot(m.x - this.player.pos.x, m.z - this.player.pos.z);
        if (d < bd) { bd = d; best = m; }
      }
      if (best) {
        target = best;
        desc += ` Nearest: ${activityById(best.activity!).name}, ${Math.round(bd)} m.`;
      }
    } else {
      const id = active.activity!;
      sector = `ACTIVITY / ${activityById(id).name}`;
      if (id === 'foothold') {
        if (this.siegeStarted && !this.siegeCleared) {
          const alive = this.siegeGroup.filter((e) => !e.dead).length;
          name = 'DEFEND YOUR CAMP';
          desc = 'Hostile fighters are hitting the foothold. Hold them off.';
          tasks = [
            { label: 'SLEEPING BAG', done: true },
            { label: 'CAMPFIRE', done: true },
            { label: 'SIEGE', done: alive === 0, progress: `${alive} HOSTILES` },
          ];
          progress = alive === 0 ? 1 : 0.5;
          const nearest = this.siegeGroup.find((e) => !e.dead);
          if (nearest) target = { x: nearest.pos.x, z: nearest.pos.z };
        } else if (this.footholdStage === 0) {
          const w = Math.min(30, this.inventory.count('wood'));
          const s = Math.min(20, this.inventory.count('stone'));
          name = 'GATHER MATERIALS';
          desc = 'Break boulders with the rock for stone, cut trees for wood.';
          tasks = [
            { label: 'WOOD', done: w >= 30, progress: `${w}/30` },
            { label: 'STONE', done: s >= 20, progress: `${s}/20` },
          ];
          progress = (w / 30 + s / 20) / 2;
          target = active;
        } else {
          name = 'ESTABLISH A FOOTHOLD';
          desc = 'Craft and place a sleeping bag and a campfire. Build mode: [B].';
          tasks = [
            { label: 'SLEEPING BAG', done: this.bagPlaced },
            { label: 'CAMPFIRE', done: this.campfirePlaced },
          ];
          progress = ((this.bagPlaced ? 1 : 0) + (this.campfirePlaced ? 1 : 0)) / 2;
          target = active;
        }
      } else if (id === 'conquest') {
        const pts = this.capture?.points ?? [];
        const owned = pts.filter((p) => p.owner === 'player').length;
        const held = pts.length > 0 && owned === pts.length;
        name = held ? 'HOLD ALL FLAGS' : 'TAKE THE FLAGS';
        desc = held
          ? 'All three points are ours. Hold them and their reinforcements run dry.'
          : 'Capture and hold A, B and C. Every held point bleeds enemy reinforcements.';
        tasks = pts.map((p) => ({
          label: `${p.def.id} ${p.def.label}`,
          done: p.owner === 'player',
          progress: p.contested ? 'CONTESTED' : p.owner === 'player' ? 'HELD' : `${Math.round((p.value + 1) * 50)}%`,
        }));
        tasks.push({ label: 'REINFORCEMENTS', done: (this.capture?.tickets ?? 0) <= 0, progress: `${Math.ceil(this.capture?.tickets ?? 0)}` });
        progress = pts.length ? owned / pts.length : 0;
        let bd = Infinity;
        for (const p of pts) {
          const d = Math.hypot(p.def.x - this.player.pos.x, p.def.z - this.player.pos.z);
          if (d < bd) { bd = d; target = p.def; }
        }
      } else if (id === 'raid') {
        if (this.hasFuelCell) {
          name = 'CARRY THE CELL';
          desc = 'Get the fuel cell to the ridge relay. Hunters are on your trail.';
          tasks = [
            { label: 'FUEL CELL', done: true },
            { label: 'INSTALL AT RIDGE RELAY', done: false },
            { label: 'HUNTER TEAMS', done: this.huntGroups >= 2, progress: `${this.huntGroups}/2` },
          ];
          progress = 0.6;
          target = this.relayPos();
        } else {
          name = 'RAID OUTPOST KILO';
          desc = 'The fuel cell is in the command post. The garrison will not give it up.';
          tasks = [{ label: 'EXTRACT THE FUEL CELL', done: false }];
          progress = 0.25;
          target = this.consolePos();
        }
      } else {
        const secs = Math.max(0, Math.ceil(this.defenseT));
        name = 'HOLD THE RELAY';
        desc = 'Hostile reinforcements are converging on the ridge. Keep them off the relay.';
        tasks = [
          { label: 'UPLINK', done: secs <= 0, progress: `${secs}s` },
          { label: 'WAVE', done: false, progress: `${this.defenseWave}` },
        ];
        progress = Math.min(1, 1 - this.defenseT / this.defenseTotal);
        target = this.relayPos();
      }
    }
    const distance = target ? Math.hypot(target.x - this.player.pos.x, target.z - this.player.pos.z) : null;
    return {
      view: { sector, name, desc, tasks, progress, distance },
      bearing: target ? this.bearingTo(target.x, target.z) : null,
      label: active ? activityById(active.activity!).name : 'KILO',
    };
  }

  /* ================================================================== */
  /* Player life                                                         */
  /* ================================================================== */

  private onPlayerDeath() {
    if (this.state === 'dead' || this.state === 'victory') return;
    // Already down: a hit shortens the bleed-out instead of ending it.
    if (this.downed) {
      this.downedT = Math.max(0, this.downedT - 5);
      this.player.dead = false;
      this.player.health = 1;
      this.audio.hitmarker(false, false);
      return;
    }
    // First lethal blow with a squad alive: go down instead of dying.
    if (!this.downedUsed && this.squad.length > 0) {
      this.startDowned();
      return;
    }
    this.state = 'dead';
    this.deathT = 0;
    this.respawnIn = 5;
    this.hud.setRespawn(5, this.respawnWhere());
    this.audio.death();
    this.audio.setLowHealth(false);
    this.hud.killfeed('INSURGENT', '7.62', 'YOU', false, true);
    for (const w of Object.values(this.arsenal.weapons)) {
      w.scoped = false;
      w.adsT = 0;
    }
    this.player.scoped = false;
    if (this.driving) this.exitVehicle(false);
    this.exitBuild();
    this.save();
  }

  private respawnPlayer() {
    const base = this.respawnPoint ?? { x: LOCATIONS.spawn.x + 2, z: LOCATIONS.spawn.z + 10 };
    const p = this.pickRespawnPoint(base);
    this.player.spawn(p.x, p.z, this.player.yaw);
    this.player.health = 65;
    this.spawnProtectT = 2;
    this.clearDowned();
    this.player.dead = false;
    this.player.stamina = 100;
    this.hunger = Math.max(35, this.hunger);
    this.thirst = Math.max(35, this.thirst);
    this.armed = 0;
    this.state = 'playing';
    this.hud.setRespawn(null);
    this.hud.banner('FIELD RECOVERY', 'BACK ON YOUR FEET', 'YOUR GEAR IS INTACT', 2.4);
    this.audio.setLowHealth(false);
    this.viewmodel.setVisible(true);
    if (this.mode === 'melee') this.showMeleeRig(true);
    else this.viewmodel.activate(this.arsenal.current.def.id);
    this.player.updateCamera(0.016);
  }

  /**
   * Respawn on the rally point unless a living hostile is right on top of it.
   * Any offset stays inside a 15 m ring, so the death screen's promised
   * location stays true and the player is never dumped across the valley.
   */
  private pickRespawnPoint(base: { x: number; z: number }): { x: number; z: number } {
    const alive = this.enemies.filter((e) => !e.dead && !e.dormant);
    if (!alive.length) return base;
    const nearest = (x: number, z: number) => {
      let d = Infinity;
      for (const e of alive) d = Math.min(d, Math.hypot(e.pos.x - x, e.pos.z - z));
      return d;
    };
    const baseDist = nearest(base.x, base.z);
    if (baseDist >= 18) return base;
    let best = base;
    let bestDist = baseDist;
    for (const r of [5, 9, 13, 15]) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * TAU + r * 0.4;
        const x = base.x + Math.cos(a) * r;
        const z = base.z + Math.sin(a) * r;
        if (Math.hypot(x, z) > PLAY_RADIUS - 10) continue;
        const d = nearest(x, z);
        if (d > bestDist) { best = { x, z }; bestDist = d; }
        if (d >= 24) return { x, z };
      }
    }
    // Nowhere inside the ring is fully clear: take the best spot and rely on
    // the spawn-protection window rather than running 65 m up the hillside.
    return best;
  }

  private armed = 0;

  /* ================================================================== */
  /* Audio / HUD                                                         */
  /* ================================================================== */

  private syncHudNow() {
    if (!this.player) return;
    const w = this.arsenal.current;
    const slots: HotSlot[] = [];
    for (let i = 0; i < Hotbar.SIZE; i++) {
      const entry = this.hotbar.get(i);
      const key = String(i + 1);
      if (!entry) {
        slots.push({ key, kind: 'empty', icon: iconSvg('stone'), name: 'EMPTY', selected: false, empty: true });
      } else if (entry.kind === 'weapon') {
        const wep = this.arsenal.weapons[entry.id];
        slots.push({
          key, kind: 'weapon', icon: WEAPON_ICON[entry.id], name: wep.def.name, count: String(wep.mag),
          selected: this.mode === 'gun' && this.arsenal.current.def.id === entry.id, empty: false,
        });
      } else if (entry.kind === 'melee') {
        slots.push({
          key, kind: 'melee', icon: meleeIcon(entry.id), name: entry.id.toUpperCase(),
          selected: this.mode === 'melee' && this.meleeTool === entry.id, empty: false,
        });
      } else {
        const n = entry.id === 'canteen' ? this.inventory.canteenSips() : this.inventory.count(entry.id);
        slots.push({ key, kind: 'item', icon: iconForItem(entry.id), name: ITEMS[entry.id].short, count: String(n), selected: false, empty: n <= 0 });
      }
    }
    this.hud.setHotbar(slots);
    if (this.mode === 'gun') this.hud.setWeapon(this.arsenal.current, null, this.ammoReserve(this.arsenal.current.def.id));
    else this.hud.setWeapon(null, this.meleeTool.toUpperCase(), 0);
  }

  private updateHud(dt: number) {
    const w = this.mode === 'gun' ? this.arsenal.current : null;
    const heading = ((-this.player.yaw * 180) / Math.PI + 360) % 360;
    const mv = this.missionView();
    this.hud.setOperation('KILO VALLEY');
    this.hud.setCompass(heading, mv.bearing, mv.view.distance, mv.label);
    this.hud.setMission(mv.view);
    this.lastHudVitals += dt;
    if (this.lastHudVitals > 0.08) {
      this.lastHudVitals = 0;
      this.hud.setVitals(this.player.health, this.player.stamina, this.hunger, this.thirst, this.player.dead);
      this.hud.setScore(this.score, this.stats.kills);
      const stance = this.player.sliding ? 'SLIDING' : this.player.crouching ? 'CROUCHED' : this.player.sprinting ? 'SPRINTING' : 'STANDING';
      const breath = this.player.holdingBreath ? 'HOLDING BREATH' : this.player.stamina < 20 ? 'EXHAUSTED' : 'BREATH OK';
      this.hud.setStance(stance, breath, this.player.stamina < 20);
      this.syncHudNow();
      this.hud.setContacts(this.contactViews(), CONTACT_RANGE);
    }
    // Hotbar selected states are cheap to refresh when mode changes; syncHudNow handles content.
    const spread = w ? w.spread : 0.02;
    const pixels = Math.tan(spread) * (window.innerHeight / 2) / Math.tan((this.camera.fov * DEG) / 2);
    const adsHide = this.mode === 'gun' && (w!.adsT > 0.28 || w!.scoped);
    this.hud.setCrosshair(2 + Math.min(58, pixels), !this.buildMode && !adsHide && !this.player.dead && !this.driving);
    const scopeAlpha = w && w.scoped ? 1 : 0;
    this.scopedAlpha = damp(this.scopedAlpha, scopeAlpha, 18, dt);
    const windDir = this.camera.getWorldDirection(new THREE.Vector3()).dot(new THREE.Vector3(this.wind.x, 0, this.wind.y));
    this.hud.setScope(
      this.scopedAlpha,
      w,
      this.windStrength,
      windDir >= 0 ? 1 : -1,
      this.player.stamina / 100,
      this.rangeT > 0 ? this.rangeReading : null
    );
    // Reflex and prism optics get their own Warzone-style overlay. The sniper
    // keeps the full scope above.
    let opticKind: 'none' | 'reddot' | 'acog' = 'none';
    let opticAlpha = 0;
    if (w && !w.scoped) {
      if (w.def.sight === 'reddot' || w.def.sight === 'acog') {
        opticKind = w.def.sight;
        opticAlpha = smoothstep(0.45, 0.85, w.adsT);
      }
    }
    this.optic.set(opticKind, opticAlpha, {
      zoom: opticKind === 'acog' ? 4 : 1,
      zero: w?.zero,
      range: this.rangeT > 0 ? this.rangeReading : null,
    });
    this.optic.update(dt);
    // Interaction hints should disappear while aiming down sights.
    if (this.driving) {
      // The driving readout owns the interaction line.
    } else if (this.mode === 'gun' && w && w.adsT > 0.5) {
      this.hud.setInteraction(null);
      this.interactionCache = '';
    } else this.findInteraction();
    this.audio.setLowHealth(this.player.health < 30 && !this.player.dead);
    this.hud.update(dt);
  }

  /**
   * Hostiles inside radar range as bearings relative to the view. Dormant
   * garrisons are not contacts: a monument's group only shows once it wakes.
   * Positive `rel` means the hostile is to the player's left.
   */
  private contactViews(): ContactView[] {
    const out: ContactView[] = [];
    for (const e of this.enemies) {
      // A garrison is only invisible to the threat picture while it is still
      // asleep: once it is alerted into combat it shows even if the dormant
      // flag has not been cleared yet.
      if (e.dead || (e.dormant && e.state === 'patrol')) continue;
      const dx = e.pos.x - this.player.pos.x;
      const dz = e.pos.z - this.player.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > CONTACT_RANGE) continue;
      // atan2(-dx, -dz) is the yaw that faces the hostile; wrap the delta.
      const rel = ((Math.atan2(-dx, -dz) - this.player.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      out.push({ rel, dist, elite: e.type !== 'grunt' });
    }
    return out;
  }

  /**
   * Incoming-fire panic only exists in live, on-foot play. It fades while the
   * operator is actually fighting and is cleared on pause, death, in the
   * menu/end screen, in a vehicle and on every new run, so the vignette and
   * the aim sway can never leak onto a card or into the next operation. Runs
   * once per frame for every state.
   */
  private updateSuppression(dt: number) {
    const inPlay = this.state === 'playing' && !this.player.dead;
    const live = inPlay && !this.paused && !this.driving;
    if (live) this.player.suppression = Math.max(0, this.player.suppression - dt * 0.55);
    else if (this.driving || !inPlay) this.player.suppression = 0;
    this.hud.setSuppression(live ? this.player.suppression : 0);
  }

  /* ================================================================== */
  /* Main loop                                                           */
  /* ================================================================== */

  private loop = () => {
    this.frameId = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dtRaw = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    const dt = Math.min(0.1, Math.max(0.0001, dtRaw));
    this.realDt = Math.min(0.5, Math.max(0.0001, dtRaw));
    this.time += dt;
    this.frame(dt);
  };

  private frame(dt: number) {
    this.updateSuppression(dt);
    if (this.state === 'menu' || this.state === 'loading') {
      this.menuTime += dt;
      this.updateMenuCamera(dt);
      if (this.player) {
        this.terrain?.update(this.player.pos);
        this.world.update?.(this.player.pos.x, this.player.pos.z);
      }
      this.level?.update(dt);
      this.building?.updateAnim(dt);
      this.sky?.update(dt, this.camera.position);
      this.effects?.update(dt, this.camera.position);
      this.enemies.forEach((e) => {
        // Idle animation only; no AI while in the menu.
        e.group.updateMatrixWorld();
      });
      this.hud.update(dt);
      this.render(dt);
      this.input.endFrame();
      this.updateFps();
      return;
    }

    if (this.state === 'paused') {
      this.level.update(0);
      this.hud.update(dt);
      this.render(dt);
      this.input.endFrame();
      this.updateFps();
      return;
    }

    if (this.state === 'dead') {
      if (this.input.tapped('Escape')) {
        this.pauseFromDeath();
        this.render(dt);
        this.input.endFrame();
        this.updateFps();
        return;
      }
      this.deathT += dt;
      const left = Math.max(0, 5 - this.deathT);
      this.hud.setRespawn(left, this.respawnWhere());
      this.sky.update(dt, this.player.pos);
      this.level.update(dt);
      this.effects.update(dt, this.camera.position);
      this.updateEnemies(dt);
      this.updateBullets(dt);
      this.updateEnemyTracers(dt);
      this.hud.update(dt);
      if (this.deathT >= 5) this.respawnPlayer();
      this.render(dt);
      this.input.endFrame();
      this.updateFps();
      return;
    }

    if (this.state !== 'playing') {
      this.render(dt);
      this.input.endFrame();
      return;
    }

    this.updatePlaying(dt);
    this.render(dt);
    this.input.endFrame();
    this.updateFps();
  }

  private updatePlaying(dt: number) {
    if (this.paused) {
      if (this.input.tapped('Escape') || this.input.tapped('Tab') || this.input.tapped('KeyC')) {
        this.hud.closePanels();
        this.closePanels();
      }
      this.hud.update(dt);
      return;
    }
    // The map is a full-screen pause: it freezes the sim underneath, so the
    // overlay is drawn once on open instead of re-rasterised every frame.
    if (this.mapOpen) {
      if (this.input.tapped('KeyM')) this.closeMap();
      else if (this.input.tapped('Escape')) {
        this.closeMap();
        this.pause();
      }
      this.hud.update(dt);
      return;
    }
    const w = this.arsenal.current;

    // Look (the mouse steers nothing while driving; the vehicle has the wheel).
    if (!this.driving) {
      if (this.mode === 'gun' && w.scoped) {
        const amp = (this.player.holdingBreath ? 0.00045 : 0.0024) * (1 + (w.zoom - 8) * 0.04);
        const t = this.time;
        this.player.swayYaw = damp(this.player.swayYaw, Math.sin(t * 0.9) * amp + Math.sin(t * 2.1 + 1.3) * amp * 0.35, 10, dt);
        this.player.swayPitch = damp(this.player.swayPitch, Math.cos(t * 1.13) * amp * 0.8 + Math.sin(t * 2.7) * amp * 0.22, 10, dt);
      } else {
        this.player.swayYaw = damp(this.player.swayYaw, 0, 12, dt);
        this.player.swayPitch = damp(this.player.swayPitch, 0, 12, dt);
      }

      if (this.input.locked) {
        this.player.applyLook(this.input.dx, this.input.dy, this.lookSensitivity(this.mode === 'gun' ? w : null), this.settings.invertY);
      }
    }

    this.updateInput(dt);
    if (this.downed) this.updateDowned(dt);

    if (this.driving) {
      this.updateDriving(dt);
    } else {
      // Hold breath.
      this.player.holdingBreath = false;
      if (this.mode === 'gun' && (w.scoped || w.adsT > 0.45) && this.input.down('ShiftLeft') && this.player.stamina > 1) {
        this.player.holdingBreath = true;
        this.player.stamina = Math.max(0, this.player.stamina - 27 * dt);
        this.player.lastSprint = this.player.time;
      }

      // FOV target.
      let targetFov = this.settings.fov;
      if (this.mode === 'gun') {
        if (w.scoped) targetFov = this.settings.fov / w.zoom;
        else if (w.def.sight === 'acog') targetFov = lerp(this.settings.fov, Math.min(w.def.adsFov, this.settings.fov / 4), w.adsT);
        else targetFov = lerp(this.settings.fov, w.def.adsFov, w.adsT);
        if (this.player.sprinting && w.adsT < 0.2) targetFov += 5;
      }
      this.player.fov = targetFov;

      // Movement: building no longer freezes you in place; the ghost follows.
      this.player.update(dt, this.input, !this.paused, this.downed ? 0.32 : 1);
      this.camera.updateMatrixWorld();

      // Weapons (a downed player cannot use any).
      if (this.downed) {
        this.player.adsT = damp(this.player.adsT, 0, 14, dt);
        for (const id in this.arsenal.weapons) {
          const ww = this.arsenal.weapons[id as WeaponId];
          ww.adsT = damp(ww.adsT, 0, 14, dt);
        }
      } else if (this.mode === 'gun') {
        w.reserve = this.ammoReserve(w.def.id);
        this.arsenal.update(dt, this.input, this.player, !this.buildMode);
      } else {
        this.updateMelee(dt);
        this.player.adsT = damp(this.player.adsT, 0, 14, dt);
      }

      // Weapon model.
      if (this.buildMode) {
        this.building.update(this.player);
        if (this.input.mousePressed[0]) this.placeBuilding();
      } else if (this.mode === 'melee') {
        this.showMeleeRig(true);
        this.viewmodel.updateMelee(dt, this.player, this.camera);
        this.viewmodel.setMeleeSwing(this.meleeSwinging ? this.meleeT : 0);
      } else {
        this.viewmodel.update(dt, w, this.player, this.camera, w.scoped);
      }

      // Camera recoil/sway applied after weapon state.
      this.player.scoped = this.mode === 'gun' && w.scoped;
      this.player.updateCamera(dt);
      this.camera.updateMatrixWorld();
    }

    // World sim.
    this.terrain.update(this.player.pos);
    this.world.update?.(this.player.pos.x, this.player.pos.z);
    this.monuments.update(dt, this.player.pos);
    this.updateEnemies(dt);
    this.updateSquad(dt);
    this.updateBullets(dt);
    this.updateEnemyTracers(dt);
    this.resources.update(dt, this.player.pos); // survival-hook: follow the player for streaming
    this.survival.update(dt, this); // survival-hook: wildlife, drops, campfire comfort
    this.level.update(dt);
    this.building.updateAnim(dt);
    this.sky.update(dt, this.player.pos);
    this.effects.update(dt, this.camera.position);
    this.audio.update(dt);

    // Survival metabolism.
    const sprintExtra = this.player.sprinting ? 0.7 : 0;
    this.hunger = Math.max(0, this.hunger - (0.035 + sprintExtra * 0.015) * dt);
    this.thirst = Math.max(0, this.thirst - (0.055 + sprintExtra * 0.06) * dt);
    if (this.hunger <= 0) this.player.health = Math.max(0, this.player.health - 1.2 * dt);
    if (this.thirst <= 0) this.player.health = Math.max(0, this.player.health - 1.6 * dt);
    if (this.hunger <= 0 && this.player.health <= 0 && !this.player.dead) {
      this.player.dead = true;
      this.onPlayerDeath();
    }
    if (this.thirst <= 0 && this.player.health <= 0 && !this.player.dead) {
      this.player.dead = true;
      this.onPlayerDeath();
    }
    if (this.hunger < 18 && !this.hungerWarned) { this.hungerWarned = true; this.hud.toast('HUNGER CRITICAL — EAT SOMETHING [TAB]', 'bad'); }
    if (this.thirst < 18 && !this.thirstWarned) { this.thirstWarned = true; this.hud.toast('DEHYDRATION CRITICAL — DRINK [TAB]', 'bad'); }
    if (this.player.health < 28 && !this.triggerWarned) this.triggerWarned = true;

    // Melee attack.
    if (this.mode === 'melee' && !this.buildMode && (this.input.mouse[0] || this.input.mousePressed[0]) && this.meleeCooldown <= 0 && !this.meleeSwinging) {
      this.startMelee();
    }
    if (this.meleeSwinging) {
      this.meleeT += dt / 0.52;
      if (!this.meleeHit && this.meleeT >= 0.36) {
        this.meleeHit = true;
        this.meleeHitTest();
      }
      if (this.meleeT >= 1) {
        this.meleeSwinging = false;
        this.meleeT = 0;
        this.meleeCooldown = 0.12;
        this.viewmodel.setMeleeSwing(0);
      }
    }
    if (this.meleeCooldown > 0) this.meleeCooldown -= dt;

    // Timers.
    if (this.spawnProtectT > 0) this.spawnProtectT = Math.max(0, this.spawnProtectT - dt);
    if (this.rangeT > 0) this.rangeT -= dt;
    this.updateActivities(dt);
    if (this.activities.defense === 'active') this.updateDefense(dt);
    this.rangeReading = this.rangeT > 0 ? this.rangeReading : null;

    // Speedy wind shift.
    this.windAngle += dt * 0.006;
    this.setWind();

    // HUD + saves.
    if (this.input.tapped('KeyP')) this.save();
    this.updateHud(dt);
    this.saveTimer += dt;
    if (this.saveTimer > 25) {
      this.saveTimer = 0;
      this.save();
    }
    this.stats.elapsed = this.time - this.stats.startTime;
  }

  private startMelee() {
    this.meleeSwinging = true;
    this.meleeT = 0;
    this.meleeHit = false;
    this.meleeCooldown = 0.5;
    this.player.stamina = Math.max(0, this.player.stamina - 4);
    this.audio.footstep('sand', 0.4);
  }

  private updateMelee(dt: number) {
    if (this.input.mousePressed[0] === undefined) return;
  }

  private updateEnemies(dt: number) {
    for (const e of this.enemies) e.update(dt, this.player, this.time);
    // Corpses fade out quickly and are removed; the loot bag stays behind.
    // Compact in place: no per-frame filter arrays.
    const gone = this.goneEnemies;
    gone.length = 0;
    let keep = 0;
    for (const e of this.enemies) {
      if (e.removed) gone.push(e);
      else this.enemies[keep++] = e;
    }
    this.enemies.length = keep;
    for (const e of gone) e.dispose(this.scene);
  }

  /* ================================================================== */
  /* Squad                                                               */
  /* ================================================================== */

  /** Two bots deploy beside the player in the open world. */
  private spawnSquad() {
    for (const m of this.squad) m.dispose(this.scene);
    this.squad = [];
    const yaw = this.player.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const names = ['HAWK', 'VIPER'];
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -2.2 : 2.2;
      const m = new SquadMate(
        this.hf, this.collision,
        this.player.pos.x - fx * 3 + rx * side,
        this.player.pos.z - fz * 3 + rz * side,
        i, names[i]
      );
      // Drop them on open ground, never inside a wall.
      this.collision.resolve(m.pos, 0.4, 1.7, m.vel, 0);
      m.pos.y = this.hf.height(m.pos.x, m.pos.z);
      m.group.position.copy(m.pos);
      m.holdSpot.copy(m.pos);
      this.scene.add(m.group);
      this.squad.push(m);
    }
  }

  private updateSquad(dt: number) {
    if (!this.squad.length) return;
    for (const m of this.squad) m.update(dt, this.player, this.enemies, (shot) => this.onSquadShot(m, shot));
  }

  private onSquadShot(m: SquadMate, s: SquadShot) {
    const pan = this.panFor(s.from);
    this.effects.muzzleFlashWorld(s.from, 0.2, false);
    this.audio.shot('rifle', this.player.pos.distanceTo(s.from), pan);
    const tracer = this.effects.acquireTracer();
    this.enemyTracers.push({ from: s.from.clone(), to: s.to.clone(), t: 0, dur: 0.05 + s.dist / 900, tracer });
    if (s.enemy && s.dmg > 0) {
      const dir = s.to.clone().sub(s.from).normalize();
      this.damageEnemy(s.enemy, s.dmg, false, s.to.clone(), dir, s.dist, 'RIFLE', 'squad');
    }
  }

  /** Enter the downed state instead of dying: crawl, bleed out, be revived. */
  private startDowned() {
    if (this.downed) return;
    this.downed = true;
    this.downedUsed = true;
    this.downedT = this.DOWNED_TIME;
    this.reviveT = 0;
    this.selfRepairT = 0;
    this.player.dead = false;
    this.player.health = 1;
    this.player.scoped = false;
    this.arsenal.current.scoped = false;
    this.arsenal.current.adsT = 0;
    this.player.adsT = 0;
    if (this.driving) this.exitVehicle(false);
    this.exitBuild();
    this.viewmodel.setVisible(false);
    this.hud.setDowned(1, 0, 'YOUR SQUAD IS MOVING TO YOU', this.inventory.count('bandage'));
    this.hud.banner('DOWNED', 'CRAWL TO COVER', 'YOUR SQUAD IS MOVING TO YOU', 3);
    this.audio.setLowHealth(true);
    this.audio.uiClick();
  }

  private clearDowned() {
    this.downed = false;
    this.downedUsed = false;
    this.downedT = 0;
    this.reviveT = 0;
    this.selfRepairT = 0;
    for (const m of this.squad) m.reviveAt = null;
    this.hud.setDowned(null);
  }

  private revive(mate: SquadMate | null) {
    this.downed = false;
    this.reviveT = 0;
    this.selfRepairT = 0;
    for (const m of this.squad) m.reviveAt = null;
    this.player.health = 45;
    this.player.dead = false;
    this.spawnProtectT = 2;
    this.hud.setDowned(null);
    this.hud.banner('REVIVED', mate ? `${mate.name} GOT YOU UP` : 'SELF PATCH-UP', 'BACK IN THE FIGHT', 2.6);
    this.audio.setLowHealth(false);
    this.viewmodel.setVisible(true);
    if (this.mode === 'melee') this.showMeleeRig(true);
    else this.viewmodel.activate(this.arsenal.current.def.id);
  }

  private finishDowned() {
    this.hud.setDowned(null);
    for (const m of this.squad) m.reviveAt = null;
    this.downed = false;
    this.player.health = 0;
    this.player.dead = true;
    this.onPlayerDeath();
  }

  private updateDowned(dt: number) {
    this.downedT -= dt;
    if (this.downedT <= 0) {
      this.finishDowned();
      return;
    }
    // The nearest squadmate drops everything and comes for you.
    let best: SquadMate | null = null;
    let bd = Infinity;
    for (const m of this.squad) {
      const d = Math.hypot(m.pos.x - this.player.pos.x, m.pos.z - this.player.pos.z);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    for (const m of this.squad) m.reviveAt = m === best ? this.player.pos : null;

    if (best && bd < 2.2) this.reviveT += dt;
    else this.reviveT = Math.max(0, this.reviveT - dt * 0.5);
    if (this.reviveT >= this.REVIVE_TIME) {
      this.revive(best);
      return;
    }

    // Self patch-up: hold E with a bandage in the bag.
    const canPatch = this.inventory.count('bandage') > 0;
    if (canPatch && this.input.down('KeyE')) this.selfRepairT += dt;
    else this.selfRepairT = 0;
    if (this.selfRepairT >= this.SELF_REPAIR_TIME) {
      this.inventory.remove('bandage', 1);
      this.revive(null);
      return;
    }

    const status = this.reviveT > 0
      ? `${best!.name} IS REVIVING YOU`
      : best && bd < 40
        ? `${best.name} IS MOVING TO YOU`
        : canPatch ? 'HOLD E TO PATCH YOURSELF UP' : 'NO ONE IN RANGE — CRAWL TO COVER';
    this.hud.setDowned(
      this.downedT / this.DOWNED_TIME,
      Math.max(this.reviveT / this.REVIVE_TIME, this.selfRepairT / this.SELF_REPAIR_TIME),
      `${Math.ceil(this.downedT)}S · ${status}`,
      this.inventory.count('bandage')
    );
  }

  setSquadOrder(order: SquadOrder) {
    if (!this.squad.length) return;
    for (const m of this.squad) m.setOrder(order);
    this.hud.toast(order === 'hold' ? 'SQUAD — HOLDING POSITION' : 'SQUAD — ON ME', 'good');
    this.audio.uiClick();
  }

  private rangefind() {
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const hit = this.raycastShot(this.camera.position.clone(), dir, 900);
    if (!hit) {
      this.hud.toast('NO RANGE RETURN', '');
      return;
    }
    const d = Math.round(hit.dist);
    this.rangeReading = hit.dist;
    this.rangeT = 4;
    if (this.mode === 'gun' && this.arsenal.current.def.scoped) {
      const z = clamp(Math.round(d / 100) * 100, 100, 500);
      this.arsenal.current.zero = z;
      this.hud.toast(`RANGE ${d}M — ZERO ${z}M`, 'good');
    } else {
      this.hud.toast(`RANGE ${d}M`, '');
    }
    this.audio.uiClick();
  }

  private windAngle = 0;

  private setWind() {
    this.wind.set(Math.cos(this.windAngle), Math.sin(this.windAngle));
  }

  private updateMenuCamera(dt: number) {
    const a = this.menuTime * 0.028 + 1.2;
    const cx = LOCATIONS.compound.x, cz = LOCATIONS.compound.z;
    const r = 118;
    let x = cx + Math.cos(a) * r;
    let z = cz + Math.sin(a) * r + 10;
    let y = Math.max(this.hf.height(x, z) + 8, 24 + Math.sin(a * 1.7) * 4);
    this.camera.position.set(x, y, z);
    this.camera.lookAt(cx + 2, 12 + Math.sin(this.menuTime * 0.2) * 1.0, cz - 2);
    this.camera.fov = 38;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private render(dt: number) {
    this.grade.uniforms.uTime.value = this.time;
    this.grade.uniforms.uRes.value.set(window.innerWidth, window.innerHeight);
    this.vmPass.enabled = this.state === 'playing' || this.state === 'paused';
    if (this.state === 'menu') this.viewmodel.setVisible(false);
    // The world is static and only the player-centred sun frustum moves, so
    // refresh the shadow map at a capped cadence and only when it moved or a
    // shadow caster changed (placed wall, dropped loot, opened lid, vehicle).
    if (this.renderCount++ % 8 === 0 && (this.sky?.shadowMoved || this.sky?.shadowDirty)) {
      if (this.sky) {
        this.sky.shadowMoved = false;
        this.sky.shadowDirty = false;
      }
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.renderer.info.reset();
    this.composer.render(dt);
  }

  private applyPerfTier() {
    const mul = [1, 0.86, 0.74, 0.62][this.perfTier] ?? 1;
    const pr = Math.max(0.55, this.baseDpr * mul);
    this.renderer.setPixelRatio(pr);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(window.innerWidth, window.innerHeight);
    const wantBloom = this.settings.quality === 'high' && this.perfTier < 1;
    if (this.bloom) this.bloom.enabled = wantBloom;
    if (this.grade) this.grade.enabled = this.perfTier < 2;
    // Weak hardware keeps the sun shadows at a cheaper resolution instead of
    // losing them entirely; the terrain reads flat without any shadow map.
    const shadowSize = this.perfTier >= 3 ? 512 : this.settings.quality === 'low' ? 512 : 1024;
    this.renderer.shadowMap.enabled = true;
    if (this.sky) {
      this.sky.sun.castShadow = true;
      if (this.sky.sun.shadow.mapSize.x !== shadowSize) {
        this.sky.sun.shadow.mapSize.set(shadowSize, shadowSize);
        this.sky.sun.shadow.map?.dispose();
        this.sky.sun.shadow.map = null as any;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
  }

  private updateFps() {
    const dt = Math.min(0.5, Math.max(0.0001, this.realDt));
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum > 0.5) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      const active = this.state === 'playing' || this.state === 'paused' || this.state === 'dead';
      if (active && this.fps < 48) {
        this.lowFpsTime += 0.5;
        this.goodFpsTime = 0;
        if (this.lowFpsTime > 2 && this.perfTier < 3) {
          this.perfTier++;
          this.lowFpsTime = 0;
          this.applyPerfTier();
        }
      } else if (active && this.fps > 57) {
        this.goodFpsTime += 0.5;
        this.lowFpsTime = 0;
        if (this.goodFpsTime > 8 && this.perfTier > 0) {
          this.perfTier--;
          this.goodFpsTime = 0;
          this.applyPerfTier();
        }
      } else {
        this.lowFpsTime = Math.max(0, this.lowFpsTime - 0.25);
        this.goodFpsTime = 0;
      }
    }
  }

  /** Drop any queued victory or end-screen transition from the current run. */
  private cancelEndTimers() {
    this.runToken++;
    if (this.victoryTimer !== null) clearTimeout(this.victoryTimer);
    this.victoryTimer = null;
    if (this.endScreenTimer !== null) clearTimeout(this.endScreenTimer);
    this.endScreenTimer = null;
  }

  /** Queue the victory transition; a restart in the meantime cancels it. */
  private scheduleVictory(delay = 2600) {
    if (this.victoryTimer !== null) clearTimeout(this.victoryTimer);
    const token = this.runToken;
    this.victoryTimer = setTimeout(() => {
      this.victoryTimer = null;
      if (token !== this.runToken) return;
      this.victory();
    }, delay);
  }

  private victory() {
    if (this.state === 'victory') return;
    const token = this.runToken;
    this.state = 'victory';
    this.hud.setDowned(null);
    this.audio.victory();
    if (this.buildMode) this.exitBuild();
    this.hud.closePanels();
    this.saveBests(true);
    this.saveBestRefresh();
    try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ }
    const stats = {
      score: this.score,
      kills: this.stats.kills,
      heads: this.stats.heads,
      acc: this.stats.shots ? (this.stats.hits / this.stats.shots) * 100 : 0,
      shot: this.stats.longestShot,
      time: this.stats.elapsed,
    };
    const endTitle = activitiesComplete(this.activities) ? 'THE VALLEY IS YOURS' : 'ACTIVITY COMPLETE';
    const endSub = activitiesComplete(this.activities)
      ? 'EVERY MONUMENT TAKEN — EXTRACTION INBOUND'
      : 'KEEP GOING. THE MAP IS STILL OPEN.';
    this.hud.banner('RUN COMPLETE', endTitle, 'EXTRACTION INBOUND', 4);
    this.hud.setInteraction(null);
    this.input.unlock();
    this.endScreenTimer = setTimeout(() => {
      this.endScreenTimer = null;
      if (token !== this.runToken) return;
      this.hud.showEndScreen(true, stats, endTitle, endSub);
      this.hud.showHUD(false);
    }, 1200);
  }

  /* ================================================================== */
  /* Resize / debug                                                      */
  /* ================================================================== */

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    this.viewmodel?.resize(w / h, 64);
    this.grade?.uniforms.uRes.value.set(w, h);
  }

  debug = {
    start: () => this.startNew(),
    continue: () => this.loadGame(),
    teleport: (x: number, z: number, yaw = 0, pitch = 0) => {
      this.player.spawn(x, z, yaw);
      this.player.pitch = pitch;
      this.player.updateCamera(0.016);
    },
    aim: (on: boolean) => {
      this.input.mouse[2] = on;
      this.debugScope = on;
    },
    fire: (down = true) => {
      this.input.mouse[0] = down;
      if (down) this.input.mousePressed[0] = true;
    },
    press: (code: string) => {
      this.input.keys.add(code);
      this.input.pressedKeys.add(code);
    },
    give: (id: ItemId, count = 1) => {
      this.inventory.add(id, count);
      this.syncHudNow();
    },
    setStage: (n: number) => {
      this.missionStage = n;
      this.checkStage();
      this.syncHudNow();
    },
    unlockRifle: () => this.acquireWeapon('rifle'),
    fast: () => {
      this.renderer.shadowMap.enabled = false;
      if (this.bloom) this.bloom.enabled = false;
      this.renderer.setPixelRatio(0.55);
      this.composer.setPixelRatio(0.55);
      this.composer.setSize(window.innerWidth, window.innerHeight);
      if (this.sky) this.sky.sun.castShadow = false;
    },
    killAll: () => {
      for (const e of this.enemies) {
        if (!e.dead) this.damageEnemy(e, 999, false, e.pos.clone(), new THREE.Vector3(1, 0, 0), 20, 'DEBUG');
      }
    },
    state: () => ({
      state: this.state,
      paused: this.paused,
      pos: [this.player.pos.x, this.player.pos.y, this.player.pos.z],
      yaw: this.player.yaw,
      health: this.player.health,
      hunger: this.hunger,
      thirst: this.thirst,
      ammo: this.arsenal.current.mag,
      reserve: this.ammoReserve(this.arsenal.current.def.id),
      weapon: this.arsenal.current.def.name,
      weaponId: this.arsenal.current.def.id,
      mode: this.mode,
      stage: this.missionStage,
      level: 'kilo',
      activities: { ...this.activities },
      hotbar: this.hotbar.serialize(),
      owned: [...this.unlocked],
      enemies: this.enemies.filter((e) => !e.dead).length,
      kills: this.stats.kills,
      score: this.score,
      fps: this.fps,
      scoped: this.arsenal.current.scoped,
      adsT: this.arsenal.current.adsT,
      cells: this.fuelCellMeshes.length,
      crates: this.crates.length,
      props: this.scene.children.length,
      drawCalls: this.renderer.info.render.calls,
      tris: this.renderer.info.render.triangles,
      tier: this.perfTier,
      defenseT: this.defenseT,
      capture: this.capture ? this.capture.snapshot() : null,
      tickets: this.capture ? this.capture.tickets : null,
      winReason: this.winReason,
    }),
    startLevel: (id: string, primary?: WeaponId, secondary?: WeaponId) => this.startNew(id, primary, secondary),
    ammoFill: () => {
      for (const w of Object.values(this.arsenal.weapons)) {
        w.mag = w.def.magSize;
        const ammo = AMMO_FOR[w.def.id];
        const need = w.def.reserveMax - this.inventory.count(ammo);
        if (need > 0) this.inventory.add(ammo, need);
      }
      this.syncHudNow();
    },
    equip: (id: WeaponId) => {
      this.arsenal.select(id);
      const w = this.arsenal.current;
      w.raised = 1;
      w.switching = 0;
      w.mag = w.def.magSize;
      this.syncHudNow();
      return w.def.name;
    },
    clearEnemies: () => {
      for (const e of this.enemies) e.dispose(this.scene);
      this.enemies = [];
    },
    spawnTarget: (x: number, z: number, type: EnemyType = 'grunt') => {
      const y = this.hf.height(x, z) + 0.15;
      const e = this.spawnEnemyAt(x, z, type, y, false, 0);
      e.dormant = false;
      return e;
    },
    downed: () => ({ downed: this.downed, t: +this.downedT.toFixed(1), revive: +this.reviveT.toFixed(2), used: this.downedUsed, hp: this.player.health, state: this.state, overlay: !document.getElementById('downed')!.classList.contains('hidden') }),
    reviveNow: () => this.revive(this.squad[0] ?? null),
    squad: () => this.squad.map((m) => ({ name: m.name, x: +m.pos.x.toFixed(1), z: +m.pos.z.toFixed(1), order: m.order, target: m.target ? +Math.hypot(m.target.pos.x - m.pos.x, m.target.pos.z - m.pos.z).toFixed(1) : null })),
    squadOrder: (order: SquadOrder) => this.setSquadOrder(order),
    aimAt: (x: number, y: number, z: number) => {
      const dx = x - this.player.pos.x;
      const dy = y - (this.player.pos.y + this.player.curEye);
      const dz = z - this.player.pos.z;
      this.player.yaw = Math.atan2(-dx, -dz);
      this.player.pitch = Math.atan2(dy, Math.hypot(dx, dz));
      this.player.updateCamera(0.016);
      this.camera.updateMatrixWorld();
    },
  };
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function frameWait(ms = 0) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
function iconForItem(id: ItemId | null) {
  return iconSvg(id ?? 'bandage');
}

/** Bare hands, rock, hatchet and pickaxe each have their own glyph. */
function meleeIcon(id: MeleeId) {
  return MELEE_ICONS[id] ?? iconSvg('bandage');
}

/** Free the GPU resources of a removed scene object (geometry + materials). */
function disposeObject(root: THREE.Object3D) {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
      return;
    }
    const sprite = o as THREE.Sprite;
    if (sprite.isSprite) {
      const mat = sprite.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    }
  });
}
