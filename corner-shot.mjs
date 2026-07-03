// Dev-only: zoomed corner/detail crops of render-preview.html for inspecting wall joins.
// Usage: node corner-shot.mjs <kind> <zoom>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createServer } = await import("node:http");
const { readFile } = await import("node:fs/promises");
const { extname, join } = await import("node:path");

const MIME = { ".html": "text/html", ".js": "text/javascript" };
const srv = createServer(async (req, res) => {
  try {
    const body = await readFile(join("/home/james/mytharus-game", req.url.split("?")[0]));
    res.writeHead(200, { "Content-Type": MIME[extname(req.url.split("?")[0])] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;

const kind = process.argv[2] || "house", zoom = process.argv[3] || "3.2";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
await page.goto(`http://127.0.0.1:${port}/render-preview.html?kind=${kind}&zoom=${zoom}`);
await page.waitForFunction("window.__ok || window.__err");
const err = await page.evaluate("window.__err || null");
if (err) console.error(`draw error:\n${err}`);
// four corner crops around the room (room is centered in the 1280x840 viewport)
const crops = { far: [420, 0, 460, 340], left: [80, 220, 440, 340], right: [780, 220, 440, 340], near: [420, 420, 460, 340] };
for (const [name, [x, y, width, height]] of Object.entries(crops)) {
  await page.screenshot({ path: `/tmp/corner-${name}.png`, clip: { x, y, width, height } });
  console.log(`-> /tmp/corner-${name}.png`);
}
await browser.close();
srv.close();
