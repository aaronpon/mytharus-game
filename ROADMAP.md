# Mytharus — Roadmap

A grid-based isometric farming/life-sim in a bright voxel-cube style.
Status legend: ✅ done · 🔜 next · 🧭 planned · 💭 idea

## ✅ Done (prototype)
- Isometric voxel renderer (Canvas 2D, no engine, no assets) with warm/cool
  cube lighting, silhouette outlines, grass tufts & flowers, water shorelines
  + shimmer
- Procedural world (grass/water/sand/dirt, forests, rocks, berry bushes)
- Grid-locked movement; **tap-to-walk** + tap-to-use on mobile, pinch zoom,
  on-screen controls
- Farming loop: hoe → plant → water → grow (daily) → harvest → sell
- Tools w/ swing animation; chop/mine with particle chips & prop shake
- Inventory panel; shipping bin (buy/sell); bed (sleep → next day)
- Real-time day/night cycle

## 🔜 Next (short term)
1. **Persistence** — save/load to localStorage (world edits, crops, inventory,
   time). Auto-save on sleep. *(highest value: nothing is lost on refresh)*
2. **Art polish pass 2** — tree/character variants, animated water edges,
   contact AO, nicer crop sprites per type, season tints.
3. **Energy/stamina** — actions cost energy; sleeping restores it; faints at 0.
   Gives the day a shape and makes sleep meaningful.
4. **Sound** — lightweight WebAudio SFX (chop, plant, water, coins) + ambient
   day/night loop. Still zero external assets (synth in code).
5. **Better tools / upgrades** — watering can that covers 3×3, axe tiers,
   stamina-efficient tools bought with cash.

## 🧭 Planned (medium term)
6. **Buildings & placement** — spend wood/stone to place fences, paths, chests,
   sheds, a house. Grid-snapped placement mode.
7. **NPCs & a village** — a few villagers with simple schedules and dialogue;
   the shop becomes a building; relationships/gifting.
8. **Seasons & calendar** — 4 seasons affecting crops, plus weather (rain
   auto-waters; storms).
9. **Fishing** — the plank docks from the reference; tap water to fish with a
   timing mini-game.
10. **Animals** — chickens/cows in a coop/barn producing eggs/milk to sell.

## 💭 Ideas (long term)
- Mining/caves layer, combat with simple voxel mobs
- Quests / objectives & money goals; tech/skill progression
- Multiplayer co-op (shared farm over WebSocket)
- World/map expansion, biomes, procyon-style town hub
- Mobile PWA install + offline play

## Tech notes
- Keep it asset-free and buildless as long as it stays clean; revisit a sprite
  atlas only if procedural draw cost becomes a bottleneck.
- Likely refactor soon: split `main.js` into input / sim / ui modules; move the
  particle/effect system into its own file; add a tiny ECS-ish entity list for
  NPCs/animals.
