import * as THREE from 'three';
import { clamp01, smoothstep, TAU } from '../core/utils';
import { PALETTE } from '../style/palette';

/**
 * Day/night clock and sky palette for the open world.
 *
 * One clock drives the sun, the moon, the sky shader, fog and exposure. It is
 * deliberately cheap: sampling the palette writes into preallocated colours
 * and never allocates, so Sky.update() can run it every frame.
 *
 * Conventions match the WorldApi contract: 0.25 = sunrise, 0.5 = noon,
 * 0.75 = sunset, 0 = midnight.
 */

export type SkyPhase = 'day' | 'dusk' | 'night';

export interface SkyPalette {
  zenith: THREE.Color;
  horizon: THREE.Color;
  sun: THREE.Color;
  moon: THREE.Color;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  fill: THREE.Color;
  fog: THREE.Color;
  /** 0..1 daylight amount. */
  day: number;
  /** 0..1 night amount (1 - day). */
  night: number;
  /** 0..1 dawn/dusk warmth. */
  dusk: number;
  /** Sun height, -1 (below) .. 1 (overhead). */
  sunY: number;
  sunIntensity: number;
  hemiIntensity: number;
  fillIntensity: number;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
}

export function createPalette(): SkyPalette {
  return {
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    sun: new THREE.Color(),
    moon: new THREE.Color(),
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    fill: new THREE.Color(),
    fog: new THREE.Color(),
    day: 1,
    night: 0,
    dusk: 0,
    sunY: 1,
    sunIntensity: 3.2,
    hemiIntensity: 0.9,
    fillIntensity: 0.42,
    fogDensity: 0.00058,
    exposure: 1.06,
    envIntensity: 0.42,
  };
}

/* Palette anchors. Kept as constants so sampling is pure arithmetic. */
const DAY_ZEN = new THREE.Color(PALETTE.skyDayZenith);
const DAY_HOR = new THREE.Color(PALETTE.skyDayHorizon);
const DAY_SUN = new THREE.Color(PALETTE.skyDaySun);
const DUSK_ZEN = new THREE.Color(PALETTE.skyDuskZenith);
const DUSK_HOR = new THREE.Color(PALETTE.skyDuskHorizon);
const DUSK_SUN = new THREE.Color(PALETTE.skyDuskSun);
const NIGHT_ZEN = new THREE.Color(PALETTE.skyNightZenith);
const NIGHT_HOR = new THREE.Color(PALETTE.skyNightHorizon);
const NIGHT_MOON = new THREE.Color(PALETTE.moon);

const DAY_HEMI_SKY = new THREE.Color(PALETTE.hemiDaySky);
const DAY_HEMI_GROUND = new THREE.Color(PALETTE.hemiDayGround);
const NIGHT_HEMI_SKY = new THREE.Color(PALETTE.hemiNightSky);
const NIGHT_HEMI_GROUND = new THREE.Color(PALETTE.hemiNightGround);
const DAY_FILL = new THREE.Color(PALETTE.fillDay);
const NIGHT_FILL = new THREE.Color(PALETTE.fillNight);

/** Length of one full day/night cycle, in seconds. */
export const DAY_LENGTH = 900;

export class DayNightCycle {
  /** 0..1 through the day. */
  t = 0.36;
  /** Real seconds for a full cycle. */
  dayLength = DAY_LENGTH;
  /** Time multiplier (debug / fast-forward). */
  speed = 1;
  paused = false;

  constructor(t = 0.36) {
    this.t = ((t % 1) + 1) % 1;
  }

  setTime(t: number) {
    this.t = ((t % 1) + 1) % 1;
  }

  /** Advance the clock; returns the new time of day. */
  update(dt: number) {
    if (!this.paused && dt > 0) {
      this.t = (this.t + (dt * this.speed) / this.dayLength) % 1;
    }
    return this.t;
  }

  /** Unit vector pointing at the sun. */
  sunDirection(out: THREE.Vector3) {
    const a = (this.t - 0.25) * TAU;
    return out.set(Math.cos(a), Math.sin(a), 0.32).normalize();
  }

  /**
   * Fill `out` with the palette for the current time. Hot path: no allocation,
   * just colour copies, lerps and a handful of smoothsteps.
   */
  sample(out: SkyPalette) {
    const sunY = Math.sin((this.t - 0.25) * TAU);
    const day = smoothstep(-0.12, 0.2, sunY);
    const night = 1 - day;
    // Fog follows the sun a little later than the light does, so sunset keeps
    // a warm horizon while the ground is already dim.
    const fogDay = smoothstep(0.02, 0.35, sunY);
    const dusk = smoothstep(-0.06, 0.04, sunY) * (1 - smoothstep(0.12, 0.32, sunY));

    out.day = day;
    out.night = night;
    out.dusk = dusk;
    out.sunY = sunY;

    out.zenith.copy(NIGHT_ZEN).lerp(DAY_ZEN, fogDay).lerp(DUSK_ZEN, dusk * 0.55);
    out.horizon.copy(NIGHT_HOR).lerp(DAY_HOR, fogDay).lerp(DUSK_HOR, dusk * 0.7);
    out.sun.copy(DAY_SUN).lerp(DUSK_SUN, dusk);
    out.moon.copy(NIGHT_MOON);

    out.hemiSky.copy(NIGHT_HEMI_SKY).lerp(DAY_HEMI_SKY, day);
    out.hemiGround.copy(NIGHT_HEMI_GROUND).lerp(DAY_HEMI_GROUND, day);
    out.fill.copy(NIGHT_FILL).lerp(DAY_FILL, day);
    out.fog.copy(out.horizon);

    out.sunIntensity = 3.2 * day;
    out.hemiIntensity = 0.9 * day + 0.22;
    out.fillIntensity = 0.42 * day + 0.5 * night;
    out.fogDensity = 0.00058 + 0.00032 * night;
    out.exposure = 1.06 + 0.32 * night;
    out.envIntensity = 0.42 * day + 0.16 * night;
    return out;
  }

  /** Coarse phase for HUD/debug and legacy mood checks. */
  phase(): SkyPhase {
    const sunY = Math.sin((this.t - 0.25) * TAU);
    if (sunY > 0.12) return 'day';
    if (sunY > -0.12) return 'dusk';
    return 'night';
  }
}

/** The clock the whole game shares. */
export const worldClock = new DayNightCycle();

/** Convenience: 0..1 daylight from a time of day. */
export function daylightAt(t: number) {
  return clamp01(smoothstep(-0.12, 0.2, Math.sin((t - 0.25) * TAU)));
}
