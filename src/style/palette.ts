/**
 * Ironfall's one visual identity: "verdigris & ember".
 *
 * A single source for every colour in the game - UI chrome, HUD states, map,
 * menu and the world itself (sky, water, terrain tints, monument materials).
 * `src/style/theme.css` mirrors the CSS-facing entries as custom properties and
 * `scripts/style-regression.mjs` fails if the two ever drift, so change a colour
 * here, copy it into theme.css, and the whole game follows.
 *
 * Values are plain CSS colour strings: THREE.Color, material options and DOM
 * styles all accept them as-is.
 */

export const PALETTE = {
  /* ink & surfaces */
  ink: '#060a0c',
  ink2: '#0a1013',
  ink3: '#0e171a',
  panel: 'rgba(9,15,18,0.86)',
  panelSolid: '#0d1518',
  line: 'rgba(211,232,229,0.14)',
  lineStrong: 'rgba(211,232,229,0.30)',

  /* type */
  text: '#e9f2ee',
  dim: '#94a8a2',
  dim2: '#657a75',

  /* brand */
  accent: '#ff7a3d', // ember copper - player, primary action
  accent2: '#ffb27a', // lit copper - secondary emphasis
  signal: '#57e0c4', // verdigris - tech, objectives, markers
  warn: '#ffc857', // contested / caution
  warn2: '#ffe0a3',
  danger: '#ff4d5e', // hostile, damage
  dangerDeep: '#b32636',
  green: '#8fe06a', // success, completed
  blue: '#6aa9ff', // info, cool readouts

  /* vitals */
  health: '#a8382c',
  health2: '#df6a4f',
  stamina: '#a58f45',
  stamina2: '#dcc274',
  hunger: '#9a6a35',
  hunger2: '#d79b55',
  thirst: '#4f8090',
  thirst2: '#86b7c4',

  /* blood & screen treatment */
  blood: '#7a1008',
  bloodDeep: '#460805',

  /* world: sky & light */
  skyDayZenith: '#2a6f8e',
  skyDayHorizon: '#f0a25e',
  skyDaySun: '#ffe2b4',
  skyDuskZenith: '#322f5e',
  skyDuskHorizon: '#e86a3e',
  skyDuskSun: '#ff9a58',
  skyNightZenith: '#050b16',
  skyNightHorizon: '#182a3e',
  moon: '#b9c9ff',
  hemiDaySky: '#a6c8d2',
  hemiDayGround: '#9c7f56',
  hemiNightSky: '#5c7fa8',
  hemiNightGround: '#36342b',
  fillDay: '#9cc0d6',
  fillNight: '#6d88b8',
  fogDay: '#c3ae8c',
  sunLight: '#ffd2a0',

  /* world: water, terrain, roads */
  water: '#2c6270',
  waterDeep: '#0d2830',
  terrainGrass: '#5a6f3a',
  terrainDry: '#c2a878',
  terrainForest: '#22331c',
  terrainRock: '#68645a',
  terrainBeach: '#d9c493',
  terrainSeabed: '#1d3e45',
  road: '#6b5636',
  roadMinor: '#615030',

  /* monuments: shared material set */
  concrete: '#cfc6b4',
  concreteDark: '#8f8a80',
  metalTan: '#b3a382',
  rust: '#a9744f',
  metalGreen: '#7d9470',
  metalGrey: '#565a5c',
  wood: '#8d6f4c',
  burlap: '#bfae86',
  black: '#14181a',
  rubber: '#111113',
  glass: '#1b2a30',
  tarp: '#7f8153',
  red: '#96301f',
  white: '#d6cfc0',
  lamp: '#fff0cc',
  lampGlow: '#ffcf88',
  brass: '#c09a45',
} as const;

export type PaletteKey = keyof typeof PALETTE;

/** '#rrggbb' -> [r, g, b] in 0..1, for vertex-colour code that needs floats. */
export function rgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Terrain vertex tints, as normalized rgb ready for the chunk colour buffer. */
export const TERRAIN_TINT = {
  grass: rgb01(PALETTE.terrainGrass),
  dry: rgb01(PALETTE.terrainDry),
  forest: rgb01(PALETTE.terrainForest),
  rock: rgb01(PALETTE.terrainRock),
  beach: rgb01(PALETTE.terrainBeach),
  seabed: rgb01(PALETTE.terrainSeabed),
} as const;

/** '#rrggbb' + alpha -> 'rgba(r, g, b, a)' for canvas drawing contexts. */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = rgb01(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
}
