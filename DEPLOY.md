# Mytharus — database & deployment

The server is **server-authoritative**: all coins, items, world edits, usernames and the Grand
Exchange live in the database, never the browser. There are two interchangeable database backends,
chosen by one environment variable.

## Backends

| | When | How |
|---|---|---|
| **SQLite** (default) | local dev, tests, single small server | nothing to set up — a file at `server/data/mytharus.db` |
| **PostgreSQL** | multi-node / load-balanced / new-server deploy | set `DATABASE_URL` |

`store.js` picks the backend at boot: if `DATABASE_URL` (or `MYTHARUS_PG`) is set it uses Postgres
(`server/db/pg.js`), otherwise SQLite (`server/db/sqlite.js`). The two expose an identical API, so
nothing else in the code changes. **Supabase is just managed Postgres** — its connection string drops
straight into `DATABASE_URL`.

The schema **auto-migrates on first start** (idempotent `CREATE TABLE IF NOT EXISTS`); you never run
DDL by hand.

## Deploying the full stack (server + client)

The stack is: a Node/Colyseus process (the game **and** the SIWE auth server, started together by
`server/index.js`) behind a web server that serves the static client and reverse-proxies the WS + auth.

### Update an existing server (the normal deploy)
```bash
cd /path/to/mytharus-game
git pull
(cd server && npm install)                 # only if server deps changed
npm install                                 # only if root deps (scripts) changed
sudo systemctl restart mytharus-server       # picks up server/*.js + auth.js (runs from the repo dir)
# client: copy the changed static files to the web docroot and BUMP the ?v= cache-busts (already
# bumped in git) so returning players don't run stale code:
# docroot on this box is /home/james/mytharus-web (see nginx game.jailmine.conf). Don't forget css/style.css!
cp index.html .htaccess /home/james/mytharus-web/
cp js/main.js js/net.js js/config.js /home/james/mytharus-web/js/
cp css/style.css /home/james/mytharus-web/css/
```
Verify: `journalctl -u mytharus-server -n 20` (no boot error), then load the site and hard-refresh.

⚠️ **The token secret** lives at `server/data/secret` (git-ignored, 0600). It is NOT in git — **copy
it to the new server**, or every existing player's saved login is invalidated on cutover.

### Fresh server from scratch
1. **Node 22** + `git clone` the repo. `(cd server && npm install)` and `npm install` (root, for the scripts).
2. **systemd** unit for the Node process (game :2567 + auth :2568):
   ```ini
   [Service]
   User=<user>
   WorkingDirectory=/path/to/mytharus-game/server
   ExecStart=/path/to/node index.js
   Environment=PORT=2567
   Environment=MYTHARUS_ADMINS=0x...           # admin wallet(s) — Bond mint etc.
   Environment=MYTHARUS_ORIGINS=https://your-domain            # SIWE CORS allowlist (defaults to jailmine)
   Environment=MYTHARUS_DOMAINS=your-domain                    # SIWE message domain allowlist
   # Environment=DATABASE_URL=postgres://...   # set to use Postgres instead of SQLite (see above)
   Restart=always
   ```
   Copy `server/data/secret` from the old host (or a fresh one is generated — see the warning above).
