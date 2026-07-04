// Live helmet customization tool — renders the real player/helmet via render.js and lets you
// tune the helmet config (r.helmetCfg) with sliders. Output JSON gets baked into DEFAULT_HELMET_CFG.
import { Renderer, DEFAULT_HELMET_CFG } from "./render.js?v=119";

let cfg = structuredClone(DEFAULT_HELMET_CFG);
const state = { tier: 3, body: false, legs: false };

// path helpers into the nested cfg
const get = (p) => p.split(".").reduce((o, k) => o[k], cfg);
const set = (p, v) => { const ks = p.split("."); let o = cfg; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks[ks.length - 1]] = v; };

const TOGGLES = [["dome.on", "Dome on"], ["neck.on", "Neck collar on"], ["crest.on", "Crest on (steel)"]];
const SLIDERS = [
  ["dome.rxu", "Dome width", 4, 16, 0.5],
  ["dome.ryu", "Dome height", 3, 14, 0.5],
  ["dome.baseY", "Dome base Y", 12, 21, 0.5],
  ["neck.y", "Collar Y (higher = up)", 10, 19, 0.5],
  ["neck.halfW", "Collar width", 2, 9, 0.5],
  ["visor.fxOff", "Visor X offset", 0, 8, 0.2],
  ["visor.vw", "Visor width", 2, 7, 0.2],
  ["visor.browY", "Brow Y", 16, 23, 0.5],
  ["visor.slitY", "Eye-slit Y", 15, 22, 0.5],
  ["visor.slitH", "Eye-slit height", 0.5, 5, 0.2],
  ["visor.eyeY", "Eyes Y", 15, 22, 0.5],
  ["visor.bars", "Grill bars", 0, 8, 1],
];

const ctrls = document.getElementById("controls");
function rebuildControls() {
  ctrls.innerHTML = "";
  for (const [p, label] of TOGGLES) {
    const d = document.createElement("div"); d.className = "row";
    const l = document.createElement("label"); l.textContent = label;
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!get(p);
    cb.onchange = () => { set(p, cb.checked); render(); };
    d.append(l, cb); ctrls.append(d);
  }
  for (const [p, label, mn, mx, st] of SLIDERS) {
    const d = document.createElement("div"); d.className = "row";
    const l = document.createElement("label"); l.textContent = label;
    const r = document.createElement("input"); r.type = "range"; r.min = mn; r.max = mx; r.step = st; r.value = get(p);
    const v = document.createElement("span"); v.className = "val"; v.textContent = get(p);
    r.oninput = () => { const nv = parseFloat(r.value); set(p, nv); v.textContent = nv; render(); };
    d.append(l, r, v); ctrls.append(d);
  }
}

// preview canvases: one big front view + the 4 facings
const FACINGS = [0, 2, 1, 3];
const FNAME = { 0: "facing you (down/S)", 2: "right (E)", 1: "left (W)", 3: "away (N)" };
const views = document.getElementById("views");
const panes = [];
function addPane(w, h, z, facing, cap) {
  const wrap = document.createElement("div");
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const lab = document.createElement("div"); lab.className = "vlab"; lab.textContent = cap;
  wrap.append(c, lab); views.append(wrap);
  const r = new Renderer(c); r.dpr = 1; r.env = { target: null };
  panes.push({ c, r, z, facing });
}
addPane(280, 380, 9, 0, "BIG — facing you");
for (const f of FACINGS) addPane(150, 210, 5, f, FNAME[f]);

function render() {
  document.getElementById("json").value = JSON.stringify(cfg, null, 2);
  for (const p of panes) {
    p.r.helmetCfg = cfg;
    const ctx = p.r.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#6a9a44"; ctx.fillRect(0, 0, p.c.width, p.c.height);
    p.r._player(p.c.width / 2, p.c.height * 0.78, p.z, {
      facing: p.facing, moving: false, animT: 0, swingT: 0, swingMax: 0.3,
      weaponTier: 0, helmetTier: +state.tier,
      bodyTier: state.body ? +state.tier : 0, legsTier: state.legs ? +state.tier : 0, equip: null,
    });
  }
}

document.getElementById("tier").onchange = (e) => { state.tier = +e.target.value; render(); };
document.getElementById("body").onchange = (e) => { state.body = e.target.checked; render(); };
document.getElementById("legs").onchange = (e) => { state.legs = e.target.checked; render(); };
document.getElementById("copy").onclick = () => {
  const t = JSON.stringify(cfg, null, 2);
  navigator.clipboard.writeText(t).catch(() => {});
  const b = document.getElementById("copy"); b.textContent = "Copied!"; setTimeout(() => b.textContent = "Copy JSON", 1200);
};
document.getElementById("reset").onclick = () => { cfg = structuredClone(DEFAULT_HELMET_CFG); rebuildControls(); render(); };

rebuildControls();
render();
window.__editorReady = true; // headless-test hook
