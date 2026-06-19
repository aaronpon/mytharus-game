# Tests

No test framework — uses Node's built-in runner (`node:test`). No browser needed:
the game is booted under a tiny DOM/Canvas mock (`tests/helpers/dom.js`).

## Run

```bash
npm test            # client + game-logic tests (from repo root)
cd server && npm test   # multiplayer server (boots a Colyseus room in-process)
```

## Coverage

| File | What it checks |
| --- | --- |
| `tests/noise.test.js` | hash/RNG range + determinism, value-noise continuity, fbm bounds |
| `tests/iso.test.js` | grid↔world round-trip, camera screen/world inversion, follow |
| `tests/world.test.js` | map generation balance, collision (water/tree/rock/shop/house), full crop cycle, chop/mine loot, interior room |
| `tests/game.test.js` | boots the real game: username gate, grid + diagonal movement, tap-to-walk, house enter/exit, backpack, wolves spawn, economy, frame churn with no errors |
| `server/index.test.js` | two clients see each other, movement + chat sync, leave removes player |

The game test relies on the `window.__mytharus` debug handle exposed by `js/main.js`.
