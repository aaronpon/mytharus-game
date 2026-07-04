// Per-deployment runtime config — plain classic script, NO build step, loaded before main.js.
//
// This is the ONE knob to point the frontend at its Mytharus multiplayer/economy backend (the
// Colyseus server). Hosting the static frontend on a CDN such as Vercel? Set wsEndpoint to your
// backend's wss:// URL — and add that same origin to the connect-src CSP in index.html, or the
// browser will block the connection.
//
// Leave it as-is to use the production server. For staging vs prod on the same files, deploy two
// copies (each with its own value here). SECURITY: net.js takes the backend URL ONLY from here —
// it ignores any ?ws= query / localStorage override, so a crafted link can't redirect the socket
// (and the auth token) to a hostile server.
// Endpoints follow the SERVING origin (mytharus.com is canonical; the legacy domain still works) —
// still not attacker-steerable: location.host is set by the page's own origin, never a query param.
(function () {
  var host = (typeof location !== "undefined" && /^(mytharus\.com|www\.mytharus\.com|game\.jailmine\.co\.uk|localhost(:\d+)?)$/.test(location.host)) ? location.host : "mytharus.com";
  window.MYTHARUS_WS = window.MYTHARUS_WS || "wss://" + host + "/mytharus-ws";
  // Worlds: every entry shares the same accounts (Postgres) but runs its own rooms, market and
  // Grand Exchange. net.js accepts ONLY endpoints from this list (anti token-exfil).
  window.MYTHARUS_WORLDS = window.MYTHARUS_WORLDS || [
    { id: "1", name: "World 1", ws: "wss://" + host + "/mytharus-ws" },
    { id: "2", name: "World 2", ws: "wss://" + host + "/mytharus-ws2" },
  ];
  window.MYTHARUS_AUTH = window.MYTHARUS_AUTH || "https://" + host + "/mytharus-auth";
})();
