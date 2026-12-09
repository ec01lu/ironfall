/**
 * Landmarks: original monuments that do not exist in any single game.
 *
 * Each one deliberately mixes ideas from several games (Rust, Battlefield 6,
 * Call of Duty, Minecraft, ...) into one low-poly place. The catalogue
 * definitions and the palette live here; the footprints are in
 * `landmark-build-a.ts` and `landmark-build-b.ts` so no file gets huge.
 *
 * Nothing here reaches into heightfield/terrain directly: the builder receives
 * the shared `LevelBuilder`, which places props on ground sampled through the
 * WorldApi, and the manager has already claimed a world site for the monument.
 */
import type { LevelBuilder } from '../outpost';
import type { MonumentDef, MonumentInstance, MonumentKind } from './types';
import { BUILDERS_A } from './landmark-build-a';
export { LANDMARK_COLORS } from './landmark-style';
import { BUILDERS_B } from './landmark-build-b';
import { BUILDERS_C } from './landmark-build-c';

/* ------------------------------------------------------------------ */
/* Definitions                                                        */
/* ------------------------------------------------------------------ */

const def = (
  kind: MonumentKind,
  name: string,
  short: string,
  desc: string,
  tier: MonumentDef['tier'],
  radius: number,
  garrison: MonumentDef['garrison'],
  loot: MonumentDef['loot']
): MonumentDef => ({ kind, name, short, desc, tier, radius, garrison, loot });

/**
 * The landmark catalogue. Kept out of `catalog.ts` so the ten originals are
 * one readable list; `catalog.ts` spreads this into the full monument record.
 */
