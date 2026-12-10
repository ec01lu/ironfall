/**
 * Landmark palette.
 *
 * Every colour the landmarks use, in one block, drawn from the game's one
 * palette (`src/style/palette.ts`) so the landmarks follow the identity.
 */
import { PALETTE } from '../../style/palette';

/** '#rrggbb' -> 0xrrggbb, for the builder calls that take a colour number. */
const hexNum = (css: string) => parseInt(css.slice(1), 16);

export const LANDMARK_COLORS = {
  /* material keys from the shared LevelBuilder material set */
  steel: 'metalGrey',
  plate: 'metalTan',
  rust: 'metalRust',
  military: 'metalGreen',
  concrete: 'concrete',
  concreteDark: 'concreteDark',
  timber: 'wood',
  canvas: 'tarp',
  rubber: 'rubber',
  glass: 'glass',
  glow: 'light',
  paint: 'white',
  hazard: 'red',
  /* raw hex, used where the builder takes a colour number */
  hazardHex: hexNum(PALETTE.red),
  amberHex: hexNum(PALETTE.warn),
  deepHex: hexNum(PALETTE.ink),
  seaHex: hexNum(PALETTE.water),
  mossHex: hexNum(PALETTE.metalGreen),
} as const;

export type LandmarkMaterial = Exclude<
  (typeof LANDMARK_COLORS)[keyof typeof LANDMARK_COLORS],
  number
>;
