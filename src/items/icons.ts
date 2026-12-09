import { ItemId } from './items';

const S = (body: string, vb = '0 0 24 24') =>
  `<svg viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICONS: Record<ItemId, string> = {
  wood: S('<path d="M4 16.5 14 6.5a3 3 0 0 1 4.2 4.2L8.2 20.7a3 3 0 0 1-4.2-4.2Z" fill="currentColor" fill-opacity=".25"/><circle cx="15.5" cy="8.5" r="1.6"/><path d="M7 19 17 9"/>'),
  stone: S('<path d="m12 3 8 5.5v7L12 21l-8-5.5v-7Z" fill="currentColor" fill-opacity=".22"/><path d="m4 8.5 8 4.5 8-4.5M12 13v8"/>'),
  metal: S('<path d="M3 15h18v5H3z" fill="currentColor" fill-opacity=".3"/><path d="M5 15 8 8h8l3 7"/><path d="M9 8h6"/>'),
  sulfur: S('<path d="m7 9 3-5 4 3 4 6-2 7H9l-3-6Z" fill="currentColor" fill-opacity=".3"/><circle cx="11" cy="11" r="1"/><circle cx="15" cy="14" r="1.2"/><circle cx="10" cy="16" r=".8"/>'),
  cloth: S('<path d="M3 7c4-3 8 3 12 0l6 4-6 5c-4 3-8-3-12 0Z" fill="currentColor" fill-opacity=".2"/><path d="M3 7v9M21 11v9"/>'),
  scrap: S('<circle cx="12" cy="12" r="3.2" fill="currentColor" fill-opacity=".3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>'),
  berry: S('<circle cx="9" cy="14" r="3" fill="currentColor" fill-opacity=".35"/><circle cx="15.5" cy="15" r="2.6" fill="currentColor" fill-opacity=".35"/><circle cx="13" cy="8.5" r="2.4" fill="currentColor" fill-opacity=".35"/><path d="M13 6c0-2 2-3 4-2"/>'),
  ration: S('<rect x="5" y="4" width="14" height="16" rx="2" fill="currentColor" fill-opacity=".2"/><path d="M5 9h14M9 13h6M9 16h4"/>'),
  jerky: S('<path d="M6 5c4-2 8 1 10 5s1 9-3 9-8-4-9-8 0-5 2-6Z" fill="currentColor" fill-opacity=".3"/><path d="M9 8c2 1 4 4 4 7"/>'),
  canteen: S('<rect x="7" y="5" width="10" height="16" rx="3" fill="currentColor" fill-opacity=".22"/><path d="M9 5V3h6v2M10 3h4"/><path d="M9 10h6"/>'),
  bandage: S('<rect x="2.5" y="8" width="19" height="8" rx="2" fill="currentColor" fill-opacity=".2" transform="rotate(-30 12 12)"/><path d="M9 12h6M12 9v6"/>'),
  medkit: S('<rect x="3" y="6" width="18" height="13" rx="2" fill="currentColor" fill-opacity=".2"/><path d="M9 6V4h6v2M12 10v6M9 13h6"/>'),
  ammo308: S('<path d="M8 21V9l2-6 2 6v12Z" fill="currentColor" fill-opacity=".35"/><path d="M8 15h4"/>'),
  ammo556: S('<path d="M6 20V9l2.5-6L11 9v11Z" fill="currentColor" fill-opacity=".3"/><path d="M13 20V9l2.5-6L18 9v11Z" fill="currentColor" fill-opacity=".3"/>'),
  ammo9: S('<path d="M7 20V10l2-5 2 5v10Z" fill="currentColor" fill-opacity=".3"/><path d="M13 20V10l2-5 2 5v10Z" fill="currentColor" fill-opacity=".3"/>'),
  ammo12g: S('<rect x="6" y="9" width="12" height="11" rx="2" fill="currentColor" fill-opacity=".3"/><path d="M8 9V5h8v4M9 13h6M9 16h6"/>'),
  ammo44: S('<path d="M7 21V10l2.5-7L12 10v11Z" fill="currentColor" fill-opacity=".35"/><path d="M7 16h5"/><path d="M14 21V10l2.5-7L19 10v11Z" fill="currentColor" fill-opacity=".35"/>'),
  fuelcell: S('<rect x="5" y="4" width="14" height="16" rx="2" fill="currentColor" fill-opacity=".22"/><path d="M9 8h6M9 12h6M9 16h3"/><path d="m16 12 3 2-3 2Z" fill="currentColor"/>'),
  hatchet: S('<path d="M6 20 14 8" stroke-width="2"/><path d="M12 4c4-2 7 0 8 3-1 4-5 6-9 5l-2-5Z" fill="currentColor" fill-opacity=".35"/>'),
  pickaxe: S('<path d="M12 21V9" stroke-width="2"/><path d="M3 5c5 4 12 4 18-1-3 7-10 9-18 6" fill="currentColor" fill-opacity=".3"/>'),
};

/** Melee glyphs, keyed by MeleeId: bare hands plus the tools. */
export const MELEE_ICONS: Record<string, string> = {
  bare: S('<path d="M7 21v-5l-2-3a2 2 0 0 1 3-2l2 2V4a2 2 0 1 1 4 0v5l1-1a2 2 0 0 1 3 2v2l1-1a2 2 0 0 1 3 2v3a6 6 0 0 1-6 6Z" fill="currentColor" fill-opacity=".2"/>'),
  rock: ICONS.stone,
  hatchet: ICONS.hatchet,
  pickaxe: ICONS.pickaxe,
};

export const WEAPON_ICON = {
  sniper: S('<path d="M2 12h13l2-2h5v3h-4l-2 2h-4l-1 4h-3l-1-4H2Z" fill="currentColor" fill-opacity=".25"/><path d="M9 10V8h5v2M7 12h2"/><circle cx="16.5" cy="9.5" r="1.3"/>'),
  rifle: S('<path d="M2 10h14l4 1v3h-5l-1 4h-4l-1-4H2Z" fill="currentColor" fill-opacity=".28"/><path d="M7 10V7h6v3M16 11h5"/><path d="M10 14v3"/>'),
  pistol: S('<path d="M3 10h11l3 3h4v3h-7l-2 4H6l1-4H3Z" fill="currentColor" fill-opacity=".28"/><circle cx="9" cy="12" r="2"/><path d="M12 8h4"/>'),
  smg: S('<path d="M2 10h13l2 2h5v3h-5l-2 2H8v4H6v-4H2Z" fill="currentColor" fill-opacity=".26"/><path d="M8 10V7h5v3M14 14v4h2v-4"/>'),
  shotgun: S('<path d="M2 11h15l5 1v3h-6l-2 2H8v3H6v-3H2Z" fill="currentColor" fill-opacity=".26"/><path d="M9 11V8h4v3M15 14h4M12 16v3"/>'),
  dmr: S('<path d="M2 11h14l3 1v3h-5l-2 2H8v3H6v-3H2Z" fill="currentColor" fill-opacity=".26"/><path d="M8 11V8h6v3M11 8V6h4v2M12 16v3"/>'),
  revolver: S('<path d="M3 11h9l2 2h7v3h-7l-2 3H5l2-4H3Z" fill="currentColor" fill-opacity=".28"/><circle cx="9" cy="13" r="3"/><path d="M10 8h4"/>'),
  melee: S('<path d="M6 20 14 8" stroke-width="2"/><path d="M12 4c4-2 7 0 8 3-1 4-5 6-9 5l-2-5Z" fill="currentColor" fill-opacity=".35"/>'),
} as const;

export function iconSvg(id: ItemId): string {
  return ICONS[id] ?? S('<circle cx="12" cy="12" r="8"/>');
}