export const LANDMARK_DEFS = {
  'tide-rig': def(
    'tide-rig',
    'TIDE RIG',
    'RIG',
    'A stilted coastal platform. Climb the stair tower for the top-deck cache.',
    'large',
    26,
    [
      { type: 'marksman', count: 2 },
      { type: 'grunt', count: 2 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'military', count: 1 },
      { kind: 'fuel', count: 2 },
    ]
  ),
  'crash-site': def(
    'crash-site',
    'CRASH SPIRAL',
    'CRS',
    'A cargo plane down in a crater. Rim for cover, fuselage for close quarters.',
    'medium',
    24,
    [
      { type: 'grunt', count: 3 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'military', count: 1 },
      { kind: 'medical', count: 1 },
      { kind: 'crate', count: 1 },
    ]
  ),
  'salt-mine': def(
    'salt-mine',
    'SALT MINE',
    'SALT',
    'A timbered adit and a long covered gallery. Dark inside, rich at the end.',
    'large',
    25,
    [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'toolbox', count: 2 },
      { kind: 'military', count: 1 },
      { kind: 'fuel', count: 1 },
    ]
  ),
  'signal-garden': def(
    'signal-garden',
    'SIGNAL GARDEN',
    'SIG',
    'A field of leaning masts, a dish and a buried hatch. Find the way through.',
    'medium',
    24,
    [
      { type: 'marksman', count: 2 },
      { type: 'grunt', count: 2 },
    ],
    [
      { kind: 'military', count: 1 },
      { kind: 'toolbox', count: 1 },
      { kind: 'medical', count: 1 },
    ]
  ),
  'quarry-fort': def(
    'quarry-fort',
    'QUARRY FORT',
    'QRY',
    'Terraced pit and a crane. Fight down the bowl, snipe from the rim.',
    'large',
    27,
    [
      { type: 'grunt', count: 4 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'toolbox', count: 2 },
      { kind: 'fuel', count: 1 },
      { kind: 'crate', count: 1 },
    ]
  ),
  'grave-ferry': def(
    'grave-ferry',
    'GRAVEYARD FERRY',
    'FRY',
    'A ferry beached on the shore. Car deck below, bridge above, loot between.',
    'medium',
    26,
    [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
      { type: 'grunt', count: 1 },
    ],
    [
      { kind: 'crate', count: 2 },
      { kind: 'medical', count: 1 },
      { kind: 'fuel', count: 1 },
    ]
  ),
  firewatch: def(
    'firewatch',
    'FIREWATCH NEST',
    'FWT',
    'Three linked fire towers. Narrow bridges, long sightlines, one way down.',
    'medium',
    23,
    [
      { type: 'marksman', count: 3 },
      { type: 'grunt', count: 1 },
    ],
    [
      { kind: 'toolbox', count: 1 },
      { kind: 'food', count: 1 },
      { kind: 'medical', count: 1 },
    ]
  ),
  sawmill: def(
    'sawmill',
    'SAWMILL',
    'SAW',
    'A timber yard, a blade the size of a door and a log chute up the hill.',
    'medium',
    24,
    [
      { type: 'grunt', count: 3 },
      { type: 'heavy', count: 1 },
      { type: 'marksman', count: 1 },
    ],
    [
      { kind: 'toolbox', count: 2 },
      { kind: 'crate', count: 1 },
      { kind: 'food', count: 1 },
    ]
  ),
  'sub-pen': def(
    'sub-pen',
    'SUB PEN',
    'SUB',
    'A concrete pen with a beached submarine. The biggest roof on the coast.',
    'large',
    27,
    [
      { type: 'heavy', count: 2 },
      { type: 'grunt', count: 2 },
      { type: 'marksman', count: 1 },
    ],
    [
      { kind: 'military', count: 2 },
      { kind: 'fuel', count: 1 },
      { kind: 'medical', count: 1 },
    ]
  ),
  'dead-eye': def(
    'dead-eye',
    'DEAD EYE',
    'EYE',
    'A white dome with a slit. Telescope above, control room below.',
    'medium',
    23,
    [
      { type: 'marksman', count: 3 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'military', count: 1 },
      { kind: 'medical', count: 1 },
      { kind: 'toolbox', count: 1 },
    ]
  ),
  'amber-temple': def(
    'amber-temple',
    'AMBER TEMPLE',
    'TPL',
    'A stepped temple with a false door. The real way in is round the side.',
    'large',
    26,
    [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'military', count: 1 },
      { kind: 'medical', count: 1 },
      { kind: 'crate', count: 1 },
    ]
  ),
  'wind-orchard': def(
    'wind-orchard',
    'WIND ORCHARD',
    'WND',
    'Three turbines, a transformer yard and a shed. Tall silhouettes.',
    'medium',
    24,
    [
      { type: 'grunt', count: 2 },
      { type: 'marksman', count: 1 },
    ],
    [
      { kind: 'toolbox', count: 2 },
      { kind: 'military', count: 1 },
    ]
  ),
  'prison-block': def(
    'prison-block',
    'PRISON BLOCK',
    'PRS',
    'Two cell wings, a yard and a guard tower. The best close-quarters maze.',
    'large',
    27,
    [
      { type: 'grunt', count: 4 },
      { type: 'marksman', count: 2 },
      { type: 'heavy', count: 1 },
    ],
    [
      { kind: 'crate', count: 2 },
      { kind: 'medical', count: 1 },
      { kind: 'military', count: 1 },
    ]
  ),
  'stilt-village': def(
    'stilt-village',
    'STILT VILLAGE',
    'STV',
    'Huts on stilts over a boardwalk. Nets, drying racks and a boat.',
    'medium',
    24,
    [
      { type: 'grunt', count: 3 },
      { type: 'marksman', count: 1 },
    ],
    [
      { kind: 'food', count: 2 },
      { kind: 'crate', count: 1 },
    ]
  ),
  'ammo-dump': def(
    'ammo-dump',
    'AMMO DUMP',
    'DMP',
    'Earth-covered magazines and a buried corridor. The richest loot.',
    'large',
    26,
    [
      { type: 'grunt', count: 3 },
      { type: 'heavy', count: 2 },
    ],
    [
      { kind: 'military', count: 3 },
      { kind: 'fuel', count: 1 },
    ]
  ),
} satisfies Partial<Record<MonumentKind, MonumentDef>>;

/** Placement order for the planner. Existing monuments keep their sites. */
export const LANDMARK_ORDER: MonumentKind[] = [
  'tide-rig',
  'crash-site',
  'salt-mine',
  'signal-garden',
  'quarry-fort',
  'grave-ferry',
  'firewatch',
  'sawmill',
  'sub-pen',
  'dead-eye',
  'amber-temple',
  'wind-orchard',
  'prison-block',
  'stilt-village',
  'ammo-dump',
];

/* ------------------------------------------------------------------ */
/* Dispatch                                                           */
/* ------------------------------------------------------------------ */

export type LandmarkBuilder = (b: LevelBuilder, m: MonumentInstance, rng: () => number) => void;

const BUILDERS: Partial<Record<MonumentKind, LandmarkBuilder>> = { ...BUILDERS_A, ...BUILDERS_B, ...BUILDERS_C };

/** Build one landmark footprint. Called from the monument builder's switch. */
export function buildLandmark(b: LevelBuilder, m: MonumentInstance, rng: () => number): void {
  BUILDERS[m.def.kind]?.(b, m, rng);
}
