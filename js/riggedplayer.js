// RIGGED player: the character as rigid boxes with SKELETAL joints. Legs and arms are solid
// "sticks" that ROTATE about the hip / shoulder (in the sagittal plane), the way Minecraft /
// Crossy Road animate — so a leg stays a rigid limb and its foot arcs through the step, instead
// of the voxel-grid shear that tore the legs apart. Drawn with the same iso projection + top/
// right/left face shading as the voxel engine, so it matches the world's look.
//
// drawRiggedPlayer(ctx, sx, sy, E, dir, phase, colors): phase in [0,1) drives the walk (or <0 idle).

const MCX = 2.5, MCY = 1.5;          // model centre (yaw pivot); character spans x0-5, y0-3, z0-19
const HIP_Z = 8, SHO_Z = 14;         // hip + shoulder joint heights
const LEG_A = 0.5, ARM_A = 0.36;     // swing amplitudes (radians)
const ZSCALE = 0.70;                 // vertical squash: shorter/stockier build (1 = original height)

// FACE texture (AI-generated, Imagen). Mapped onto the head's front plane — the head-turn keeps that
// plane facing the camera through the front hemisphere, so it reads as a real face. Loads async and
// falls back to the drawn box features until ready / at profile+back angles.
let faceImg = null, faceReady = false, faceCbs = [];
if (typeof Image !== "undefined") {
  faceImg = new Image();
  faceImg.onload = () => { faceReady = true; faceCbs.forEach((f) => f()); faceCbs = []; };
  try { faceImg.src = new URL("./face.png?v=4", import.meta.url).href; } catch (_) {}
}
// one-shot previews (dashboard/customizer/wardrobe) draw before the face texture loads; let them
// register a redraw so the face appears once it's ready (fires immediately if already loaded).
export function whenFaceReady(cb) { if (faceReady) cb(); else faceCbs.push(cb); }

function shade(hex, face, f = 1) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (face === "top") { r += 14; g += 10; b *= 0.96; }
  else if (face === "right") { r *= 0.78; g *= 0.81; b = b * 0.86 + 6; }
  else { r *= 0.58; g *= 0.6; b = b * 0.72 + 11; }
  r *= f; g *= f; b *= f;
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
function darken(hex, m) {
  const n = parseInt(hex.slice(1), 16);
  return "#" + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * m))).toString(16).padStart(2, "0")).join("");
}

// worn-gear tier palettes [base, dark, accent] — matches the live client's GEAR_PAL (bronze/iron/steel)
const GEAR = {
  1: ["#b87333", "#8a5526", "#e6b878"],   // bronze
  2: ["#9aa1a8", "#727981", "#c4cace"],   // iron  (darker grey)
  3: ["#d5dbe1", "#a8b0b8", "#f3f7fa"],   // steel (light, near-white)
};
const BLADE = ["#c89058", "#8b9299", "#dfe4e8"];   // sword blade per tier: bronze / iron (darker) / steel (white)

