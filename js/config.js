// Per-deployment runtime config — plain classic script, NO build step, loaded before main.js.
//
// This is the ONE knob to point the frontend at its Mytharus multiplayer/economy backend (the
// Colyseus server). Hosting the static frontend on a CDN such as Vercel? Set wsEndpoint to your
// backend's wss:// URL — and add that same origin to the connect-src CSP in index.html, or the
// browser will block the connection.
//
// Leave it as-is to use the production server. For staging vs prod on the same files, deploy two
// copies (each with its own value here), or override at runtime with ?ws=<url> / localStorage.
// Resolution order in net.js: window.MYTHARUS_WS > ?ws= query > localStorage "mytharus_ws" > default.
window.MYTHARUS_WS = window.MYTHARUS_WS || "wss://jailmine.co.uk/mytharus-ws";
