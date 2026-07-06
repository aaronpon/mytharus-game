# Building art pipeline (AI-generated isometric sprites)

How Mytharus's painterly building sprites are generated and wired in. Reproducible
end-to-end so we can regenerate or add buildings later with identical results.

## TL;DR

1. Get a **reference** for the building (a procedural render or an existing sprite).
2. Run `scripts/gen-building.py` to have Gemini improve/re-orient it and cut it out.
3. Drop the transparent PNGs into `img/buildings/` as `<model>_sw.png` / `<model>_se.png`.
4. `render.js` draws them via the `BUILDING_SPRITES` map in `_quadHouse`.
5. Bump cache-busts, `cp` to `mytharus-web`, verify, commit. (See the deploy steps
   in the repo memory / DEPLOY notes.)

## 1. The model + auth (the non-obvious part)

- Model: **`gemini-3-pro-image-preview`** in image-to-image mode.
- Key: the Vertex **express-mode** key at `~/.mytharus-gkey` (chmod 600).
- Endpoint MUST be the **Vertex** host:
  `https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3-pro-image-preview:generateContent?key=KEY`
- The Gemini **Developer** API (`generativelanguage.googleapis.com`) is **blocked**
  for this key → `403 API_KEY_SERVICE_BLOCKED`. Don't use it.
- The `gemini-2.x-flash-image*` names **404** on this endpoint; only 3-pro-image-preview
  resolves.

Request body shape:

```json
{"contents":[{"role":"user","parts":[
   {"inlineData":{"mimeType":"image/png","data":"<base64>"}},
   {"text":"<instruction>"}]}],
 "generationConfig":{"responseModalities":["TEXT","IMAGE"]}}
```

The returned image is a base64 `inlineData` part on `candidates[0].content.parts`.

## 2. Getting a reference render

The current in-game (procedural) building can be rendered isolated with the real
renderer by calling `_quadHouse` onto a transparent canvas. A throwaway harness
(`render-preview.html` has a `?building=<model>` mode for the in-world version).
For clean isolated refs we screenshot with `omitBackground:true` and auto-trim to
the alpha bbox. Any decent isometric building image works as a reference, though.

## 3. Generate + cut out

```bash
# improve a reference into a SOUTH-facing sprite (entrance on the left wall)
python3 scripts/gen-building.py --ref /tmp/bld-store.png --name store \
    --prompt "A general goods SHOP: timber storefront, green awning, 'SHOP' sign, barrels."

# derive the EAST-facing variant (entrance moved to the right wall) from the south sprite
python3 scripts/gen-building.py --ref img/buildings/store_sw.png --name store --face east \
    --out-dir img/buildings
```

- `--prompt` is the building-specific bit (materials, sign text, roof). The shared
  house STYLE string (angle, painterly RPG look, white background) is appended
  automatically.
- `--variants N` makes N candidates to choose from.
- Output: `<name>_sw.png` / `<name>_se.png` (cut out) plus `*-raw.png` (keep these!).

### Cutout threshold — READ THIS

The model returns the building on ~pure white. We flood-fill from the borders to
remove it. **Threshold ~34 eats light highlights on dark slate roofs**, leaving
see-through holes that look "white on top". Use **`--thresh 11-14`** for anything
with a dark roof (default is 12). We erode the alpha 1px + tiny blur to kill the
white fringe. Because we keep the `-raw.png`, you can re-cut at a different
threshold without paying for another generation.

Sanity-check a cutout by compositing on magenta and eyeballing for holes:

```python
from PIL import Image
im = Image.open("img/buildings/store_sw.png").convert("RGBA")
bg = Image.new("RGBA", im.size, (255,0,255,255)); bg.alpha_composite(im)
bg.convert("RGB").save("/tmp/check.jpg")
```

## 4. Facing variants (why both)

