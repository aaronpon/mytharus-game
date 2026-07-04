// Dev-only: screenshot a static harness page (default tool-preview.html) headlessly.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const { createServer } = await import("node:http");
const { readFile } = await import("node:fs/promises");
const { extname, join } = await import("node:path");

const page_file = process.argv[2] || "tool-preview.html";
const out = process.argv[3] || "/tmp/tool-preview.png";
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
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${port}/${page_file}`, { waitUntil: "networkidle" });
await page.waitForTimeout(400);
const err = await page.evaluate(() => window.__err || null);
if (err) { console.error("RENDER ERROR:", err); }
await page.locator("#c").screenshot({ path: out });
console.log("ok?", await page.evaluate(() => !!window.__ok), "->", out);
await browser.close();
srv.close();