// one box → 6 shaded faces pushed into `out`, after (optional) joint rotation + yaw + iso projection.
function pushBox(out, box, pivot, theta, yaw, E, ax, ay, dBias = 0) {
  const { x0, x1, y0, y1, z0, z1, hex } = box;
  const cy = Math.cos(theta), sy = Math.sin(theta);
  const cw = Math.cos(yaw), sw = Math.sin(yaw), E2 = E / 2;
  const hp = (pivot && pivot.hphi) || 0, ch = Math.cos(hp), sh = Math.sin(hp);   // optional HORIZONTAL swing about the shoulder
  const C = [];
  for (let i = 0; i < 8; i++) {
    let X = (i & 4) ? x1 : x0; const Y0 = (i & 2) ? y1 : y0, Z0 = (i & 1) ? z1 : z0;
    // sagittal joint rotation about the pivot (y,z), rigid — the limb tilts as one stick
    let Y = Y0, Z = Z0;
    if (pivot) {
      const dy = Y0 - pivot.y, dz = Z0 - pivot.z; Y = pivot.y + dy * cy - dz * sy; Z = pivot.z + dy * sy + dz * cy;
      // then an optional horizontal sweep about the shoulder's vertical axis (sideways swings, e.g. tree chop)
      if (hp) { const hx = X - pivot.x, hy = Y - pivot.y; X = pivot.x + hx * ch - hy * sh; Y = pivot.y + hx * sh + hy * ch; }
    }
    // yaw about the model's vertical axis (8 facings)
    const rx = MCX + (X - MCX) * cw - (Y - MCY) * sw, ry = MCY + (X - MCX) * sw + (Y - MCY) * cw;
    C.push({ sx: ax + (rx - ry) * E, sy: ay + (rx + ry) * E2 - Z * E * ZSCALE, d: rx + ry, z: Z }); // ZSCALE: shorter build, anchored at the feet
  }
  // faces: [corner indices, shade-face]. corner bit = (X<<2)|(Y<<1)|Z
  const FACES = [
    [[1, 3, 7, 5], "top"],    // +z (top)
    [[0, 2, 6, 4], "left"],   // -z (bottom)
    [[4, 6, 7, 5], "right"],  // +x
    [[0, 2, 3, 1], "left"],   // -x
    [[2, 3, 7, 6], "left"],   // +y (back-left)
    [[0, 1, 5, 4], "right"],  // -y (front-right)
  ];
  for (const [idx, sf] of FACES) {
    const p = idx.map((i) => C[i]);
    out.push({ pts: p, d: (p[0].d + p[1].d + p[2].d + p[3].d) / 4 + dBias, z: (p[0].z + p[1].z + p[2].z + p[3].z) / 4, fill: shade(hex, sf) });
  }
}

// transform + project ONE model point through the same joint/yaw pipeline as pushBox (so prism tools
// swing with the arm). Returns screen point + depth.
function projP(X, Y, Z, pivot, theta, yaw, E, ax, ay) {
  const cy = Math.cos(theta), sy = Math.sin(theta), cw = Math.cos(yaw), sw = Math.sin(yaw), E2 = E / 2;
  const hp = (pivot && pivot.hphi) || 0, ch = Math.cos(hp), sh = Math.sin(hp);
  let x = X, y = Y, z = Z;
  if (pivot) {
    const dy = Y - pivot.y, dz = Z - pivot.z; y = pivot.y + dy * cy - dz * sy; z = pivot.z + dy * sy + dz * cy;
    if (hp) { const hx = X - pivot.x, hy = y - pivot.y; x = pivot.x + hx * ch - hy * sh; y = pivot.y + hx * sh + hy * ch; }
  }
  const rx = MCX + (x - MCX) * cw - (y - MCY) * sw, ry = MCY + (x - MCX) * sw + (y - MCY) * cw;
  return { sx: ax + (rx - ry) * E, sy: ay + (rx + ry) * E2 - z * E * ZSCALE, d: rx + ry, z };
}
// extrude an arbitrary cross-section polygon (in the y-z plane) between two x slabs -> a SHAPED tool
// head (curved axe blade, tapered pick spike) instead of a boxy stack. section = [[y,z],...] CCW.
function pushPrism(out, section, xa, xb, pivot, theta, yaw, E, ax, ay, hex, dBias = 0) {
  const F = section.map(([y, z]) => projP(xb, y, z, pivot, theta, yaw, E, ax, ay));
  const B = section.map(([y, z]) => projP(xa, y, z, pivot, theta, yaw, E, ax, ay));
  const avg = (a) => ({ d: a.reduce((s, p) => s + p.d, 0) / a.length + dBias, z: a.reduce((s, p) => s + p.z, 0) / a.length });
  let m = avg(F); out.push({ pts: F, d: m.d, z: m.z, fill: shade(hex, "right") });          // outer face
  m = avg(B); out.push({ pts: B.slice().reverse(), d: m.d, z: m.z, fill: shade(hex, "left") }); // inner face
  for (let i = 0; i < section.length; i++) {                                                   // side walls (thickness/edges)
    const j = (i + 1) % section.length, q = [B[i], B[j], F[j], F[i]];
    m = avg(q); out.push({ pts: q, d: m.d, z: m.z, fill: shade(hex, i % 2 ? "top" : "left") });
  }
}

