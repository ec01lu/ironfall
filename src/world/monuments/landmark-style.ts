/**
 * Landmark palette.
 *
 * Every colour the landmarks use, in one block. The style worker owns the
 * game's real palette (`src/style/palette.ts` when merged); swapping the
 * values here for palette imports restyles all ten landmarks at once.
 */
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
  hazardHex: 0xb8452a,
  amberHex: 0xe0a24a,
  deepHex: 0x10161a,
  seaHex: 0x2a4650,
  mossHex: 0x5d6b46,
} as const;

export type LandmarkMaterial = Exclude<
  (typeof LANDMARK_COLORS)[keyof typeof LANDMARK_COLORS],
  number
>;
