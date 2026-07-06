# Research: giving Mytharus a proper 3D (walking) character

Goal: replace the blocky 2D-canvas voxel character with a smooth 3D-looking animated
model, WITHOUT throwing away the working 2D isometric engine (render.js, ~2800 lines,
and all the buildings/furniture/tiles that render in it).

## The three paths

### A. Pre-baked 3D → sprite frames  ★ recommended
Render a real rigged 3D model from the game's exact iso angle, in each direction × each
walk frame, bake to a sprite sheet, and play those frames in the 2D canvas with
`drawImage` (like we already do for buildings/furniture). This is how classic iso games
(Diablo 1/2, RuneScape-classic, Warcraft) did 3D-looking characters on a 2D engine.

- **Pros:** keeps our 2D engine and all existing art; looks smooth/3D; mobile-cheap
  (just blitting frames); perfectly consistent (rendered from real geometry — the same
  reason the textured-cube helmet is consistent, but from a full model); depth-sorts with
  everything else exactly as the voxel does today.
- **Cons:** fixed camera angle (no free rotate); sprite-sheet memory; **gear/armour
  variants** need either per-variant bakes or a layered-sprite system.
- **Effort:** medium. **Risk:** low.

Pipeline:
1. Get a rigged character with a walk (and idle/attack) animation — see "getting a model".
2. Headless-render it in Three.js at our iso camera (OrthographicCamera, same az/el as the
   game) — we ALREADY have a headless Three.js + playwright setup from the proto3d work.
   Play the walk clip; capture e.g. 8 frames × 4 facings (or 8 facings) → PNGs.
3. Auto-cut (white/transparent) and pack into `img/char/walk-<dir>-<frame>.png` (or an
   atlas). Add a `_player3d` path in render.js that picks the frame from `facing` +
   `animT` and `drawImage`s it where the voxel is drawn now.
4. Same cache-bust + mytharus-web deploy flow as everything else.

### B. Full Three.js engine
Switch the whole game to render in 3D (extend the proto3d prototype to the real game).
- **Pros:** true 3D, free camera, best fidelity.
- **Cons:** a near-total renderer rewrite — every building, tile, prop, UI overlay and the
  depth system would need 3D equivalents; months of work; high regression risk on a live
  game. Not worth it just for the character.

### C. Three.js overlay for the character only
Composite a small WebGL canvas per player over the 2D scene.
- **Cons:** depth-sorting the 3D character against 2D props (walk behind a building/tree)
  is painful; two render pipelines to keep in sync. Not recommended.

## Getting a rigged model (for path A)

- **Tripo (our `threejs-3d-generator` skill)** — text/image → a rigged GLB, and it can
  retarget preset animations (walk/run/attack). Feed it a Gemini character concept
  (image→3D gives the most control) → export GLB with a walk clip. Fits our AI pipeline.
- **Mixamo (Adobe, free)** — pick a stylized character + "Walking" animation, download
  GLB/FBX. Fastest path to a known-good rig; great for a first prototype.
- **Low-poly asset packs** (Synty, Quaternius/free) + a Mixamo walk.

Recommended first step: a **base body** walk sprite (no gear) baked from a Mixamo or Tripo
model, wired into render.js behind a flag, to prove the look in-engine. Then decide gear.

## Gear / armour with baked sprites (the real question)

Our characters change helmet/body/legs per tier. Options, cheapest→richest:
1. **Base body only 3D-baked**, keep drawing gear as our current textured cubes on top,
   anchored to the baked body's head/torso per frame. (Messy but no per-gear bakes.)
2. **Bake a few full "sets"** (e.g., unarmoured, bronze, iron, steel full-suit) — a handful
   of sprite sheets, pick by highest-tier worn. Simple, looks best, limited mix-and-match.
3. **Layered baked parts** (base + each armour piece baked separately, composited per
   frame) — full mix-and-match, most work/most sheets.
Recommend starting with (2): bake a full suit per tier — matches how tiers already work.

## Recommendation
Do **A + Mixamo/Tripo**, start with a base walk cycle baked to sprites to validate the look
and the pipeline (we have the headless Three.js renderer already), then bake per-tier full
suits (option 2 above). Keep the 2D engine. This gets the "3D walking model" the game wants
at a fraction of the cost/risk of a full 3D rewrite.
