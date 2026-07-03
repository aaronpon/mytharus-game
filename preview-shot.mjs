// Dev-only: headless screenshot of render-preview.html for each interior kind.
// Usage: NODE_PATH=/home/james/node_modules node preview-shot.mjs [kind ...]
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createServer } = await import("node:http");
const { readFile } = await import("node:fs/promises");
const { extname, join } = await import("node:path");

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const srv = createServer(async (req, res) => {
  try {
    const p = join("/home/james/mytharus-game", req.url.split("?")[0]);
    const body = await readFile(p);
    res.writeHead(200, { "Content-Type": MIME[extname(p)] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;

const kinds = process.argv.slice(2).length ? process.argv.slice(2) : ["house"];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
for (const kind of kinds) {
  await page.goto(`http://127.0.0.1:${port}/render-preview.html?kind=${kind}&zoom=1.9`);
  await page.waitForFunction("window.__ok || window.__err");
  const err = await page.evaluate("window.__err || null");
  if (err) console.error(`[${kind}] draw error:\n${err}`);
  await page.screenshot({ path: `/tmp/interior-${kind}.png`, clip: { x: 240, y: 30, width: 800, height: 560 } });
  console.log(`[${kind}] -> /tmp/interior-${kind}.png`);
}
await browser.close();
srv.close();
