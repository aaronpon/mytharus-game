// Social test — who's-online (cross-realm), friends list, and direct messages routed
// between players on DIFFERENT maps via the shared ONLINE registry.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { Client } from "colyseus.js";

process.env.MYTHARUS_DB = "/tmp/mytharus-social-test.db";
process.env.MYTHARUS_TOKEN_SECRET = "test-secret";
process.env.MYTHARUS_NO_MOBS = "1";
const { createServer } = await import("./index.js");
const { sign } = await import("./token.js");

const PORT = 2609, URL = `ws://localhost:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let gs;
before(async () => { gs = createServer(); await gs.listen(PORT); });
after(async () => { await gs.gracefullyShutdown(false); });

test("online list, friends, and cross-realm DMs", async () => {
  const a = await new Client(URL).joinOrCreate("mytharus", { name: "Alice", token: sign("Alice"), map: "1_1" });
  const b = await new Client(URL).joinOrCreate("mytharus", { name: "Bob", token: sign("Bob"), map: "1_0" });
  a.send("set_username", { name: "Alice" }); b.send("set_username", { name: "Bob" }); await wait(180); // wallet accounts pick a display name; tests set it so the join name shows
  let aOnline = [], aFriends = [], bDm = null, aDm = null;
  a.onMessage("online", (m) => { aOnline = m.names; });
  a.onMessage("friends", (m) => { aFriends = m.list; });
  a.onMessage("dm", (m) => { aDm = m; });
  b.onMessage("dm", (m) => { bDm = m; });
  await wait(400);

  a.send("online", {}); await wait(200);
  assert.ok(aOnline.includes("Alice") && aOnline.includes("Bob"), "online list spans realms");

  a.send("friend", { op: "add", name: "Bob" }); await wait(200);
  assert.equal(aFriends.length, 1); assert.equal(aFriends[0].name, "Bob");
  assert.equal(aFriends[0].online, true, "friend shown as online");

  a.send("dm", { to: "Bob", text: "hi from the town" }); await wait(250);
  assert.ok(bDm && bDm.from === "Alice" && bDm.text === "hi from the town", "Bob received the DM across realms");
  assert.ok(aDm && aDm.self, "sender got the echo");

  a.send("friend", { op: "remove", name: "Bob" }); await wait(200);
  assert.equal(aFriends.length, 0, "friend removed");
  await a.leave(); await b.leave();
});
