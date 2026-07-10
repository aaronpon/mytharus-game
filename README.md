<div align="center">

<a href="https://mytharus.com"><img src="img/ui/og.jpg" alt="The town square of Mytharus, seen in game" width="100%"></a>

# Mytharus

**A free multiplayer RPG that runs entirely in your browser.**<br>
Farm, fish, mine and fight your way up, then trade it all on a player-run Grand Exchange.

[![Play now](https://img.shields.io/badge/Play_now-mytharus.com-d9a441?style=for-the-badge&labelColor=2b2620)](https://mytharus.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-5fae54?style=for-the-badge&labelColor=2b2620)](LICENSE)
![No build step](https://img.shields.io/badge/Client-no_build_step-4a6bd0?style=for-the-badge&labelColor=2b2620)

[Player guide](https://mytharus.com/docs/) · [Bestiary](https://mytharus.com/bestiary/) · [Run it yourself](#run-it-yourself) · [Deploy](DEPLOY.md)

</div>

---

You start with empty pockets in a quiet valley and build your fortune however you like: work the land, fish the rivers, dig the mines, or take your sword into the wilderness. Everyone shares the same persistent world, and every coin, item and level is saved on the server.

## What you can do

<table>
  <tr>
    <td align="center" width="33%"><img src="img/skills/farming.png" width="72" alt=""><br><b>Farm</b><br>Till, plant and harvest 18 crops, from turnips to sunflowers.</td>
    <td align="center" width="33%"><img src="img/skills/fishing.png" width="72" alt=""><br><b>Fish and cook</b><br>Cast off the docks, then cook the catch to stay alive in a fight.</td>
    <td align="center" width="33%"><img src="img/skills/mining.png" width="72" alt=""><br><b>Mine and chop</b><br>Dig coal, iron and gold, and fell pines with better and better tools.</td>
  </tr>
  <tr>
    <td align="center"><img src="img/skills/combat.png" width="72" alt=""><br><b>Fight</b><br>Take on wolves, golems, dragons and two bosses, or other players in the Wilderness.</td>
    <td align="center"><img src="img/skills/prayer.png" width="72" alt=""><br><b>Pray</b><br>Bury bones to train, then call on seven prayers in battle.</td>
    <td align="center"><img src="img/ui/coins-heap.png" width="72" alt=""><br><b>Trade</b><br>Post buy and sell offers and let the Grand Exchange match them.</td>
  </tr>
</table>

## The world

Four lands stretch out from the town, and each gets more dangerous the deeper you go.

| | Land | What waits there |
|:---:|---|---|
| <img src="img/mobs/treant.png" width="48" alt=""> | **Greenwood** (east) | Grass, forest and the gentlest start |
| <img src="img/mobs/wolf.png" width="48" alt=""> | **Frostpeak** (west) | Frozen wastes, yeti packs and frost golems |
| <img src="img/mobs/pharaoh.png" width="48" alt=""> | **Dunes** (south) | Scorching sand and a tomb guarded by the Pharaoh |
| <img src="img/mobs/dragon.png" width="48" alt=""> | **Wilderness** (north) | Lawless PvP land, ending in a fiery pit of dragons |

## Controls

| Input | Action |
|---|---|
| <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> | Move |
| Click | Use a tool, gather, or attack |
| <kbd>1</kbd> – <kbd>6</kbd> | Pick a tool |
| <kbd>E</kbd> | Interact |
| <kbd>Space</kbd> | Sleep, when next to a bed |
| <kbd>I</kbd> <kbd>K</kbd> <kbd>J</kbd> <kbd>P</kbd> | Inventory, skills, quests, prayers |
| <kbd>M</kbd> <kbd>G</kbd> <kbd>F</kbd> <kbd>L</kbd> | Market, bestiary, friends, leaderboard |
| Scroll | Zoom |
| <kbd>Enter</kbd> | Chat |

**On mobile:** tap to walk, tap a nearby tile to use your tool, and pinch to zoom.

## Run it yourself

You need **Node.js 22.5 or newer**, [**Caddy**](https://caddyserver.com/docs/install), and a browser with an Ethereum wallet such as MetaMask. Signing in is a free signature and costs no gas.

**1. Get the code**

```bash
git clone https://github.com/aaronpon/mytharus-game.git
cd mytharus-game
npm install
(cd server && npm install)
```

**2. Start the game server**

```bash
cd server
MYTHARUS_DB=./data/mytharus.db npm start
```

<details>
<summary>On Windows PowerShell</summary>

```powershell
cd server
$env:MYTHARUS_DB = "./data/mytharus.db"
npm start
```

</details>

**3. Serve the client**, in a second terminal at the root of the repo

```bash
caddy run --config Caddyfile.dev
```

Open **http://localhost:8080** and connect your wallet. Your progress is saved in a local SQLite file, so there's no database to set up.

> [`.env.example`](.env.example) lists the main settings.

### Tests

```bash
cd server
npm test
```

## How it works

```mermaid
flowchart LR
  B["Browser client<br/>Canvas 2D, plain JavaScript"] -- "WebSocket" --> G["Game server<br/>Node.js + Colyseus"]
  B -- "wallet sign-in" --> A["Auth server<br/>Sign-In with Ethereum"]
  A --> D[("SQLite or PostgreSQL")]
  G --> D
```

- **The server decides everything.** The browser sends what a player wants to do. The server checks it and owns the coins, items and combat.
- **The client is plain JavaScript.** There's no framework, bundler or build step.
- **Storage is your choice.** SQLite works out of the box, and setting `DATABASE_URL` switches to PostgreSQL.

| Folder | What's inside |
|---|---|
| `js/` | Game client: rendering, world, input and networking |
| `server/` | Game server, sign-in, economy, and their tests |
| `css/`, `img/` | Interface styles and art |
| `contracts/` | Solidity contracts and deploy scripts |
| `docs/` | Player guide and design notes |
| `e2e/` | Browser test scripts |
| `scripts/`, `tools/`, `ops/` | Database setup, art tools and backups |

To host your own world, see **[DEPLOY.md](DEPLOY.md)**.

## Contributing

Bug reports and pull requests are welcome. For anything big, [open an issue](https://github.com/aaronpon/mytharus-game/issues) first so we can talk it through. Before you send a change, run the server tests and check that it doesn't add any new failures.

## License

[MIT](LICENSE) © 2026 Mytharus

The [Colyseus](https://colyseus.io) client (MIT) and the [Cinzel](https://fonts.google.com/specimen/Cinzel) typeface (SIL Open Font License) are bundled under their own licenses.
