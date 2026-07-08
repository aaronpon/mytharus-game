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

// one box → 6 shaded faces pushed into `out`, after (optional) joint rotation + yaw + iso projection.
function pushBox(out, box, pivot, theta, yaw, E, ax, ay) {
  const { x0, x1, y0, y1, z0, z1, hex } = box;
  const cy = Math.cos(theta), sy = Math.sin(theta);
  const cw = Math.cos(yaw), sw = Math.sin(yaw), E2 = E / 2;
  const C = [];
  for (let i = 0; i < 8; i++) {
    const X = (i & 4) ? x1 : x0, Y0 = (i & 2) ? y1 : y0, Z0 = (i & 1) ? z1 : z0;
    // sagittal joint rotation about the pivot (y,z), rigid — the limb tilts as one stick
    let Y = Y0, Z = Z0;
    if (pivot) { const dy = Y0 - pivot.y, dz = Z0 - pivot.z; Y = pivot.y + dy * cy - dz * sy; Z = pivot.z + dy * sy + dz * cy; }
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
    out.push({ pts: p, d: (p[0].d + p[1].d + p[2].d + p[3].d) / 4, z: (p[0].z + p[1].z + p[2].z + p[3].z) / 4, fill: shade(hex, sf) });
  }
}

export function drawRiggedPlayer(ctx, sx, sy, E, dir, phase, colors = {}, attack = 0) {
  const skin = colors.skin || "#d8a878", hair = colors.hair || "#5a3a22";
  const shirt = colors.shirt || "#3f74b0", pants = colors.pants || "#4a3a2a";
  const boot = darken(pants, 0.55), belt = "#241c14", eye = "#141414";
  const yaw = (((dir % 8) + 8) % 8) * (Math.PI / 4);
  const walking = phase >= 0;
  const th = walking ? Math.sin(phase * Math.PI * 2) : 0;              // base swing
  let thL = LEG_A * th, thR = -LEG_A * th;                             // legs opposed
  let aL = -ARM_A * th, aR = ARM_A * th;                              // arms counter-swing (left arm w/ right leg)
  // ATTACK: the right (weapon) arm winds up overhead then chops down through the target.
  if (attack > 0) {
    const p = Math.max(0, Math.min(1, attack));
    aR = -2.5 * Math.sin(p * Math.PI * 0.92 + 0.08);   // raise forward-up, then swing down
    aL = 0.35 * Math.sin(p * Math.PI);                 // left arm braces
    thL *= 0.4; thR *= 0.4;                             // legs mostly plant during the swing
  }
  const hipL = { y: 1.5, z: HIP_Z }, hipR = { y: 1.5, z: HIP_Z };
  const shoL = { y: 1.5, z: SHO_Z }, shoR = { y: 1.5, z: SHO_Z };

  const faces = [];
  const box = (x0, y0, z0, x1, y1, z1, hex) => ({ x0, y0, z0, x1, y1, z1, hex });
  // --- static core (no joint) ---
  pushBox(faces, box(1, 0, 8, 4, 3, 9, belt), null, 0, yaw, E, sx, sy);      // hips/belt
  pushBox(faces, box(1, 0, 9, 4, 3, 14, shirt), null, 0, yaw, E, sx, sy);    // torso
  pushBox(faces, box(1.2, 0.2, 14, 3.8, 2.8, 17.6, skin), null, 0, yaw, E, sx, sy); // head (a touch smaller)
  pushBox(faces, box(1.2, 0.2, 17.6, 3.8, 2.8, 18.4, hair), null, 0, yaw, E, sx, sy);   // hair cap
  pushBox(faces, box(1.2, 2.5, 14, 3.8, 2.8, 17.6, darken(hair, 0.9)), null, 0, yaw, E, sx, sy); // hair back (+y = BACK of head)
  pushBox(faces, box(1.2, 0.2, 17.2, 3.8, 1.0, 17.6, hair), null, 0, yaw, E, sx, sy);            // hair fringe over the brow (front)
  // --- FACE on the -y (FRONT) side, protruding past the head front plane y=0.2 so it sorts on top ---
  const eyeW = "#efe9dd", brow = darken(hair, 0.6), nose = darken(skin, 0.9), mouth = "#8a4f47";
  // eyes: FLUSH at face-on and at profile; through the 3/4 range the eye FURTHEST from the camera is
  // pushed forward so it can't fold away into the receding head edge. This is CONTINUOUS in yaw, so it
  // holds at every angle while the model is freely rotated (not just the 8 iso steps), and it tapers
  // to zero at face-on (not needed) and at profile (would blob). Only active while the face hemisphere
  // is toward the camera. strength = |cos 2·yaw|: 0 at 45/135/225°, peaks (=1) at the 90/180° 3/4 views.
  const inFront = yaw >= Math.PI / 4 - 1e-3 && yaw <= 5 * Math.PI / 4 + 1e-3;
  const strength = inFront ? Math.abs(Math.cos(2 * yaw)) : 0;
  const leftFar = (Math.cos(yaw) + Math.sin(yaw)) > 0;   // the receding (far) eye at this yaw
  const FLUSH = 0.15, DEEP = -0.42;                       // front-y: flush vs fully protruded
  const prot = FLUSH + (DEEP - FLUSH) * strength;
  const lFront = leftFar ? prot : FLUSH;
  const rFront = leftFar ? FLUSH : prot;
  pushBox(faces, box(1.66, lFront, 15.72, 2.34, 0.2, 16.42, eyeW), null, 0, yaw, E, sx, sy);        // L eye white
  pushBox(faces, box(1.82, lFront - 0.02, 15.85, 2.2, 0.18, 16.28, eye), null, 0, yaw, E, sx, sy);  // L pupil
  pushBox(faces, box(2.66, rFront, 15.72, 3.34, 0.2, 16.42, eyeW), null, 0, yaw, E, sx, sy);        // R eye white
  pushBox(faces, box(2.8, rFront - 0.02, 15.85, 3.18, 0.18, 16.28, eye), null, 0, yaw, E, sx, sy);  // R pupil
  pushBox(faces, box(1.83, 0.1, 16.45, 2.37, 0.22, 16.6, brow), null, 0, yaw, E, sx, sy);    // L eyebrow
  pushBox(faces, box(2.63, 0.1, 16.45, 3.17, 0.22, 16.6, brow), null, 0, yaw, E, sx, sy);    // R eyebrow
  pushBox(faces, box(2.36, 0.02, 15.45, 2.64, 0.2, 15.95, nose), null, 0, yaw, E, sx, sy);   // nose (subtle bump)
  pushBox(faces, box(2.14, 0.1, 14.7, 2.86, 0.22, 14.88, mouth), null, 0, yaw, E, sx, sy);   // mouth
  // --- limbs (rigid, joint-rotated) — SLIM: ~0.8 wide × ~1.7 deep sticks (were full-depth slabs) ---
  pushBox(faces, box(0.25, 0.65, 8, 1.0, 2.35, 14, shirt), shoL, aL, yaw, E, sx, sy);  // left arm
  pushBox(faces, box(0.25, 0.65, 7.9, 1.0, 2.35, 8.7, skin), shoL, aL, yaw, E, sx, sy);// left hand
  pushBox(faces, box(4.0, 0.65, 8, 4.75, 2.35, 14, shirt), shoR, aR, yaw, E, sx, sy);  // right arm
  pushBox(faces, box(4.0, 0.65, 7.9, 4.75, 2.35, 8.7, skin), shoR, aR, yaw, E, sx, sy);// right hand
  pushBox(faces, box(1.45, 0.65, 2, 2.25, 2.35, 8, pants), hipL, thL, yaw, E, sx, sy); // left leg
  pushBox(faces, box(1.45, 0.6, 0, 2.3, 2.4, 2, boot), hipL, thL, yaw, E, sx, sy);     // left boot
  pushBox(faces, box(2.75, 0.65, 2, 3.55, 2.35, 8, pants), hipR, thR, yaw, E, sx, sy); // right leg
  pushBox(faces, box(2.7, 0.6, 0, 3.55, 2.4, 2, boot), hipR, thR, yaw, E, sx, sy);     // right boot

  faces.sort((a, b) => (a.d - b.d) || (a.z - b.z));
  for (const f of faces) {
    ctx.fillStyle = f.fill;
    ctx.beginPath();
    ctx.moveTo(f.pts[0].sx, f.pts[0].sy);
    for (let i = 1; i < 4; i++) ctx.lineTo(f.pts[i].sx, f.pts[i].sy);
    ctx.closePath();
    ctx.fill();
  }
}