// project one model point to screen (used to map the flat face texture onto the head's front quad)
function projectPt(X, Y, Z, yaw, E, ax, ay) {
  const cw = Math.cos(yaw), sw = Math.sin(yaw);
  const rx = MCX + (X - MCX) * cw - (Y - MCY) * sw, ry = MCY + (X - MCX) * sw + (Y - MCY) * cw;
  return { x: ax + (rx - ry) * E, y: ay + (rx + ry) * (E / 2) - Z * E * ZSCALE };
}

export function drawRiggedPlayer(ctx, sx, sy, E, dir, phase, colors = {}, attack = 0, gear = {}) {
  const skin = colors.skin || "#d8a878", hair = colors.hair || "#5a3a22";
  const shirt = colors.shirt || "#3f74b0", pants = colors.pants || "#4a3a2a";
  const boot = darken(pants, 0.55), belt = "#241c14", eye = "#141414";
  const yaw = (((dir % 8) + 8) % 8) * (Math.PI / 4);
  // The head follows the BODY — it looks in the direction of travel (so characters facing different
  // ways look different ways, incl. the 90° profiles), rather than all snapping to face the camera.
  // The AI face texture handles the 3/4 views; at a true profile you see the side of the head.
  const headYaw = yaw;
  // show the face texture only while the head's front plane clearly faces the camera (front
  // hemisphere: sin>cos); at profile/back it's edge-on/hidden and the box features take over.
  const showTex = faceReady && !gear.helmet && (Math.sin(headYaw) - Math.cos(headYaw) > 0.15);
  const walking = phase >= 0;
  const th = walking ? Math.sin(phase * Math.PI * 2) : 0;              // base swing
  let thL = LEG_A * th, thR = -LEG_A * th;                             // legs opposed
  let aL = -ARM_A * th, aR = ARM_A * th;                              // arms counter-swing (left arm w/ right leg)
  // ATTACK / CHOP / MINE: the right (tool) arm winds up overhead then swings down through the target.
  // Same motion for sword, axe and pickaxe — the held item differs, the strike is the strike.
  if (attack > 0) {
    const p = Math.max(0, Math.min(1, attack));
    aR = -2.5 * Math.sin(p * Math.PI * 0.92 + 0.08);   // raise forward-up, then swing down
    aL = 0.35 * Math.sin(p * Math.PI);                 // left arm braces
    thL *= 0.4; thR *= 0.4;                             // legs mostly plant during the swing
  }
  // FISHING: the rod is already held out horizontally forward; lift it a touch and hold steady, with a
  // gentle cast dip if swinging.
  if (gear.tool === "rod") {
    aR = -0.5 - (attack > 0 ? Math.sin(Math.max(0, Math.min(1, attack)) * Math.PI) * 0.45 : 0);
    aL = -0.15; thL *= 0.5; thR *= 0.5;
  }
  const hipL = { y: 1.5, z: HIP_Z }, hipR = { y: 1.5, z: HIP_Z };
  const shoL = { x: 0.6, y: 1.5, z: SHO_Z }, shoR = { x: 4.2, y: 1.5, z: SHO_Z };
  // NEAR/FAR arm depth bias: painter's-sort by average face depth can't resolve the thin arm against the
  // torso/waist, so the near arm shows the body through it while swinging. Bias each arm's faces by whether
  // its shoulder is the near one at this facing — near arm drawn firmly in front, far arm firmly behind.
  const _sd = (x, y) => { const cw = Math.cos(yaw), sw = Math.sin(yaw); return (MCX + (x - MCX) * cw - (y - MCY) * sw) + (MCY + (x - MCX) * sw + (y - MCY) * cw); };
  const ARM_BIAS = 2.4, rNear = _sd(4.2, 1.5) >= _sd(0.6, 1.5);
  const biasR = rNear ? ARM_BIAS : -ARM_BIAS, biasL = rNear ? -ARM_BIAS : ARM_BIAS;
  // RS-STYLE WOODCUTTING CHOP (axe): wind the axe up over the right shoulder, then drive it DOWN and
  // ACROSS into the tree in front — a diagonal strike, like OSRS woodcutting. Not a flat overhead drop,
  // not a sideways bat swing. aR gives the overhead->forward arc; hphi cocks it out then sweeps it across.
  if (attack > 0 && gear.tool === "axe") {
    const p = Math.max(0, Math.min(1, attack));
    const rise = Math.min(1, p / 0.28);                    // quick wind-up over the shoulder (first ~28%)
    const fall = Math.max(0, (p - 0.28) / 0.72);           // then the chop drives through the rest
    aR = -2.3 * rise + 1.2 * Math.pow(fall, 1.4);          // overhead (-2.3) -> forward-down strike (~-1.1)
    aL = 0.4 * Math.sin(p * Math.PI);                      // off hand braces
    shoR.hphi = 0.5 * rise - 0.95 * Math.pow(fall, 1.3);   // cock out to the side, then sweep across the body
    thL *= 0.4; thR *= 0.4;                                // legs plant through the swing
  }
  // MINING (pick): wind up overhead, drive DOWN onto the rock, HOLD there a beat (feels like it bit in),
  // then lift back up for the next strike.
  if (attack > 0 && gear.tool === "pick") {
    const p = Math.max(0, Math.min(1, attack));
    const L = (a, b, t) => a + (b - a) * t;
    if (p < 0.25) aR = L(0, -2.3, p / 0.25);               // wind up overhead
    else if (p < 0.44) aR = L(-2.3, -0.35, (p - 0.25) / 0.19); // drive down onto the rock (fast)
    else if (p < 0.72) aR = -0.35;                         // HOLD on the rock
    else aR = L(-0.35, 0, (p - 0.72) / 0.28);              // lift back up
    aL = 0.28 * Math.sin(p * Math.PI);                     // off hand braces
    thL *= 0.4; thR *= 0.4;                                // legs plant
  }

  const faces = [];
  const box = (x0, y0, z0, x1, y1, z1, hex) => ({ x0, y0, z0, x1, y1, z1, hex });
  // --- static core (no joint) ---
  pushBox(faces, box(1, 0, 8, 4, 3, 9, belt), null, 0, yaw, E, sx, sy);      // hips/belt
  pushBox(faces, box(1, 0, 9, 4, 3, 14, shirt), null, 0, yaw, E, sx, sy);    // torso
  if (!gear.helmet) {   // a helmet fully encloses the head, so skip the skin head + hair under it
    pushBox(faces, box(1.2, 0.2, 14, 3.8, 2.8, 17.6, skin), null, 0, headYaw, E, sx, sy); // head (a touch smaller)
    pushBox(faces, box(1.2, 0.2, 17.6, 3.8, 2.8, 18.4, hair), null, 0, headYaw, E, sx, sy);   // hair cap
    pushBox(faces, box(1.2, 2.5, 14, 3.8, 2.8, 17.6, darken(hair, 0.9)), null, 0, headYaw, E, sx, sy); // hair back (+y = BACK of head)
    pushBox(faces, box(1.2, 0.2, 17.2, 3.8, 1.0, 17.6, hair), null, 0, headYaw, E, sx, sy);            // hair fringe over the brow (front)
  }
  // --- FACE on the -y (FRONT) side. When the AI face texture is loaded and the head faces the camera
  // it is mapped on AFTER the box render (below); otherwise draw the box features (fallback + profile).
  if (!showTex && !gear.helmet) {
    const eyeW = "#efe9dd", brow = darken(hair, 0.6), nose = darken(skin, 0.9), mouth = "#8a4f47";
    const F = 0.15;                                                                                 // flush front-y
    pushBox(faces, box(1.66, F, 15.72, 2.34, 0.2, 16.42, eyeW), null, 0, headYaw, E, sx, sy);       // L eye white
    pushBox(faces, box(1.82, F - 0.02, 15.85, 2.2, 0.18, 16.28, eye), null, 0, headYaw, E, sx, sy); // L pupil
    pushBox(faces, box(2.66, F, 15.72, 3.34, 0.2, 16.42, eyeW), null, 0, headYaw, E, sx, sy);       // R eye white
    pushBox(faces, box(2.8, F - 0.02, 15.85, 3.18, 0.18, 16.28, eye), null, 0, headYaw, E, sx, sy); // R pupil
    pushBox(faces, box(1.83, 0.1, 16.45, 2.37, 0.22, 16.6, brow), null, 0, headYaw, E, sx, sy);     // L eyebrow
    pushBox(faces, box(2.63, 0.1, 16.45, 3.17, 0.22, 16.6, brow), null, 0, headYaw, E, sx, sy);     // R eyebrow
    pushBox(faces, box(2.36, 0.02, 15.45, 2.64, 0.2, 15.95, nose), null, 0, headYaw, E, sx, sy);    // nose
    pushBox(faces, box(2.14, 0.1, 14.7, 2.86, 0.22, 14.88, mouth), null, 0, headYaw, E, sx, sy);    // mouth
  }
  // --- limbs (rigid, joint-rotated) — SLIM: ~0.8 wide × ~1.7 deep sticks (were full-depth slabs) ---
  pushBox(faces, box(0.25, 0.65, 8, 1.0, 2.35, 14, shirt), shoL, aL, yaw, E, sx, sy, biasL);  // left arm
  pushBox(faces, box(0.25, 0.65, 7.9, 1.0, 2.35, 8.7, skin), shoL, aL, yaw, E, sx, sy, biasL);// left hand
  pushBox(faces, box(4.0, 0.65, 8, 4.75, 2.35, 14, shirt), shoR, aR, yaw, E, sx, sy, biasR);  // right arm
  pushBox(faces, box(4.0, 0.65, 7.9, 4.75, 2.35, 8.7, skin), shoR, aR, yaw, E, sx, sy, biasR);// right hand
  // shoulder caps: plug the joint ONLY during a swing, when the arm rotates up/forward far enough to open
  // a gap. During walking the arm barely moves, so drawing them then just made a static block glitch at
  // the shoulder. Bias each with its arm so it sorts consistently.
  if (attack > 0) {
    pushBox(faces, box(3.88, 0.5, 12.3, 4.82, 2.5, 14.25, shirt), null, 0, yaw, E, sx, sy, biasR); // right shoulder
    pushBox(faces, box(0.18, 0.5, 12.3, 1.12, 2.5, 14.25, shirt), null, 0, yaw, E, sx, sy, biasL);  // left shoulder
  }
  pushBox(faces, box(1.45, 0.65, 2, 2.25, 2.35, 8, pants), hipL, thL, yaw, E, sx, sy); // left leg
  pushBox(faces, box(1.45, 0.6, 0, 2.3, 2.4, 2, boot), hipL, thL, yaw, E, sx, sy);     // left boot
  pushBox(faces, box(2.75, 0.65, 2, 3.55, 2.35, 8, pants), hipR, thR, yaw, E, sx, sy); // right leg
  pushBox(faces, box(2.7, 0.6, 0, 3.55, 2.4, 2, boot), hipR, thR, yaw, E, sx, sy);     // right boot

  // --- WORN GEAR (tier: 1 bronze / 2 iron / 3 steel), layered over the base body ---
  const gpal = (t) => GEAR[t] || GEAR[2];
  if (gear.legs) { const p = gpal(gear.legs);                                                    // greaves over the legs (swing w/ them)
    pushBox(faces, box(1.38, 0.58, 2, 2.32, 2.42, 8.1, p[0]), hipL, thL, yaw, E, sx, sy);
    pushBox(faces, box(2.68, 0.58, 2, 3.62, 2.42, 8.1, p[0]), hipR, thR, yaw, E, sx, sy);
    pushBox(faces, box(1.38, 0.5, 0, 2.32, 2.5, 2, p[1]), hipL, thL, yaw, E, sx, sy);            // armoured boots
    pushBox(faces, box(2.68, 0.5, 0, 3.62, 2.5, 2, p[1]), hipR, thR, yaw, E, sx, sy);
  }
  if (gear.body) { const p = gpal(gear.body);
    pushBox(faces, box(0.9, -0.06, 9, 4.1, 3.06, 13.9, p[0]), null, 0, yaw, E, sx, sy);          // chestplate over the torso
    pushBox(faces, box(0.9, -0.06, 12.9, 4.1, 3.06, 14.15, p[2]), null, 0, yaw, E, sx, sy);      // collar trim
    pushBox(faces, box(1.75, -0.08, 9.5, 3.25, 0.02, 13, p[2]), null, 0, yaw, E, sx, sy);        // centre ridge
    pushBox(faces, box(0.05, 0.55, 12.6, 1.2, 2.45, 14.35, p[1]), shoL, aL, yaw, E, sx, sy, biasL);     // L pauldron (moves w/ arm)
    pushBox(faces, box(3.8, 0.55, 12.6, 4.95, 2.45, 14.35, p[1]), shoR, aR, yaw, E, sx, sy, biasR);     // R pauldron
  }
  if (gear.helmet) { const p = gpal(gear.helmet);                                                // full great-helm (covers face+hair)
    pushBox(faces, box(1.06, 0.06, 16.4, 3.94, 2.94, 18.4, p[0]), null, 0, headYaw, E, sx, sy);  // crown/dome
    pushBox(faces, box(1.06, 0.08, 13.9, 3.94, 2.94, 16.4, p[0]), null, 0, headYaw, E, sx, sy);  // helm shell (face+sides+back, meets the torso)
    pushBox(faces, box(1.1, 0.02, 15.6, 3.9, 0.14, 16.15, "#17171b"), null, 0, headYaw, E, sx, sy); // visor slit (dark, across the eyes)
    pushBox(faces, box(2.42, 0.0, 14.4, 2.58, 0.16, 16.3, p[1]), null, 0, headYaw, E, sx, sy);   // nasal bar
    pushBox(faces, box(1.06, 0.06, 18.2, 3.94, 2.94, 18.8, p[2]), null, 0, headYaw, E, sx, sy);  // crest ridge
  }
  // --- HELD TOOL / WEAPON. The handle runs HORIZONTALLY (along -y, forward) and passes THROUGH the
  // fist (gripped in the middle, like a real display transform — not stuck to the fingertips); the head
  // is at the front end. On shoR+aR, so the overhead swing arcs the head up-and-over for the chop. ---
  const wood = "#7a4f2a", woodHi = "#9c6c3a";
  let rodTip = null; // screen pos of the fishing-rod tip, returned so the fishing line can attach to it
  if (gear.tool === "axe" || gear.tool === "pick") {
    const tt = gear.toolTier || 2;
    const mS = gear.tool === "pick" ? (["#c08040", "#8b9299", "#d4dade"][tt - 1] || "#b9c0c7") : "#b9c0c7"; // iron darker than steel
    const mH = gear.tool === "pick" ? (["#e6b878", "#b3b9bf", "#eff3f6"][tt - 1] || "#e6eaee") : "#e6eaee";
    pushBox(faces, box(4.27, -2.6, 8.02, 4.47, 2.2, 8.5, wood), shoR, aR, yaw, E, sx, sy, biasR);        // handle (through the fist, forward)
    pushBox(faces, box(4.27, -2.6, 8.34, 4.47, 2.2, 8.5, woodHi), shoR, aR, yaw, E, sx, sy, biasR);      // handle top highlight
    const xa = 4.2, xb = 4.5;                                    // thin slab the shaped head is extruded through
    if (gear.headSection) {
      // custom head from the tool editor (or a saved config): a cross-section polygon + optional edge/tip
      // highlight, extruded through the same slab. Lets the shape be designed without touching this code.
      pushBox(faces, box(4.24, -2.9, 7.9, 4.46, -1.9, 8.7, darken(mS, 0.78)), shoR, aR, yaw, E, sx, sy, biasR);       // socket
      pushPrism(faces, gear.headSection, xa, xb, shoR, aR, yaw, E, sx, sy, mS, biasR);
      for (const e of (gear.headEdges || [])) pushPrism(faces, e, xa - 0.02, xb + 0.02, shoR, aR, yaw, E, sx, sy, mH, biasR);
    } else if (gear.tool === "axe") {
      // AXE blade — shape designed in the tool editor (gamevoxel/tooledit).
      pushBox(faces, box(4.24, -2.55, 7.9, 4.46, -1.85, 8.7, darken(mS, 0.78)), shoR, aR, yaw, E, sx, sy, biasR); // poll (haft block)
      pushPrism(faces, [[-2.50, 8.25], [-2.50, 8.70], [-4.40, 8.70], [-4.45, 7.95], [-4.75, 6.45], [-3.20, 6.40], [-3.55, 8.00], [-2.50, 7.95]], xa, xb, shoR, aR, yaw, E, sx, sy, mS, biasR);
    } else {
      // PICK head — shape designed in the tool editor (gamevoxel/tooledit).
      pushBox(faces, box(4.24, -2.9, 7.9, 4.46, -1.9, 8.7, darken(mS, 0.78)), shoR, aR, yaw, E, sx, sy, biasR); // eye/socket joining haft to head
      pushPrism(faces, [[-2.50, 11.20], [-3.30, 9.15], [-3.30, 7.15], [-2.55, 4.75], [-2.90, 7.20], [-2.90, 9.10]], xa, xb, shoR, aR, yaw, E, sx, sy, mS, biasR);
    }
  } else if (gear.tool === "rod") {
    pushBox(faces, box(4.3, -1.0, 8.08, 4.46, 2.1, 8.42, wood), shoR, aR, yaw, E, sx, sy, biasR);        // rod butt (grip)
    pushBox(faces, box(4.33, -7.8, 8.16, 4.43, -1.0, 8.34, woodHi), shoR, aR, yaw, E, sx, sy, biasR);    // long tapered tip, forward
    const t = projP(4.38, -7.8, 8.25, shoR, aR, yaw, E, sx, sy); rodTip = { x: t.sx, y: t.sy };          // screen pos of the rod TIP -> the fishing line starts exactly here
  } else if (gear.weapon) { const bl = BLADE[gear.weapon - 1] || BLADE[1];
    const gd = gear.weapon >= 3 ? "#7e8a98" : gear.weapon === 2 ? "#9aa0a4" : "#8a6038";
    pushBox(faces, box(4.22, 1.15, 8.04, 4.56, 2.45, 8.48, "#5a3e22"), shoR, aR, yaw, E, sx, sy, biasR); // grip (in the fist)
    pushBox(faces, box(4.03, 0.85, 7.82, 4.74, 1.2, 8.72, gd), shoR, aR, yaw, E, sx, sy, biasR);         // crossguard
    pushBox(faces, box(4.3, -4.9, 8.12, 4.48, 0.85, 8.42, bl), shoR, aR, yaw, E, sx, sy, biasR);         // blade (forward, horizontal)
    pushBox(faces, box(4.32, -5.7, 8.16, 4.46, -4.9, 8.38, bl), shoR, aR, yaw, E, sx, sy, biasR);        // point
  }

  faces.sort((a, b) => (a.d - b.d) || (a.z - b.z));
  for (const f of faces) {
    ctx.fillStyle = f.fill;
    ctx.beginPath();
    ctx.moveTo(f.pts[0].sx, f.pts[0].sy);
    for (let i = 1; i < f.pts.length; i++) ctx.lineTo(f.pts[i].sx, f.pts[i].sy);
    ctx.closePath();
    ctx.fill();
  }

  // map the flat face texture onto the head's front quad (y=0.2, x1.2-3.8, z14-17.2, below the fringe).
  // image left→viewer-left (model x3.8), top→forehead (z17.2). ctx.transform multiplies (keeps any
  // existing canvas/DPR transform intact).
  if (showTex) {
    const TL = projectPt(3.8, 0.2, 17.2, headYaw, E, sx, sy);   // forehead, viewer-left
    const TR = projectPt(1.2, 0.2, 17.2, headYaw, E, sx, sy);   // forehead, viewer-right
    const BL = projectPt(3.8, 0.2, 14.0, headYaw, E, sx, sy);   // chin, viewer-left
    const w = faceImg.width || 1, h = faceImg.height || 1;
    ctx.save();
    ctx.transform((TR.x - TL.x) / w, (TR.y - TL.y) / w, (BL.x - TL.x) / h, (BL.y - TL.y) / h, TL.x, TL.y);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(faceImg, 0, 0);
    ctx.restore();
  }
  return { rodTip };
}
