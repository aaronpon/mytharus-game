# Mytharus

A grid-based isometric farming / life-sim, in a bright **voxel-cube** art style
(stacked-cube trees, blocky characters, visible tile grid) inspired by Stardew
Valley's loop and a clean low-poly voxel look.

Pure browser game — **no build step, no dependencies, no art assets**. Every
tile, tree, rock and character is drawn procedurally with the Canvas 2D API as
shaded isometric voxels (top / left / right faces).

## Play

Serve the folder over HTTP (ES modules don't load from `file://`):

```bash
cd mytharus-game
python3 -m http.server 8080
# open http://localhost:8080
```

## Controls

| Input            | Action                                  |
| ---------------- | --------------------------------------- |
| **WASD**         | Move (screen-aligned across the grid)   |
| **1–6 / scroll** | Select tool                             |
| **Left-click**   | Use selected tool on the highlighted tile |
| **Right-click**  | Cycle seed type                         |
| **E**            | Interact (sell at bin / harvest)        |
| **B**            | Buy a seed (next to the shipping bin)   |
| **Space / Z**    | Sleep (next to the bed) → advance a day  |

## Loop

1. **Hoe** grass into tilled soil → **plant** seeds → **water** daily.
2. Crops advance a growth stage each day they were watered.
3. **Harvest** ripe crops with the hand; **chop** trees (axe) and **mine** rocks (pick).
4. Sell produce at the **shipping bin** for cash; buy more seeds.
5. **Sleep** at the bed to roll to the next morning and grow your crops.
6. A real-time **day/night cycle** tints the world from dawn to night.

## Project layout

```
index.html        # canvas + HUD + title screen
css/style.css     # UI / HUD styling
js/noise.js       # deterministic hash + fractal value noise
js/world.js       # map generation, tiles, crops, props, day simulation
js/iso.js         # isometric projection + camera
js/render.js      # voxel-cube renderer (the art)
js/main.js        # input, game loop, inventory, economy, time
```

## Tech

Vanilla JavaScript ES modules + Canvas 2D. Runs in any modern browser.

## Multiplayer server & database

The optional multiplayer/economy server lives in `server/` (Node + Colyseus, server-authoritative).
It persists to **SQLite by default** (zero setup) or **PostgreSQL** when `DATABASE_URL` is set — the
latter for multi-node / load-balanced / new-server deploys (Supabase drops in as the connection
string). Setup, the SQLite→Postgres migration, and scaling notes are in **[DEPLOY.md](DEPLOY.md)**.