3. **Web server** — serve the client from a docroot and proxy the two backends. Apache example
   (this repo's live config), nginx is equivalent:
   ```apache
   # static client
   DocumentRoot /var/www/html          # site root; the game lives under /mytharus
   # never long-cache the game code (see zz-mytharus-cache.conf): Cache-Control no-cache on /var/www/html/mytharus *.js/css/html
   # game WebSocket + HTTP matchmaking (one rule, upgrades to WS)
   ProxyPass        /mytharus-ws/   http://127.0.0.1:2567/  upgrade=websocket
   ProxyPassReverse /mytharus-ws/   http://127.0.0.1:2567/
   # SIWE auth
   ProxyPass        /mytharus-auth/ http://127.0.0.1:2568/
   ProxyPassReverse /mytharus-auth/ http://127.0.0.1:2568/
   ```
   The client points at `wss://<domain>/mytharus-ws` via `js/config.js`, and at `https://<domain>/mytharus-auth`
   (hardcoded `AUTH_BASE` in `js/main.js` — update it if the domain changes). Set `X-Frame-Options: DENY`
   (see `.htaccess`).
4. Copy the client static files into the docroot (`/var/www/html/mytharus`), start the service, done.

## Hosting the frontend on a CDN (Vercel, etc.)

The frontend (`index.html`, `js/`, `css/`, `img/`) is **pure static — no build step**, so it can be
served from any static host/CDN such as Vercel (deploy as "no framework", no build command).

The **backend cannot go on Vercel** — the Colyseus server holds live WebSocket room state, which
Vercel's serverless model can't host. Keep it on a persistent Node host (your VPS, Render, Railway,
Fly…) and have the static frontend connect to it over `wss://`.

Point the frontend at its backend in **`js/config.js`** (the one knob):
```js
window.MYTHARUS_WS = window.MYTHARUS_WS || "wss://your-backend.example.com/mytharus-ws";
```
Then add that origin to the **`connect-src` CSP in `index.html`** (otherwise the browser blocks it),
and set the anti-clickjacking header at your host/CDN (see `.htaccess` for the Apache equivalent).
`net.js` takes the backend URL **only** from `window.MYTHARUS_WS` (this file), else the committed
default — it deliberately ignores any `?ws=` query / localStorage override so a crafted link can't
redirect the socket (and the auth token) to a hostile server. If the backend stays at `jailmine.co.uk`,
no change is needed. For staging vs prod, deploy two copies, each with its own `config.js`.

## Set up Postgres (pick one)

All three produce the same `DATABASE_URL` — the app doesn't care which you used.

### A. Native (no Docker) — what this repo's server runs
```bash
./scripts/db-setup.sh                      # installs/init pg, creates role+db, enables localhost auth
# override the dev password for a real host:
PG_PASS='a-strong-password' ./scripts/db-setup.sh
```
→ `DATABASE_URL=postgres://mytharus:mytharus_local_dev@127.0.0.1:5432/mytharus`

### B. Docker
```bash
docker compose up -d                       # postgres:17 with the same role/db/password
```
→ same `DATABASE_URL` as above.

### C. Supabase cloud (zero ops)
Create a project → **Settings → Database → Connection string (URI)**. Use the **pooler** URI when
running several nodes. It already contains `sslmode=require` (TLS is auto-enabled):
```
DATABASE_URL=postgres://postgres.<ref>:<pw>@<region>.pooler.supabase.com:6543/postgres?sslmode=require
```

## Point the server at Postgres

Set the env var, then restart. For the systemd service add a drop-in (keeps the secret out of git):
```bash
sudo systemctl edit mytharus-server.service
#   [Service]
#   Environment=DATABASE_URL=postgres://mytharus:...@127.0.0.1:5432/mytharus
sudo systemctl restart mytharus-server.service
# confirm which backend booted:
journalctl -u mytharus-server -n 30 | grep -i backend     # store logs "backend=postgres"
```
Or, for local runs, copy `.env.example` → `.env` and export it.

## Migrating an existing (SQLite) server to Postgres

⚠️ Pointing a live server at a **fresh, empty** Postgres makes every player look wiped (the data is
still safe in the old SQLite file, but the server reads the empty DB). So copy the data first:

```bash
# 0. install deps so the script + server have `pg` (run in BOTH the repo root and server/):
npm install && (cd server && npm install)
# 1. stand up Postgres (A/B/C above)
# 2. copy the live SQLite data across (refuses if the target already has accounts; FORCE=1 to upsert)
DATABASE_URL=postgres://mytharus:...@HOST:5432/mytharus \
  node scripts/migrate-sqlite-to-pg.mjs
# 3. set DATABASE_URL on the service and restart (above)
```

## Verifying

```bash
npm test                                   # full suite on SQLite, no DB needed (Postgres tests auto-skip)

# Postgres-backed tests (db/pg.js edge cases + the SQLite->PG migration) — opt-in: the URL must
# contain "test" so a real DB can never be truncated. Run them SEPARATELY (they share the one test DB):
export MYTHARUS_PG_TEST_URL=postgres://mytharus:mytharus_local_dev@127.0.0.1:5432/mytharus_test
node --test server/pg.test.js
node --test server/migrate.test.js

# quick ad-hoc parity check (script, not a test file):
DATABASE_URL=postgres://mytharus:mytharus_local_dev@127.0.0.1:5432/mytharus_test npm run pg:smoke
```

`server/withexchange.test.js` (SQLite) runs in the default `npm test` and covers the transactional
read-modify-write primitive incl. the concurrent-no-lost-update case.

## Scaling status — what Postgres gets you, what's left

Moving to Postgres is the **foundation** for horizontal scaling: every node shares one source of
truth for accounts, world, marketplace and the Grand Exchange, so player balances/items are
consistent no matter which node a request lands on.

- ✅ **Accounts / world / usernames / bond audit** — shared + consistent across nodes via Postgres.
- ✅ **Grand Exchange order book — now lives in Postgres** (not just in RAM): durable across
  restarts and readable as the single source of truth. On one node it is authoritative today.
- ⏳ **Still single-node-authoritative** (next steps for true multi-node — wiring, not schema):
  - **GE multi-node safety** — the matching engine still mutates an in-process copy and debounce-saves.
    The transactional, row-locked primitive `store.withExchange()` is already built + tested (it does
    `SELECT … FOR UPDATE` on the exchange row so concurrent ops on any node serialise — fine, the GE
    is *not* high-frequency). The remaining work is routing the place/cancel/collect handlers through
    it and reconciling the in-memory account cache, so two nodes can't double-match.
  - the in-memory `MARKET` and `ONLINE` maps in `index.js` (legacy marketplace + presence) —
    move reads/writes to Postgres like the GE, or front them with Redis;
  - **Colyseus presence/matchmaking** — use `RedisPresence` + a shared driver so rooms are visible
    across nodes, and put the load balancer in **sticky-session** mode for the WebSocket.

Until those are done, run **one** game node against Postgres (durable + new-server-ready). The DB
layer — the hard part — is done; the rest is wiring on top of it.
