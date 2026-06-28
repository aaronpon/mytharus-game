// Shared headless login for the e2e suite.
//
// The game migrated to wallet / SIWE auth ("Connect Wallet") — there is no more
// #username/#password form, so the old `page.fill("#username", ...)` login in every
// e2e script is dead. A headless browser can't sign with a real wallet, so instead we
// mint a valid signed session token (the SAME HMAC secret the live server verifies with,
// via server/token.js) and drop it into localStorage as a "remembered session" — exactly
// what main.js reads on load to skip straight to the lobby. The server stays authoritative;
// this only proves account identity the way a real signed-in client would.
import { sign } from "../server/token.js";

const AUTH_STORE = "mytharus_auth"; // must match main.js

// Inject the remembered session and (re)enter the lobby. Call AFTER page.goto(...).
// Returns 1 if the dashboard/lobby showed, 0 otherwise (so callers can assert on it).
export async function gameLogin(page, name = "e2esmoke") {
  const token = sign(name);
  await page.evaluate(({ store, token, name }) => {
    try { localStorage.setItem(store, JSON.stringify({ token, name })); } catch { /* private mode */ }
  }, { store: AUTH_STORE, token, name });
  await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 });
  return page.waitForSelector("#dashboard", { timeout: 15000, state: "visible" }).then(() => 1).catch(() => 0);
}

// Convenience: log in AND click Play Now to land in the game world.
export async function enterGame(page, name = "e2esmoke") {
  const ok = await gameLogin(page, name);
  if (ok) await page.click("#dash-play").catch(() => {});
  return ok;
}