World buildings are placed `face="sw"` (door on the LEFT/front wall ≈ "south") or
`face="se"` (door on the RIGHT wall ≈ "east"). Mirroring the art flips sign text
backwards, so instead we generate **both orientations** and pick by facing. The
`--face east` flag prepends an instruction that moves the entrance/sign/awning to
the right wall while keeping everything else identical.

## 5. Wiring into the renderer

`js/render.js`:
- `BUILDING_SPRITES[model] = { sw:{img,ready}, se:{img,ready} }`, each loaded from
  `img/buildings/<model>_<sw|se>.png`.
- In `_quadHouse`, pick `spr = BUILDING_SPRITES[model][face]`; if `spr.ready` and the
  building is **not** `enterable`, draw the sprite (scaled to the footprint width,
  base at the front tile) and return; otherwise fall through to the procedural quads.
- The **enterable house** (`world.house`, model `cottage`, flagged `enterable:true`)
  stays procedural — it needs the dollhouse cutaway to reveal the interior. Shops
  open a separate interior scene, so flat exteriors are fine for them.

## Character armour as textured cubes (helmet method — reproducible)

The player is an **animated per-facing procedural voxel**, so you can NOT paste flat
AI images on it (they morph as it turns). Per-direction Gemini calls AND one-shot
turnaround sheets both fail to give clean cube geometry at the game's exact iso angles
(front≠right, a side protrudes). **Solution that works: keep the geometry procedural
(a real cube) and use Gemini only for the flat FACE TILES, then texture-map them.**
This is geometrically perfect from every facing, tier-recolourable, and cheap.

Step by step (as done for the helmet, `js/render.js`):

1. **Reference (optional):** render the existing procedural part isolated to see the
   angle/size — `r._player(cx,cy,z,pl)` with `pl={appearance:DEFAULT_LOOK, helmetTier,
   bodyTier, legsTier, facing, moving:false, animT:0}` on a transparent canvas.
2. **Generate flat FACE TILES with Gemini** (text-to-image, one per cube face):
   front / side / top / back. Prompt each as a *flat straight-on square tile*: "Flat
   STRAIGHT-ON square game texture tile (NO perspective, viewed dead-on), fills the
   entire frame edge to edge, low-poly stylized RPG. Brushed steel with a thin GOLD
   border frame and gold corner rivets." + the per-face bit (front = "a large bold
   dark T-shaped visor slit + a small blue gem"; top = "a small engraved sun emblem";
   back = "a central seam ridge + emblem"; side = "plain steel + a couple of rivets").
   Center-crop to square, resize 128², save `img/char/helm-t{tier}-{face}.png`.
3. **Tier variants** = Gemini image-to-image RECOLOUR of the steel tiles: feed a tile +
   "Recolour the METAL to warm reddish-brown BRONZE / plain dark grey IRON — keep the
   EXACT design, gold trim, rivets, visor and gem, only change the base metal." Gives
   identical design across tiers. (tier 1 bronze, 2 iron, 3 steel.) Script pattern is
   in the git history of `img/char/` (gen-tiers.py in /tmp at the time).
4. **Map onto a real cube** in `_helmetCube(cx,by,z,facing,tier)`:
   - compute the iso cube corners exactly like `box()` (Tt/Rt/Bt/Lt top, B_/R_/L_ base)
     with `s`=footprint scale, `H`=height, `cy=by-15z`. Helmet is tuned to `s=0.36,
     H=10.4` (small + tall, head-sized).
   - `_texQuad(img, tl,tr,br,bl)` affine-maps a square tile onto a face parallelogram
     (image (0,0)→tl, (w,0)→tr, (0,h)→bl; clip to the quad). Texture TOP + the two
     visible side faces.
   - facing 0/2 turn the **front** (visored) tile toward the camera; 1/3 show the
     **back** tile. `HELM_TEX[tier][face]`, gated on `helmTexReady(tier)`.
5. **Gate in `_player`:** `if (helmetTier>0 && helmTexReady(tier)) _helmetCube(...); else`
   fall back to the old procedural head+`_helmet`. So it degrades gracefully while tiles
   load and for tiers without art.
