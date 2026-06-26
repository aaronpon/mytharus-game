// Offline preview of the data-driven worn cosmetics: renders the whole catalog
// (helmet / body / legs / weapon x bronze/iron/steel) x 4 facings to one contact sheet.
// Run: node preview-cosmetics.mjs  ->  /tmp/cosmetics-preview.png
import { createCanvas, loadImage } from "canvas";
import fs from "fs";
globalThis.window = {}; globalThis.devicePixelRatio = 1;
const { Renderer } = await import("./js/render.js");

const CW = 116, CH = 150, z = 3.1;
// facings: 0/2 show the face (SW/SE), 1/3 are back-turned (NW/NE)
const FACINGS = [{ f: 0, t: "front-L" }, { f: 2, t: "front-R" }, { f: 1, t: "back-W" }, { f: 3, t: "back-N" }];
const TIERS = [1, 2, 3], TNAME = { 1: "bronze", 2: "iron", 3: "steel" };

// each row = a worn slot at a tier; gear() returns the player-state flags it sets
const ROWS = [];
for (const t of TIERS) ROWS.push({ label: `helmet ${TNAME[t]}`, gear: { helmetTier: t } });
for (const t of TIERS) ROWS.push({ label: `body ${TNAME[t]}`, gear: { bodyTier: t } });
for (const t of TIERS) ROWS.push({ label: `legs ${TNAME[t]}`, gear: { legsTier: t } });
for (const t of TIERS) ROWS.push({ label: `weapon ${TNAME[t]}`, gear: { weaponTier: t } });
for (const t of TIERS) ROWS.push({ label: `FULL ${TNAME[t]}`, gear: { helmetTier: t, bodyTier: t, legsTier: t, weaponTier: t } });

function cell(gear, facing) {
  const cv = createCanvas(CW, CH); const r = new Renderer(cv); r.dpr = 1;
  const ctx = cv.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 0, CH); bg.addColorStop(0, "#8fb6e0"); bg.addColorStop(1, "#6a9a44");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, CW, CH);
  r.ctx.setTransform(1, 0, 0, 1, 0, 0);
  const pl = { facing, moving: false, animT: 0, swingT: 0, swingMax: 0, equip: null, mount: null, pickTier: 0,
    helmetTier: 0, bodyTier: 0, legsTier: 0, weaponTier: 0, ...gear };
  r._player(CW / 2, CH * 0.82, z, pl);
  return cv;
}

const PAD = 6, LBL_W = 96, HEAD = 20, ROWLAB = 0;
const cols = FACINGS.length, rows = ROWS.length;
const sheetW = LBL_W + cols * CW + (cols + 1) * PAD;
const sheetH = HEAD + rows * (CH + PAD) + PAD;
const sheet = createCanvas(sheetW, sheetH);
const s = sheet.getContext("2d");
s.fillStyle = "#23202a"; s.fillRect(0, 0, sheetW, sheetH);
s.font = "bold 13px sans-serif"; s.textAlign = "center"; s.fillStyle = "#e8e2f0";
FACINGS.forEach((fc, c) => { const x = LBL_W + PAD + c * (CW + PAD) + CW / 2; s.fillText(fc.t, x, 14); });
for (let rI = 0; rI < rows; rI++) {
  const y = HEAD + PAD + rI * (CH + PAD);
  s.save(); s.font = "bold 12px sans-serif"; s.textAlign = "right"; s.fillStyle = "#f0c878";
  s.fillText(ROWS[rI].label, LBL_W - 4, y + CH / 2); s.restore();
  for (let c = 0; c < cols; c++) {
    const im = cell(ROWS[rI].gear, FACINGS[c].f);
    s.drawImage(im, LBL_W + PAD + c * (CW + PAD), y);
  }
}
fs.writeFileSync("/tmp/cosmetics-preview.png", sheet.toBuffer("image/png"));
console.log(`cosmetics sheet: ${rows} rows x ${cols} facings -> /tmp/cosmetics-preview.png (${sheetW}x${sheetH})`);
