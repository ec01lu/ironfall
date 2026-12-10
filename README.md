# Ironfall

A browser-based, single-player open-world survival FPS. One seeded open world, monuments
instead of missions and no extraction: you drop with a revolver, bare hands and a handful of
rounds, then scavenge, fight and build your kit from what the world and its garrisons carry.
Three.js + TypeScript + Vite, with every asset generated at runtime.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. Production build: `npm run build && npm run preview`.

## The open world

One persistent seeded island, about 4.8 km across, with 17 monuments. The forward operating base
is home; five monuments host the activities:

| Monument | Activity |
| --- | --- |
| Forward Operating Base | Foothold — build a camp, survive the siege |
| Checkpoint | Conquest — capture and hold flags A / B / C |
| Outpost Kilo | Raid — take the garrison and the fuel cell |
| Village Depot | Scavenge — loot, stash and hard-to-see hostiles |
| Ridge Relay | Defense — hold the relay against escalating waves |

Twelve more - lighthouse, gas station, supermarket, junkyard, mining outpost, satellite dish,
warehouse, harbor, airfield, power plant, water treatment and military tunnel - are scavenge and
garrison sites, discovered by walking the island. Terrain streams in 128 m chunks with four LOD
levels; monuments, garrisons and resources stream by distance around the player.

- **Start:** .44 Magnum, bare hands, 18 rounds. There is no deploy screen, no mission select
  and no loadout choice: the menu drops you straight into the world.
- **Scavenging:** weapons, ammo and equipment come from enemy drops, caches and the world.
  A pickup goes into the bag; the six-slot quick bar is assigned from the inventory panel.
- **Threat:** dormant garrisons wake per monument, and a 60 m radar plus compass notches show
  nearby hostiles. `M` opens the full island map with every monument, activity, flag and hostile.
- **Day and night** run on one continuous cycle (sunrise 0.25, noon 0.5, sunset 0.75) driving the
  sun, moon, sky, fog and exposure; the flashlight matters at night.
- **Survival:** hunger, thirst, crafting, building, vehicles, an AI squad, downed/revive and
  suppression are all in the same session.
- **Threat level** scales enemy HP, damage, accuracy and fire rate as monuments fall.

## Controls

| Key | Action |
| --- | --- |
| `W A S D` | Move |
| `Shift` | Sprint / hold breath while scoped |
| `Space` | Jump — hold to auto-hop on every landing |
| `Ctrl` | Crouch / slide |
| `LMB` | Shoot / swing / place building |
| `RMB` | Aim down sights |
| `R` | Reload |
| `1`–`6` | Quick-bar slots (assign them in the inventory) |
| Wheel | Cycle the quick bar; zoom while scoped |
| `X` | Cycle melee tool (bare hands, then any crafted) |
| `Z` | Cycle sniper zero 100–500 m |
| `Q` | Laser rangefinder |
| `E` | Interact / loot / drink / install / enter-exit vehicle |
| `Tab` | Inventory |
| `C` | Crafting |
| `B` | Build menu (`1`–`8` select, `LMB` place) |
| `F` | Weapon light |
| `G` / `H` | Squad: follow me / hold position |
| `M` | Monument map |
| `P` | Save |
| `Esc` | Pause / release mouse |

## What is in the build

- **Procedural world** — a seeded island heightfield with a coastline, inland lakes, mountain
  highlands, a road corridor, ten biomes (coast, sand, scrub, forest, autumn, rock, tundra,
  badlands, marsh, ash) and the monument landmarks, a dynamic sky, and a day/night cycle.
- **Combat** — hitscan rifles/SMG/shotgun/revolver, projectile sniper with travel, drop,
  wind drift and zeroing; headshots with a quiet synthesized crunch, falloff, recoil, spread,
  muzzle flash, tracers, shell casings, hitmarkers and kill feed. Near misses suppress:
  incoming fire sways your aim, and your fire cuts the accuracy of hostiles it passes close to.
  Detailed procedural weapon models with aligned iron sights, red dots and magnified optics,
  plus a stable low-FPS recoil spring.
- **Enemies** — grunt, marksman and heavy insurgents with cover, flanking, suppression
  reactions, garrison objectives and dormant per-monument groups.
- **Squad** — AI teammates that follow, hold, engage, get downed and can be revived.
- **Survival and building** — bare-hands gathering, crafting, foundations, walls, campfires,
  sleeping bags, sandbag barricades, a workbench, drivable vehicles, hunger/thirst and
  downed/revive.
- **Performance** — streamed terrain chunks merged per LOD (8 terrain draw calls), instanced and
  pooled props, merged static geometry, per-monument enemy activation, distance culling and a
  capped pixel ratio. A headless run measures ~117 draw calls and ~242k triangles at spawn,
  against 384 calls and 426k triangles for the old single valley.

## Hosting

`.github/workflows/pages.yml` builds the game and deploys `dist/` to GitHub Pages on `master`.
The Vite base is relative, so the build also runs from any sub-path or a zip on itch.io.