6. Deploy: bump the `?v=` on the tile URLs + render.js/main.js cache-busts, `cp` tiles to
   `mytharus-web/img/char/`, verify, commit.

Reuse for **body/legs**: same recipe — generate face tiles, add a `_bodyCube`/`_legsCube`
that boxes the torso/legs and `_texQuad`s the tiles, gate per tier. Keep the metal +
gold-trim palette identical to the helmet so the suit matches.

## Interiors & furniture (research)

Interiors (`makeInterior` in `world.js`) are **walk-in scenes**, not billboards: the
player moves around inside, so we CANNOT use one baked room image — depth-sorting
against furniture requires per-object sprites. Same constraint as characters.

The room = a tiled **floor** (`T.WOOD`/`T.STONE`) + **wall** props on the two far
edges (`inner:true` tall backdrop walls) + **furniture** props, each on one tile,
drawn procedurally in `render.js` by `p.type`. Furniture types today: table, bed,
stove, chest, counter, chair, armchair, sofa/sofaext, shelf, rug/mat, barrel, crate,
plant, lamp, painting, window.

Feasible AI upgrades, in order of value/effort:

1. **Furniture sprites (BEST, easy).** Generate each item as an isometric object PNG
   on pure white, cut it out (same pipeline), and draw it at its tile like the building
   sprites. Direct analog — just smaller, and one sprite per prop type (optionally a
   couple of variants). Anchor at the tile's bottom-centre and depth-sort by `gx+gy`.
   Prompt each with the shared iso angle + "single small furniture item, pure white
   background". Keep a per-type scale factor.
2. **Seamless floor / wall textures (medium).** Gemini can make tileable wood-plank /
   flagstone / plaster textures, but true edge-seamlessness is unreliable — prompt for
   "seamless tileable texture, top-down" and verify by offsetting the tile 50% and
   checking the seam; may need a manual wrap-fix. The current procedural texel-noise
   floors are decent, so this is optional polish.
3. **Backdrop wall panels.** The far `inner` walls are a good spot for a generated
   wall/paneling sprite (stone, timber, shelves-of-potions for the apothecary) to set
   the mood behind the furniture.

NOT feasible: a single generated room image (breaks walk-around depth), or generated
animation frames (see character note — Gemini can't hold consistency frame to frame).

Recommended first step: generate sprites for the highest-impact props (stove, bed,
table, counter, shelf, chest) and wire a `FURNITURE_SPRITES` map paralleling
`BUILDING_SPRITES` in the interior prop-draw path.

## Multi-direction consistency (turnarounds)

Problem: generating each facing in a SEPARATE Gemini call gives 4 different-looking
objects (a helmet "morphs" as the character turns). A flat cube must look identical
from every angle.

Fix that works — **one-shot turnaround sheet**: ask for ALL views in a SINGLE image
(one generation), e.g. "a horizontal row of 4 evenly-spaced views of the SAME
identical helmet on white — front / 90° / back / 270°; identical shape, trim, crest,
only rotation changes." Because it's one generation the model keeps the design
consistent. Then slice the sheet into per-facing sprites and cut each out.
Tips: demand "evenly spaced, non-overlapping, equal size, no labels" or the crest/
overhangs bleed across slice boundaries; put them on an even grid.

Most robust alternative (true 3D consistency): image→3D via the Tripo 3d-generator
skill, then render the exact facing angles from the GLB — perfectly consistent, but
heavier pipeline. Use turnaround-sheets for 2D sprites, Tripo when you need real 3D.

## 6. Regenerating the whole set

`scripts/gen-building.py` per building, or loop it. Keep the per-building prompts in
one place (see git history of this pipeline / the `JOBS` list used originally):
bank, store (SHOP), armory (ARMS/forge), apothecary (POTIONS), church (Temple, no
cross), cabin, lodge (mossy roof), hut (thatch), cottage.
