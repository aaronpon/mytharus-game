// Voxel-art contact sheet — renders every mob (×4 facings), the player, and props to
// one labelled PNG so the art can be eyeballed and iterated on.
//
// Run from a directory that has node-canvas installed, e.g.:
//   cd /tmp/canvastest && node /home/ec2-user/mytharus-game/tools/artsheet.mjs [out.png]
import { createRequire } from "module";
import { Renderer } from "/home/ec2-user/mytharus-game/js/render.js";
import fs from "fs";
// node-canvas lives in a scratch install; override with CANVAS_MODULES if needed
const require = createRequire((process.env.CANVAS_MODULES || "/tmp/canvastest/node_modules") + "/");
const { createCanvas } = require("canvas");

global.window = { innerWidth: 100, innerHeight: 100, devicePixelRatio: 1 };
global.devicePixelRatio = 1;
global.document = { createElement: () => createCanvas(1, 1) }; // lets voxel.js make offscreen sprites

const out = process.argv[2] || "/tmp/artsheet.png";
const Z = 3.4;                 // zoom (cube scale)
const CW = 150, CH = 150;      // cell size
const FACINGS = [0, 1, 2, 3];  // S, W, E, N
const FNAME = ["SW+y", "SE+x", "NE-y", "NW-x"]; // head/front direction per voxel face
const MOBS = ["wolf", "boar", "bear", "chicken", "cow", "sheep", "rabbit", "slime", "snake"];
const LOOKS_DEMO = [
  { skin: "#7a5230", hair: "#2a1c10", hairStyle: "long",     shirt: "#27ae60", pants: "#2c2c2c" },
  { skin: "#e0b48a", hair: "#d23b32", hairStyle: "spiky",    shirt: "#c0392b", pants: "#34495e" },
  { skin: "#c89568", hair: "#3a8a6a", hairStyle: "mohawk",   shirt: "#8e44ad", pants: "#5a2a3a" },
  { skin: "#f4d0b0", hair: "#caa14a", hairStyle: "ponytail", shirt: "#d4ac0d", pants: "#3a5a3a" },
];

const rows = MOBS.length + 3;  // mobs + player facings + appearance demo + props
const W = CW * 4, H = CH * rows;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");
const r = new Renderer(canvas); r.dpr = 1;

ctx.fillStyle = "#3a4a36"; ctx.fillRect(0, 0, W, H);
function cellBg(col, row) {
  const x = col * CW, y = row * CH;
  ctx.fillStyle = (col + row) % 2 ? "#46583f" : "#3f5039";
  ctx.fillRect(x + 1, y + 1, CW - 2, CH - 2);
}
function label(col, row, text) {
  ctx.fillStyle = "#dfe7d2"; ctx.font = "bold 13px monospace";
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  ctx.fillText(text, col * CW + CW / 2, row * CH + 6);
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "start";
}
const center = (col, row) => ({ cx: col * CW + CW / 2, cy: row * CH + CH * 0.66 });

// mob rows
MOBS.forEach((type, row) => {
  FACINGS.forEach((facing, col) => {
    cellBg(col, row);
    const { cx, cy } = center(col, row);
    r._mob(cx, cy, Z, { type, facing, moving: false, animT: 0, hp: 30, maxHp: 30, hurtT: 0 });
    label(col, row, `${type} ${FNAME[col]}`);
  });
});

// player row (4 facings)
const prow = MOBS.length;
FACINGS.forEach((facing, col) => {
  cellBg(col, prow);
  const { cx, cy } = center(col, prow);
  r._player(cx, cy, Z, { gx: 0, gy: 0, facing, moving: false, animT: 0, swingT: 0, swingTool: null, swingMax: 0.3, equip: { kind: "tool", tool: "hand" }, weaponTier: 0, armorTier: 0 });
  label(col, prow, `player ${FNAME[col]}`);
});

// appearance demo row (4 distinct looks, facing south)
const arow = MOBS.length + 1;
LOOKS_DEMO.forEach((look, col) => {
  cellBg(col, arow);
  const { cx, cy } = center(col, arow);
  r._player(cx, cy, Z, { gx: 0, gy: 0, facing: 0, moving: false, animT: 0, swingT: 0, swingTool: null, swingMax: 0.3, equip: { kind: "tool", tool: "hand" }, weaponTier: 0, armorTier: 0, appearance: look });
  label(col, arow, look.hairStyle);
});

// props row: tree variants + a rock
const xrow = MOBS.length + 2;
const props = [{ type: "tree", variant: 0 }, { type: "tree", variant: 1 }, { type: "tree", variant: 2 }, { type: "rock", variant: 0 }];
props.forEach((p, col) => {
  cellBg(col, xrow);
  const { cx, cy } = center(col, xrow);
  r._prop(cx, cy, Z, p, 0, 0);
  label(col, xrow, `${p.type} ${p.variant}`);
});

fs.writeFileSync(out, canvas.toBuffer("image/png"));
console.log("wrote", out, `(${W}x${H})`);
