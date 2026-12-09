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

Kilo Valley is one persistent map. The forward operating base is home; the other monuments host
the activities:

| Monument | Activity |
| --- | --- |
| Forward Operating Base | Foothold — build a camp, survive the siege |
| Checkpoint | Conquest — capture and hold flags A / B / C |
| Outpost Kilo | Raid — take the garrison and the fuel cell |
| Village Depot | Scavenge — loot, stash and hard-to-see hostiles |
| Ridge Relay | Defense — hold the relay against escalating waves |

- **Start:** .44 Magnum, bare hands, 18 rounds. There is no deploy screen, no mission select
  and no loadout choice: the menu drops you straight into the world.
- **Scavenging:** weapons, ammo and equipment come from enemy drops, caches and the world.
  A pickup goes into the bag; the six-slot quick bar is assigned from the inventory panel.
- **Threat:** dormant garrisons wake per monument, and a 60 m radar plus compass notches show
  nearby hostiles. `M` opens the full monument map with every activity, flag and hostile.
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

- **Procedural world** — a seeded heightfield with a mountain ring, ridges, dry wash, mesas and
  the monument landmarks, a dynamic sky, and a day/night mood.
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
- **Performance** — instanced vegetation, merged static geometry, per-monument enemy
  activation, distance culling and a capped pixel ratio.

## Hosting

`.github/workflows/pages.yml` builds the game and deploys `dist/` to GitHub Pages on `master`.
The Vite base is relative, so the build also runs from any sub-path or a zip on itch.io.
