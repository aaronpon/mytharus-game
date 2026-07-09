// Persistent store for the server-authoritative economy + world — BACKEND DISPATCHER.
//
// Picks a backend by environment (one-line swap, no call-site changes — the API is identical):
//   • DATABASE_URL (or MYTHARUS_PG) set  -> PostgreSQL (./db/pg.js)   — for multi-node / new-server deploys
//   • otherwise                          -> SQLite     (./db/sqlite.js) — zero-setup local dev + the test suite
//
// Postgres is dynamically imported ONLY when selected, so the default (SQLite/test) path never needs
// the `pg` package present. The public API is async; callers MUST await + serialise per-account
// read-modify-write (see withAccountLock in index.js) so concurrent ops can't dupe items / double-spend.
const usePg = !!(process.env.DATABASE_URL || process.env.MYTHARUS_PG);
const backend = usePg ? await import("./db/pg.js") : await import("./db/sqlite.js");

export const backendName = usePg ? "postgres" : "sqlite";

export const getAccount      = (...a) => backend.getAccount(...a);
export const saveAccount     = (...a) => backend.saveAccount(...a);
export const topAccounts     = (...a) => backend.topAccounts(...a);
export const loadWorld       = (...a) => backend.loadWorld(...a);
export const saveWorld       = (...a) => backend.saveWorld(...a);
export const loadMarket      = (...a) => backend.loadMarket(...a);
export const saveMarket      = (...a) => backend.saveMarket(...a);
export const loadExchange    = (...a) => backend.loadExchange(...a);
export const saveExchange    = (...a) => backend.saveExchange(...a);
export const withExchange    = (...a) => backend.withExchange(...a);
export const withSettleLock  = (...a) => backend.withSettleLock(...a);
export const migrateExchangeToGlobal = (...a) => (backend.migrateExchangeToGlobal ? backend.migrateExchangeToGlobal(...a) : 0);
export const acquireWorldSession    = (...a) => backend.acquireWorldSession(...a);
export const heartbeatWorldSessions = (...a) => backend.heartbeatWorldSessions(...a);
export const releaseWorldSession    = (...a) => backend.releaseWorldSession(...a);
export const getWorldSession        = (...a) => backend.getWorldSession(...a);
export const queueCredit            = (...a) => backend.queueCredit(...a);
export const drainCredits           = (...a) => backend.drainCredits(...a);
export const takeStaleCredits       = (...a) => backend.takeStaleCredits(...a);
export const logBondMint     = (...a) => backend.logBondMint(...a);
export const bondMintedSince = (...a) => backend.bondMintedSince(...a);
export const listBondMints   = (...a) => backend.listBondMints(...a);
// sync on SQLite (callers rely on this), async on Postgres — pass-through preserves each backend's shape
export const usernameOwner   = (...a) => backend.usernameOwner(...a);
export const setUsername     = (...a) => backend.setUsername(...a);
export const resetForLaunch  = (...a) => backend.resetForLaunch(...a);
export const _reset          = (...a) => backend._reset(...a);
export const close           = (...a) => (backend.close ? backend.close(...a) : Promise.resolve());
