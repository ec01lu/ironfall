/**
 * One place for every biome's colours.
 *
 * The style lane owns the final palette in src/style/*; it maps these entries
 * rather than hunting colours across terrain, props and scatter. Values are
 * linear multipliers in roughly 0..1.2 (props tint, ground colours blend).
 */
import type { BiomeId } from '../api';

export type RGB = [number, number, number];

export interface BiomeLook {
  /** Ground / terrain colour. */
  ground: RGB;
  /** Tree canopy / trunk tint. */
  tree: RGB;
  /** Scrub and bush tint. */
  bush: RGB;
  /** Boulder tint. */
  rock: RGB;
}

/** Every biome, water last, in map/report order. */
export const BIOME_ORDER: BiomeId[] = [
  'coast',
  'sand',
  'scrub',
  'forest',
  'autumn',
  'rock',
  'tundra',
  'badlands',
  'marsh',
  'ash',
  'water',
];

/** The five biomes added in sprint 4. */
export const NEW_BIOMES: BiomeId[] = ['tundra', 'badlands', 'marsh', 'ash', 'autumn'];

export const BIOME_PALETTE: Record<BiomeId, BiomeLook> = {
  coast: {
    ground: [0.78, 0.72, 0.52],
    tree: [1.08, 0.94, 0.62],
    bush: [1.1, 1.02, 0.66],
    rock: [0.86, 0.82, 0.72],
  },
  sand: {
    ground: [0.76, 0.69, 0.49],
    tree: [1.1, 0.92, 0.58],
    bush: [1.06, 0.96, 0.62],
    rock: [0.84, 0.8, 0.7],
  },
  scrub: {
    ground: [0.35, 0.43, 0.21],
    tree: [0.92, 1.02, 0.76],
    bush: [0.86, 1.06, 0.72],
    rock: [0.78, 0.74, 0.66],
  },
  forest: {
    ground: [0.2, 0.32, 0.15],
    tree: [0.78, 1.08, 0.7],
    bush: [0.7, 1.02, 0.62],
    rock: [0.7, 0.68, 0.6],
  },
  autumn: {
    ground: [0.5, 0.36, 0.16],
    tree: [1.12, 0.56, 0.16],
    bush: [0.86, 0.52, 0.16],
    rock: [0.68, 0.58, 0.44],
  },
  rock: {
    ground: [0.41, 0.38, 0.33],
    tree: [0.8, 0.82, 0.7],
    bush: [0.72, 0.78, 0.6],
    rock: [1.05, 0.98, 0.9],
  },
  tundra: {
    ground: [0.7, 0.74, 0.76],
    tree: [0.6, 0.72, 0.68],
    bush: [0.62, 0.7, 0.55],
    rock: [0.56, 0.58, 0.62],
  },
  badlands: {
    ground: [0.62, 0.32, 0.2],
    tree: [0.5, 0.34, 0.2],
    bush: [0.6, 0.42, 0.22],
    rock: [0.58, 0.34, 0.24],
  },
  marsh: {
    ground: [0.22, 0.29, 0.17],
    tree: [0.26, 0.36, 0.2],
    bush: [0.32, 0.46, 0.2],
    rock: [0.3, 0.32, 0.28],
  },
  ash: {
    ground: [0.21, 0.2, 0.21],
    tree: [0.16, 0.14, 0.14],
    bush: [0.24, 0.21, 0.19],
    rock: [0.27, 0.25, 0.26],
  },
  water: {
    ground: [0.13, 0.22, 0.25],
    tree: [0.4, 0.44, 0.38],
    bush: [0.4, 0.46, 0.36],
    rock: [0.4, 0.4, 0.42],
  },
};
