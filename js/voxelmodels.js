// Voxel models for the mobs. Authored as filled boxes over a palette; coords are
// x = width, y = length (head toward HIGH y / front), z = up. Rendered + cached by
// voxel.js. `scale` sizes the sprite relative to the camera zoom.
//
// Detail technique (see the voxel-art skill): the renderer bakes AO gradients +
// hue-shifted shading + rim light per cube, so MODELS earn detail through (1) value
// variation across the form — darker back/legs, lighter belly/underside — and (2)
// small accent cubes: snouts, noses, ears + inner-ear, paws/claws, eyes, markings,
// manes, horns. Later boxes overwrite earlier ones, so paint base first, accents last.

export const MOB_MODELS = {
  wolf: {
    scale: 0.95,
    palette: { f: "#9aa0a2", d: "#54565c", l: "#c6cac6", m: "#34352f", n: "#17170f", e: "#0c0c0c", w: "#eceee8", k: "#6f716b" },
    boxes: [
      [1, 1, 0, 2, 2, 3, "d"], [4, 1, 0, 5, 2, 3, "d"], [1, 8, 0, 2, 9, 3, "d"], [4, 8, 0, 5, 9, 3, "d"], // legs (dark)
      [1, 1, 0, 2, 2, 0, "k"], [4, 1, 0, 5, 2, 0, "k"], [1, 8, 0, 2, 9, 0, "k"], [4, 8, 0, 5, 9, 0, "k"], // paws
      [1, 1, 4, 5, 9, 7, "f"],            // body
      [1, 1, 4, 5, 9, 4, "l"],            // light belly underside
      [1, 2, 7, 5, 8, 7, "d"],            // dark back band (saddle)
      [3, 3, 7, 3, 6, 7, "k"],            // spine ridge
      [1, 8, 4, 5, 9, 6, "w"],            // chest ruff
      [1, 9, 5, 5, 13, 10, "f"],          // head
      [1, 9, 9, 5, 12, 10, "d"],          // dark crown/forehead
      [2, 13, 6, 4, 14, 8, "m"],          // snout
      [2, 14, 7, 3, 14, 7, "n"],          // nose
      [1, 10, 10, 1, 11, 12, "f"], [5, 10, 10, 5, 11, 12, "f"], // ears
      [1, 10, 11, 1, 10, 11, "d"], [5, 10, 11, 5, 10, 11, "d"], // ear inner
      [1, 12, 8, 1, 12, 8, "e"], [5, 12, 8, 5, 12, 8, "e"],     // eyes
      [3, 0, 5, 3, 1, 8, "d"], [3, 0, 7, 3, 0, 8, "w"],         // tail + light tip
    ],
  },
  boar: {
    scale: 0.95,
    palette: { f: "#7a5538", d: "#46301f", l: "#9c7a5a", s: "#5c4030", t: "#efe6cc", e: "#140f0a", n: "#241a14", h: "#3a271a" },
    boxes: [
      [1, 1, 0, 2, 2, 2, "d"], [4, 1, 0, 5, 2, 2, "d"], [1, 8, 0, 2, 9, 2, "d"], [4, 8, 0, 5, 9, 2, "d"], // short legs
      [0, 1, 2, 5, 9, 7, "f"],            // stocky body
      [0, 1, 2, 5, 9, 2, "l"],            // lighter belly
      [1, 2, 7, 4, 8, 7, "h"],            // bristly spine
      [2, 3, 7, 3, 7, 7, "d"],            // dark mane stripe
      [0, 9, 2, 5, 13, 7, "f"],           // big low head
      [0, 9, 6, 5, 12, 7, "d"],           // dark brow
      [1, 13, 3, 4, 14, 5, "s"],          // flat snout
      [1, 14, 4, 4, 14, 4, "n"],          // snout disc
      [1, 13, 3, 1, 13, 3, "t"], [4, 13, 3, 4, 13, 3, "t"],     // tusks
      [0, 10, 7, 0, 11, 8, "h"], [5, 10, 7, 5, 11, 8, "h"],     // ears
      [1, 12, 5, 1, 12, 5, "e"], [4, 12, 5, 4, 12, 5, "e"],     // eyes
      [2, 0, 4, 3, 0, 5, "d"],            // tail stub
    ],
  },
  bear: {
    scale: 1.0,
    palette: { f: "#5f4029", d: "#3a261a", l: "#7a5638", m: "#9a7c5a", n: "#171009", e: "#e8c33a", c: "#caa66e" },
    boxes: [
      [1, 1, 0, 3, 3, 3, "d"], [5, 1, 0, 7, 3, 3, "d"], [1, 8, 0, 3, 10, 3, "d"], [5, 8, 0, 7, 10, 3, "d"], // thick legs
      [1, 1, 0, 3, 3, 0, "n"], [5, 1, 0, 7, 3, 0, "n"], [1, 8, 0, 3, 10, 0, "n"], [5, 8, 0, 7, 10, 0, "n"], // paws
      [0, 1, 3, 7, 10, 9, "f"],           // big body
      [0, 1, 3, 7, 10, 3, "l"],           // lighter belly
      [1, 2, 9, 6, 9, 9, "d"],            // dark back
      [1, 8, 9, 6, 10, 10, "d"],          // shoulder hump
      [1, 10, 5, 6, 14, 11, "f"],         // big head
      [1, 10, 10, 6, 13, 11, "d"],        // dark crown
      [2, 14, 6, 5, 15, 8, "m"],          // muzzle (lighter)
      [3, 15, 7, 4, 15, 8, "n"],          // nose
      [1, 11, 11, 2, 12, 12, "f"], [5, 11, 11, 6, 12, 12, "f"], // round ears
      [1, 11, 11, 1, 11, 11, "c"], [6, 11, 11, 6, 11, 11, "c"], // ear inner
      [2, 13, 8, 2, 13, 8, "e"], [5, 13, 8, 5, 13, 8, "e"],     // eyes
    ],
  },
  chicken: {
    scale: 0.82,
    palette: { w: "#f4f1e8", g: "#d6cfbc", b: "#e8a02a", o: "#c87a1a", c: "#d23b32", r: "#a82a24", e: "#141414" },
    boxes: [
      [1, 2, 0, 1, 2, 2, "b"], [3, 2, 0, 3, 2, 2, "b"], // legs
      [1, 1, 0, 1, 3, 0, "o"], [3, 1, 0, 3, 3, 0, "o"], // feet/claws
      [0, 1, 2, 4, 5, 6, "w"],            // body
      [0, 1, 2, 4, 5, 3, "g"],            // shaded underside
      [0, 2, 3, 0, 4, 5, "g"], [4, 2, 3, 4, 4, 5, "g"], // wings
      [0, 2, 4, 0, 4, 5, "w"], [4, 2, 4, 4, 4, 5, "w"], // wing highlight
      [1, 0, 5, 3, 0, 8, "g"], [2, 0, 7, 2, 0, 8, "w"], // tail + highlight
      [1, 5, 6, 3, 7, 9, "w"],            // head
      [2, 6, 9, 2, 7, 10, "c"], [2, 7, 10, 2, 7, 11, "r"], // comb
      [1, 7, 7, 3, 7, 7, "b"], [2, 8, 7, 2, 8, 7, "o"], // beak
      [2, 7, 6, 2, 7, 6, "c"],            // wattle
      [1, 6, 8, 1, 6, 8, "e"], [3, 6, 8, 3, 6, 8, "e"], // eyes
    ],
  },
  cow: {
    scale: 1.1,
    palette: { f: "#efe9dd", k: "#33271f", l: "#fbf7ef", m: "#caa090", p: "#e0aab0", h: "#d8cba8", e: "#0f0f0f", u: "#d99a9a" },
    boxes: [
      [1, 1, 0, 2, 2, 3, "k"], [4, 1, 0, 5, 2, 3, "k"], [1, 8, 0, 2, 9, 3, "k"], [4, 8, 0, 5, 9, 3, "k"], // legs (hooves)
      [0, 1, 3, 5, 9, 7, "f"],            // barrel body
      [0, 1, 3, 5, 9, 3, "l"],            // light belly
      [1, 2, 5, 3, 4, 7, "k"], [3, 6, 5, 4, 8, 7, "k"], // black patches
      [0, 3, 7, 1, 5, 7, "k"],            // top patch
      [2, 2, 2, 3, 3, 2, "u"],            // udder
      [1, 9, 4, 4, 13, 8, "f"],           // head
      [1, 12, 7, 4, 13, 8, "k"],          // forehead patch
      [1, 13, 4, 4, 14, 6, "m"],          // muzzle
      [2, 14, 5, 3, 14, 5, "p"],          // nostrils/snout
      [1, 12, 8, 1, 12, 9, "h"], [4, 12, 8, 4, 12, 9, "h"], // horns
      [0, 11, 6, 0, 12, 7, "f"], [5, 11, 6, 5, 12, 7, "f"], // ears
      [1, 12, 7, 1, 12, 7, "e"], [4, 12, 7, 4, 12, 7, "e"], // eyes
      [2, 0, 4, 2, 0, 6, "k"], [2, 0, 4, 2, 0, 4, "f"],     // tail + tuft
    ],
  },
  sheep: {
    scale: 0.96,
    palette: { w: "#f1ede2", c: "#fbf8f1", d: "#3b352f", g: "#5a544c", e: "#0f0f0f" },
    boxes: [
      [1, 1, 0, 2, 2, 2, "d"], [4, 1, 0, 5, 2, 2, "d"], [1, 7, 0, 2, 8, 2, "d"], [4, 7, 0, 5, 8, 2, "d"], // legs
      [0, 1, 2, 5, 8, 8, "w"],            // fluffy body
      [0, 1, 2, 5, 8, 2, "g"],            // shaded underside
      [0, 2, 8, 2, 4, 9, "c"], [3, 2, 8, 5, 4, 9, "c"], [1, 5, 8, 4, 7, 9, "c"], // wool bumps (highlight)
      [0, 5, 7, 1, 7, 8, "w"], [4, 5, 7, 5, 7, 8, "w"], // side wool
      [1, 8, 3, 4, 11, 7, "d"],           // dark face
      [1, 10, 7, 4, 11, 8, "c"],          // wool forelock
      [0, 9, 5, 0, 9, 6, "d"], [5, 9, 5, 5, 9, 6, "d"], // ears
      [1, 9, 5, 1, 9, 5, "e"], [4, 9, 5, 4, 9, 5, "e"], // eyes
      [2, 11, 4, 3, 11, 4, "g"],          // muzzle
      [2, 0, 4, 3, 0, 5, "c"],            // wool tail
    ],
  },
  rabbit: {
    scale: 0.66,
    palette: { f: "#a98a6a", d: "#7a5e42", b: "#efe9dd", p: "#d8889a", e: "#120f0a", n: "#caa07c" },
    boxes: [
      [1, 1, 0, 1, 3, 1, "f"], [3, 1, 0, 3, 3, 1, "f"], // hind feet
      [1, 5, 0, 1, 5, 1, "f"], [3, 5, 0, 3, 5, 1, "f"], // front paws
      [1, 1, 1, 3, 5, 4, "f"],            // body
      [1, 1, 1, 3, 5, 1, "b"],            // light belly
      [1, 1, 4, 3, 4, 4, "d"],            // darker back
      [1, 5, 1, 3, 5, 3, "b"],            // chest
      [1, 5, 3, 3, 8, 6, "f"],            // head
      [1, 7, 5, 3, 8, 6, "n"],            // light cheeks/brow
      [1, 6, 6, 1, 7, 9, "f"], [3, 6, 6, 3, 7, 9, "f"], // tall ears
      [1, 6, 7, 1, 6, 8, "p"], [3, 6, 7, 3, 6, 8, "p"], // ear inner
      [2, 8, 4, 2, 8, 4, "p"],            // nose
      [1, 7, 5, 1, 7, 5, "e"], [3, 7, 5, 3, 7, 5, "e"], // eyes
      [2, 0, 2, 2, 0, 3, "b"],            // cotton tail
    ],
  },
  slime: {
    scale: 0.82,
    palette: { g: "#5fb84a", d: "#3a8a30", l: "#8fe070", e: "#102018", m: "#1c3a26", s: "#d8ffd0" },
    boxes: [
      [0, 0, 0, 4, 4, 3, "g"],            // big blob base
      [0, 0, 0, 4, 4, 0, "d"],            // darker bottom
      [1, 1, 3, 3, 3, 4, "g"],            // rounded top
      [1, 1, 4, 2, 2, 4, "l"],            // top highlight
      [1, 3, 3, 1, 3, 3, "s"],            // glossy spot
      [2, 2, 1, 2, 2, 2, "d"],            // inner core
      [1, 3, 2, 1, 3, 2, "e"], [3, 3, 2, 3, 3, 2, "e"], // eyes
      [1, 4, 2, 1, 4, 2, "s"], [3, 4, 2, 3, 4, 2, "s"], // eye shine
      [2, 4, 1, 2, 4, 1, "m"],            // mouth
    ],
  },
  snake: {
    scale: 0.85,
    palette: { g: "#6aa83f", d: "#3f6b28", l: "#a8d070", b: "#d8d0a0", e: "#e8c33a", t: "#d23b32" },
    boxes: [
      [0, 1, 0, 5, 2, 1, "g"],            // coil — bottom
      [0, 2, 0, 1, 4, 1, "g"], [4, 2, 0, 5, 4, 1, "g"], // coil — sides
      [1, 4, 0, 4, 5, 1, "g"],            // coil — top
      [2, 1, 1, 3, 1, 1, "l"], [0, 2, 1, 0, 4, 1, "l"], // belly scales (light)
      [2, 2, 0, 3, 3, 1, "d"],            // inner coil
      [1, 1, 1, 4, 4, 1, "d"],            // scale pattern band
      [2, 5, 0, 3, 6, 3, "g"],            // neck rising
      [2, 5, 3, 3, 6, 3, "d"],            // neck band
      [1, 6, 2, 4, 7, 4, "g"],            // head
      [1, 6, 4, 4, 7, 4, "d"],            // head top
      [1, 6, 4, 1, 6, 4, "e"], [4, 6, 4, 4, 6, 4, "e"], // eyes
      [2, 7, 3, 3, 7, 3, "t"],            // tongue
    ],
  },
  skeleton: {
    scale: 1.0,
    palette: { b: "#dcd6c4", d: "#a8a290", w: "#efeae0", e: "#0a0a0a", s: "#86806e" },
    boxes: [
      [1, 2, 0, 1, 3, 3, "b"], [3, 2, 0, 3, 3, 3, "b"],   // leg bones
      [1, 2, 0, 1, 3, 0, "w"], [3, 2, 0, 3, 3, 0, "w"],   // foot bones
      [1, 2, 3, 3, 3, 5, "b"],                            // pelvis
      [1, 2, 4, 3, 3, 4, "s"],                            // pelvis shadow
      [2, 2, 5, 2, 3, 8, "b"],                            // spine
      [1, 2, 5, 3, 3, 5, "w"], [1, 2, 6, 3, 3, 6, "w"], [1, 2, 7, 3, 3, 7, "w"], // ribs (light)
      [1, 3, 5, 3, 3, 7, "s"],                            // rib gaps shadow
      [0, 2, 5, 0, 3, 8, "b"], [4, 2, 5, 4, 3, 8, "b"],   // arm bones
      [0, 2, 4, 0, 3, 5, "d"], [4, 2, 4, 4, 3, 5, "d"],   // hand bones
      [1, 2, 8, 3, 4, 11, "b"],                           // skull
      [1, 2, 8, 3, 4, 8, "s"],                            // skull base shadow
      [1, 3, 8, 3, 3, 9, "d"],                            // jaw line
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"],   // eye sockets
      [2, 4, 8, 2, 4, 8, "e"],                            // nasal cavity
    ],
  },
  zombie: {
    scale: 1.0,
    palette: { g: "#6a8a4a", d: "#4a6a32", l: "#85a35e", c: "#46566a", k: "#33405a", e: "#caf03a", b: "#2a1a12" },
    boxes: [
      [1, 2, 0, 1, 3, 3, "k"], [3, 2, 0, 3, 3, 3, "k"],   // trouser legs
      [1, 2, 0, 1, 3, 0, "b"], [3, 2, 0, 3, 3, 0, "b"],   // shoes
      [1, 2, 3, 3, 4, 8, "c"],                            // tattered shirt torso
      [1, 2, 3, 3, 4, 8, "c"], [2, 2, 4, 2, 2, 6, "k"],   // torn rip (dark)
      [1, 2, 7, 3, 4, 8, "g"],            // exposed chest/neck
      [0, 2, 5, 0, 5, 7, "g"], [4, 2, 5, 4, 5, 7, "g"],   // arms reaching forward
      [0, 5, 6, 0, 5, 6, "l"], [4, 5, 6, 4, 5, 6, "l"],   // hands (lighter)
      [1, 2, 8, 3, 4, 11, "g"],           // head
      [1, 2, 10, 3, 4, 11, "d"],          // dark hair/scalp
      [1, 4, 9, 3, 4, 10, "l"],           // lit brow/cheek
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"],   // glowing eyes
      [2, 4, 8, 2, 4, 8, "b"],            // mouth
    ],
  },
  golem: {
    scale: 1.18,
    palette: { s: "#8a8278", d: "#5e574e", t: "#9aa0a4", g: "#5a7a4a", g2: "#6f9a52", e: "#ffd84a" },
    boxes: [
      [1, 1, 0, 2, 3, 4, "s"], [4, 1, 0, 5, 3, 4, "s"],   // thick legs
      [1, 1, 0, 2, 3, 0, "d"], [4, 1, 0, 5, 3, 0, "d"],   // feet shadow
      [1, 1, 4, 5, 4, 10, "s"],           // big torso
      [1, 1, 4, 5, 4, 4, "d"],            // under-torso shadow
      [1, 1, 9, 5, 4, 10, "t"],           // lit top of torso
      [3, 1, 5, 3, 1, 9, "d"], [1, 1, 6, 5, 1, 6, "d"],   // body cracks
      [0, 1, 5, 0, 3, 9, "s"], [5, 1, 5, 5, 3, 9, "s"],   // arms
      [0, 1, 5, 0, 3, 5, "d"], [5, 1, 5, 5, 3, 5, "d"],   // fists shadow
      [2, 1, 10, 4, 3, 13, "s"],          // head
      [2, 1, 12, 4, 3, 13, "t"],          // lit brow
      [2, 3, 11, 2, 3, 11, "e"], [4, 3, 11, 4, 3, 11, "e"], // glowing eyes
      [1, 2, 7, 1, 3, 8, "g"], [5, 2, 6, 5, 3, 7, "g2"], [2, 4, 11, 3, 4, 12, "g"], // moss patches
    ],
  },
  giant: {
    scale: 1.4,
    palette: { f: "#b08a6a", d: "#8a6648", l: "#c6a484", c: "#6a4a3a", c2: "#553a2c", h: "#3a2a1a", e: "#120d08" },
    boxes: [
      [1, 2, 0, 2, 4, 6, "f"], [4, 2, 0, 5, 4, 6, "f"],   // legs
      [1, 2, 0, 2, 4, 0, "d"], [4, 2, 0, 5, 4, 0, "d"],   // feet
      [1, 2, 6, 5, 4, 8, "c"], [1, 2, 6, 5, 4, 6, "c2"],  // loincloth + shaded hem
      [1, 2, 8, 5, 4, 13, "f"],           // torso
      [1, 2, 8, 5, 4, 8, "d"],            // under-pec shadow
      [2, 4, 9, 4, 4, 11, "l"],           // lit chest
      [3, 2, 9, 3, 3, 12, "d"],           // ab/centre shadow
      [0, 2, 8, 0, 4, 13, "f"], [6, 2, 8, 6, 4, 13, "f"], // arms
      [0, 2, 8, 0, 4, 9, "d"], [6, 2, 8, 6, 4, 9, "d"],   // fists shadow
      [2, 2, 13, 4, 5, 16, "f"],          // head
      [2, 2, 16, 4, 4, 17, "h"], [2, 2, 15, 4, 2, 16, "h"], // hair + brow tuft
      [2, 5, 15, 4, 5, 15, "l"],          // lit forehead
      [2, 5, 14, 2, 5, 14, "e"], [4, 5, 14, 4, 5, 14, "e"], // eyes
      [3, 5, 13, 3, 5, 13, "d"],          // mouth/beard shadow
    ],
  },
  dragon: {
    scale: 1.3,
    palette: { r: "#a83a2a", d: "#7a2a1e", l: "#c85a3a", w: "#c8643a", wl: "#e08a52", t: "#e8a84a", e: "#f0d020", k: "#5a1d14" },
    boxes: [
      [1, 1, 0, 1, 2, 2, "d"], [4, 1, 0, 4, 2, 2, "d"], [1, 6, 0, 1, 7, 2, "d"], [4, 6, 0, 4, 7, 2, "d"], // 4 legs
      [1, 1, 0, 1, 2, 0, "k"], [4, 1, 0, 4, 2, 0, "k"], [1, 6, 0, 1, 7, 0, "k"], [4, 6, 0, 4, 7, 0, "k"], // claws
      [1, 1, 2, 4, 8, 6, "r"],            // body
      [1, 1, 2, 4, 8, 2, "k"],            // dark underbelly base
      [2, 2, 2, 3, 7, 2, "t"],            // belly scales (gold)
      [1, 1, 5, 4, 8, 6, "l"],            // lit upper back
      [2, 1, 6, 2, 2, 6, "d"], [2, 3, 6, 2, 4, 6, "d"], [2, 5, 6, 2, 6, 6, "d"], [2, 7, 6, 2, 8, 6, "d"], // back spikes
      [0, 3, 6, 0, 6, 9, "w"], [5, 3, 6, 5, 6, 9, "w"],   // wings (raised)
      [0, 5, 8, 0, 6, 9, "wl"], [5, 5, 8, 5, 6, 9, "wl"], // wing highlight
      [2, 8, 4, 3, 10, 7, "r"], [2, 8, 4, 3, 10, 4, "d"], // neck + underside
      [1, 10, 5, 4, 13, 8, "r"],          // head
      [1, 10, 7, 4, 12, 8, "l"],          // lit brow
      [2, 13, 5, 3, 14, 7, "d"],          // snout
      [2, 14, 6, 3, 14, 6, "t"],          // nostril ridge
      [1, 12, 8, 1, 12, 9, "k"], [4, 12, 8, 4, 12, 9, "k"], // horns
      [1, 12, 7, 1, 12, 7, "e"], [4, 12, 7, 4, 12, 7, "e"], // eyes
      [2, 0, 2, 3, 0, 4, "r"], [2, 0, 4, 3, 0, 4, "d"],   // tail base + spike
    ],
  },
  demon: {
    scale: 1.15,
    palette: { r: "#8a2a1e", d: "#4a160e", k: "#26100a", h: "#180a06", e: "#ffd23a", f: "#f08020" },
    boxes: [
      [1, 2, 0, 2, 3, 4, "d"], [3, 2, 0, 4, 3, 4, "d"],   // legs
      [1, 2, 0, 2, 3, 0, "k"], [3, 2, 0, 4, 3, 0, "k"],   // hooves
      [1, 2, 4, 4, 4, 9, "r"],                            // torso
      [1, 2, 4, 4, 4, 4, "k"],                            // belly shadow
      [2, 4, 6, 3, 4, 8, "f"],                            // glowing chest core
      [0, 2, 5, 0, 4, 9, "r"], [5, 2, 5, 5, 4, 9, "r"],   // arms
      [0, 2, 4, 0, 4, 5, "k"], [5, 2, 4, 5, 4, 5, "k"],   // claws
      [0, 1, 7, 0, 2, 10, "d"], [5, 1, 7, 5, 2, 10, "d"], // small back wings
      [1, 2, 9, 4, 4, 12, "r"],                           // head
      [1, 2, 11, 4, 4, 12, "d"],                          // dark brow
      [1, 4, 12, 1, 4, 14, "h"], [4, 4, 12, 4, 4, 14, "h"], // tall horns
      [1, 4, 10, 1, 4, 10, "e"], [4, 4, 10, 4, 4, 10, "e"], // glowing eyes
      [2, 4, 9, 3, 4, 9, "f"],                            // fiery mouth
      [2, 0, 3, 3, 0, 4, "d"], [2, 0, 4, 2, 0, 5, "d"],   // barbed tail
    ],
  },
  // ---- desert mobs (deep Dunes, RuneScape-flavoured) ----
  scarab: { // low iridescent beetle with a gold horn
    scale: 0.7,
    palette: { c: "#283a48", h: "#33586a", l: "#5fa6bc", s: "#161f27", g: "#c89a38", k: "#10161c", e: "#0a0a0a" },
    boxes: [
      [0, 1, 0, 0, 1, 0, "k"], [0, 3, 0, 0, 3, 0, "k"], [0, 5, 0, 0, 5, 0, "k"], // left legs
      [4, 1, 0, 4, 1, 0, "k"], [4, 3, 0, 4, 3, 0, "k"], [4, 5, 0, 4, 5, 0, "k"], // right legs
      [1, 1, 1, 3, 6, 2, "c"],            // carapace base
      [1, 2, 2, 3, 5, 3, "c"],            // domed shell
      [1, 2, 3, 3, 5, 3, "h"],            // iridescent top
      [2, 2, 3, 2, 5, 3, "s"],            // elytra split (dark centre line)
      [1, 3, 3, 1, 4, 3, "l"], [3, 3, 3, 3, 4, 3, "l"], // teal sheen highlights
      [1, 6, 1, 3, 7, 2, "c"],            // head
      [2, 7, 2, 2, 8, 3, "g"],            // gold horn (forward + up)
      [1, 6, 2, 1, 6, 2, "e"], [3, 6, 2, 3, 6, 2, "e"], // eyes
    ],
  },
  scorpion: { // narrow segmented body, big raised claws out front, a tail arching high to a red stinger
    scale: 0.9,
    palette: { t: "#b88840", d: "#7a5828", l: "#d8aa5c", k: "#3a2a14", c: "#caa050", s: "#9a1f16", e: "#0a0a0a" },
    boxes: [
      [0, 3, 0, 0, 3, 0, "k"], [0, 4, 0, 0, 4, 0, "k"], [0, 5, 0, 0, 5, 0, "k"], // left legs
      [4, 3, 0, 4, 3, 0, "k"], [4, 4, 0, 4, 4, 0, "k"], [4, 5, 0, 4, 5, 0, "k"], // right legs
      [1, 2, 1, 3, 6, 2, "t"],            // abdomen
      [1, 2, 2, 3, 6, 2, "l"],            // lit top
      [1, 3, 2, 3, 3, 2, "d"], [1, 5, 2, 3, 5, 2, "d"], // segment seams
      [1, 6, 1, 3, 8, 2, "t"],            // head/thorax (front)
      [0, 7, 1, 0, 8, 1, "t"], [4, 7, 1, 4, 8, 1, "t"], // pincer arms out to the sides
      [0, 8, 1, 1, 9, 2, "c"], [3, 8, 1, 4, 9, 2, "c"], // big raised claws (pincers)
      [0, 9, 2, 0, 9, 2, "d"], [4, 9, 2, 4, 9, 2, "d"], // claw pincer-gap shadow
      [2, 1, 2, 2, 1, 4, "t"],            // tail rising at the back
      [2, 1, 4, 2, 2, 5, "t"],            // tail apex (high over the back)
      [2, 2, 5, 2, 3, 5, "t"],            // tail curling forward
      [2, 3, 4, 2, 3, 5, "s"],            // red stinger (down-forward)
      [1, 7, 2, 1, 7, 2, "e"], [3, 7, 2, 3, 7, 2, "e"], // eyes
    ],
  },
  mummy: { // bandaged humanoid, shambling arms forward, glowing eyes (built like the zombie)
    scale: 1.0,
    palette: { b: "#d8cdb0", d: "#a89a78", l: "#ece4cc", g: "#8a7c5c", e: "#6ad0e0", k: "#3a3020" },
    boxes: [
      [1, 2, 0, 1, 3, 3, "b"], [3, 2, 0, 3, 3, 3, "b"], // legs
      [1, 2, 0, 1, 3, 0, "d"], [3, 2, 0, 3, 3, 0, "d"], // feet
      [1, 2, 3, 3, 4, 8, "b"],            // torso
      [2, 2, 5, 2, 4, 5, "g"], [1, 3, 6, 3, 3, 6, "g"], // bandage-gap shadows
      [1, 4, 7, 3, 4, 8, "l"],            // lit chest
      [0, 2, 5, 0, 5, 7, "b"], [4, 2, 5, 4, 5, 7, "b"], // arms reaching forward
      [0, 5, 6, 0, 5, 6, "l"], [4, 5, 6, 4, 5, 6, "l"], // hands
      [2, 1, 3, 2, 1, 6, "d"],            // a loose bandage strip dangling
      [1, 2, 8, 3, 4, 11, "b"],           // head
      [1, 2, 10, 3, 4, 10, "d"],          // wrap band
      [1, 4, 9, 3, 4, 10, "l"],           // lit brow
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"], // glowing eyes
    ],
  },
  bandit: { // robed desert raider with a keffiyeh head-wrap + a raised curved blade
    scale: 1.0,
    palette: { r: "#9a7340", d: "#6e5028", l: "#b89058", h: "#3a4a5a", hd: "#28333f", s: "#c8a878", m: "#b9bec2", e: "#0a0a0a" },
    boxes: [
      [1, 2, 0, 3, 4, 3, "r"],            // flared robe base
      [1, 2, 0, 3, 4, 0, "d"],            // hem shadow
      [1, 2, 3, 3, 4, 8, "r"],            // tunic torso
      [1, 2, 5, 3, 4, 5, "d"],            // belt
      [1, 4, 6, 3, 4, 7, "l"],            // lit chest
      [0, 2, 5, 0, 4, 8, "r"], [4, 2, 5, 4, 4, 8, "r"], // arms
      [0, 4, 5, 0, 4, 5, "s"],            // left hand
      [4, 2, 8, 4, 4, 12, "m"], [4, 4, 12, 5, 4, 13, "m"], // raised curved blade (right)
      [1, 2, 8, 3, 4, 10, "s"],           // head (skin)
      [1, 2, 10, 3, 4, 11, "h"],          // keffiyeh crown
      [1, 2, 8, 1, 4, 10, "h"], [3, 2, 8, 3, 4, 10, "h"], // wrap side-drapes
      [1, 4, 10, 3, 4, 11, "hd"],         // wrap front band
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"], // eyes (face slit)
    ],
  },
  // ---- expansion mobs (cave / snow / wild / dunes) ----
  bat: { // legless cave flyer (floats like the slime) — wide flat wing slabs, pointed ears, red eyes
    scale: 0.6,
    palette: { f: "#4a4055", d: "#2f2a3a", w: "#6a5f80", e: "#e04040" },
    boxes: [
      [3, 1, 2, 5, 4, 5, "f"],            // floating body (held off the ground)
      [3, 1, 2, 5, 4, 2, "d"],            // dark underside
      [3, 1, 5, 5, 3, 5, "d"],            // dark back
      [0, 1, 4, 2, 4, 4, "w"], [6, 1, 4, 8, 4, 4, "w"], // wide flat wing slabs
      [0, 1, 4, 0, 4, 4, "d"], [8, 1, 4, 8, 4, 4, "d"], // wing tips (dark)
      [3, 4, 3, 5, 6, 6, "f"],            // oversized head, forward
      [3, 4, 6, 5, 5, 6, "d"],            // dark crown
      [3, 5, 6, 3, 5, 7, "f"], [5, 5, 6, 5, 5, 7, "f"], // pointed ears
      [4, 6, 3, 4, 6, 3, "d"],            // muzzle notch
      [3, 6, 4, 3, 6, 4, "e"], [5, 6, 4, 5, 6, 4, "e"], // red eyes
    ],
  },
  spider: { // built like the scarab — 8 single-voxel legs, bulbous abdomen w/ a red hourglass, eye cluster
    scale: 0.8,
    palette: { c: "#26222c", d: "#15121a", h: "#3a3442", r: "#c0392b", e: "#b02020", k: "#0e0c12" },
    boxes: [
      [0, 1, 0, 0, 1, 0, "k"], [0, 3, 0, 0, 3, 0, "k"], [1, 5, 0, 1, 5, 0, "k"], [1, 7, 0, 1, 7, 0, "k"], // left legs
      [6, 1, 0, 6, 1, 0, "k"], [6, 3, 0, 6, 3, 0, "k"], [5, 5, 0, 5, 5, 0, "k"], [5, 7, 0, 5, 7, 0, "k"], // right legs
      [1, 0, 1, 5, 3, 3, "c"],            // bulbous 3+ wide abdomen (rear)
      [1, 0, 1, 5, 3, 1, "d"],            // dark underside
      [2, 1, 3, 4, 2, 3, "h"],            // chitin top sheen
      [2, 0, 3, 2, 0, 3, "r"], [4, 0, 3, 4, 0, 3, "r"], [3, 1, 3, 3, 1, 3, "r"], [2, 2, 3, 2, 2, 3, "r"], [4, 2, 3, 4, 2, 3, "r"], // red hourglass mark
      [2, 4, 1, 4, 6, 2, "c"],            // cephalothorax
      [2, 6, 1, 4, 8, 3, "c"],            // head (front)
      [2, 6, 3, 4, 8, 3, "d"],            // dark crown
      [3, 8, 1, 3, 8, 1, "k"],            // fang gap
      [2, 8, 1, 2, 8, 2, "e"], [4, 8, 1, 4, 8, 2, "e"], // 2x2 eye cluster
    ],
  },
  treant: { // golem-built walking tree — bark trunk w/ dark crack stripes, branch arms, leafy crown
    scale: 1.25,
    palette: { b: "#6b4e2e", d: "#3f2c16", t: "#8a6a42", g: "#4e7a2e", g2: "#6aa23e", e: "#e8a020" },
    boxes: [
      [1, 1, 0, 2, 3, 3, "b"], [4, 1, 0, 5, 3, 3, "b"],   // bark legs
      [1, 1, 0, 2, 3, 0, "d"], [4, 1, 0, 5, 3, 0, "d"],   // root feet (dark)
      [1, 1, 4, 5, 4, 10, "b"],           // trunk torso
      [1, 1, 4, 5, 4, 4, "d"],            // under-trunk shadow
      [1, 1, 10, 5, 4, 10, "t"],          // lit top ring
      [2, 4, 5, 2, 4, 8, "d"], [4, 4, 6, 4, 4, 9, "d"],   // dark crack stripes (front)
      [3, 1, 5, 3, 1, 9, "d"],            // crack stripe (back)
      [0, 1, 6, 0, 3, 11, "b"], [6, 1, 6, 6, 3, 11, "b"], // branch arms
      [0, 1, 11, 0, 3, 12, "g"], [6, 1, 11, 6, 3, 12, "g"], // leaf tufts on the arms
      [2, 1, 11, 4, 3, 12, "b"],          // head stump
      [1, 0, 13, 5, 4, 15, "g"],          // leafy canopy crown
      [1, 1, 15, 5, 3, 15, "g2"], [2, 0, 14, 2, 0, 14, "g2"], // lit leaves
      [2, 3, 12, 2, 3, 12, "e"], [4, 3, 12, 4, 3, 12, "e"],   // amber eyes
    ],
  },
  yeti: { // giant-built snow ape — white fur, dark face plate, ice-blue eyes, big fists
    scale: 1.3,
    palette: { w: "#dfe8ee", d: "#a8b8c2", l: "#f4f8fa", k: "#3a4550", e: "#5ad0f0", n: "#242e38" },
    boxes: [
      [1, 2, 0, 2, 4, 4, "w"], [4, 2, 0, 5, 4, 4, "w"],   // legs
      [1, 2, 0, 2, 4, 0, "n"], [4, 2, 0, 5, 4, 0, "n"],   // dark feet
      [1, 2, 5, 5, 4, 12, "w"],           // broad furry torso
      [1, 2, 5, 5, 4, 5, "d"],            // under-torso shade
      [1, 2, 6, 5, 2, 11, "d"],           // dark back band
      [2, 4, 6, 4, 4, 10, "l"],           // lit chest fur
      [0, 2, 4, 0, 4, 12, "w"], [6, 2, 4, 6, 4, 12, "w"], // long arms
      [0, 2, 4, 0, 4, 5, "d"], [6, 2, 4, 6, 4, 5, "d"],   // big fists (shaded)
      [2, 2, 13, 4, 4, 16, "w"],          // head
      [2, 4, 13, 4, 4, 15, "k"],          // dark face plate
      [2, 2, 16, 4, 4, 16, "l"],          // snow-lit crown
      [2, 4, 15, 4, 4, 15, "w"],          // fur brow over the plate
      [3, 4, 13, 3, 4, 13, "n"],          // mouth
      [2, 4, 14, 2, 4, 14, "e"], [4, 4, 14, 4, 4, 14, "e"], // ice-blue eyes
    ],
  },
  cobra: { // snake-built — coiled base, tall raised neck w/ flared hood slabs, yellow chest, red eyes
    scale: 0.9,
    palette: { g: "#5a8a34", d: "#33591e", l: "#8ab858", y: "#e0c050", e: "#d03030" },
    boxes: [
      [0, 1, 0, 5, 2, 1, "g"],            // coil — bottom
      [0, 2, 0, 1, 4, 1, "g"], [4, 2, 0, 5, 4, 1, "g"], // coil — sides
      [1, 4, 0, 4, 5, 1, "g"],            // coil — top
      [2, 1, 1, 3, 1, 1, "l"], [0, 2, 1, 0, 4, 1, "l"], // belly scales (light)
      [2, 2, 0, 3, 3, 1, "d"],            // inner coil
      [1, 1, 1, 4, 4, 1, "d"],            // scale pattern band
      [2, 5, 0, 3, 6, 5, "g"],            // raised neck (taller than the snake's)
      [2, 6, 1, 3, 6, 4, "y"],            // yellow chest up the front of the neck
      [1, 6, 5, 4, 7, 7, "g"],            // head
      [1, 6, 7, 4, 7, 7, "d"],            // head top
      [0, 6, 2, 0, 7, 6, "g"], [5, 6, 2, 5, 7, 6, "g"], // flared hood (2 flat slabs)
      [0, 7, 3, 0, 7, 5, "l"], [5, 7, 3, 5, 7, 5, "l"], // hood pattern (light front)
      [0, 6, 2, 0, 7, 2, "d"], [5, 6, 2, 5, 7, 2, "d"], // hood lower edge (dark)
      [2, 7, 5, 3, 7, 5, "d"],            // snout shadow
      [1, 7, 6, 1, 7, 6, "e"], [4, 7, 6, 4, 7, 6, "e"], // red eyes
    ],
  },
  imp: { // mini-demon — stubby legs, glowing belly, oversized horned head, barbed tail
    scale: 0.75,
    palette: { r: "#b04830", d: "#6e2a18", k: "#3a140c", e: "#ffd23a", f: "#f08030" },
    boxes: [
      [1, 2, 0, 2, 3, 1, "d"], [3, 2, 0, 4, 3, 1, "d"],   // stubby legs
      [1, 2, 0, 2, 3, 0, "k"], [3, 2, 0, 4, 3, 0, "k"],   // hooves
      [1, 2, 2, 4, 4, 5, "r"],            // torso
      [1, 2, 2, 4, 4, 2, "k"],            // belly shadow
      [2, 4, 3, 3, 4, 4, "f"],            // glowing belly core
      [0, 2, 3, 0, 4, 5, "r"], [5, 2, 3, 5, 4, 5, "r"],   // arms
      [0, 2, 3, 0, 4, 3, "k"], [5, 2, 3, 5, 4, 3, "k"],   // claws
      [0, 2, 5, 5, 4, 9, "r"],            // oversized head
      [0, 2, 8, 5, 4, 9, "d"],            // dark brow/crown
      [1, 3, 9, 1, 3, 10, "k"], [4, 3, 9, 4, 3, 10, "k"], // 2-voxel horns
      [2, 4, 6, 3, 4, 6, "f"],            // fiery grin
      [1, 4, 7, 1, 4, 7, "e"], [4, 4, 7, 4, 4, 7, "e"],   // glowing eyes
      [2, 0, 2, 3, 0, 3, "d"], [2, 0, 3, 2, 0, 4, "k"],   // barbed tail
    ],
  },
  necromancer: { // robed caster (bandit/mummy-built) — flared robe, bone-trim collar, deep hood w/ cyan eyes, staff
    scale: 1.05,
    palette: { r: "#3a2a4e", d: "#251a34", l: "#4f3d72", b: "#dcd6c4", k: "#0d0816", e: "#50e8e0", w: "#5a4630" },
    boxes: [
      [1, 2, 0, 3, 4, 3, "r"],            // flared robe base
      [1, 2, 0, 3, 4, 0, "d"],            // hem shadow
      [1, 2, 3, 3, 4, 8, "r"],            // robe torso
      [1, 2, 5, 3, 4, 5, "d"],            // rope belt
      [1, 4, 6, 3, 4, 7, "l"],            // lit chest panel
      [0, 2, 5, 0, 4, 8, "r"], [4, 2, 5, 4, 4, 8, "r"],   // sleeved arms
      [0, 4, 5, 0, 4, 5, "b"],            // bone hand (left)
      [4, 3, 0, 4, 3, 10, "w"],           // gnarled staff (right)
      [4, 3, 11, 4, 3, 12, "b"],          // skull atop the staff
      [1, 2, 8, 3, 4, 8, "b"],            // bone-trim collar
      [1, 2, 9, 3, 4, 11, "r"],           // deep hood
      [1, 2, 9, 1, 3, 11, "d"], [3, 2, 9, 3, 3, 11, "d"], // hood side shade
      [1, 4, 9, 3, 4, 10, "k"],           // hood void (face in shadow)
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"],   // glowing cyan eyes
    ],
  },
  pharaoh: { // royal mummy boss — gold nemes w/ lapis stripes, gold chest plate, kilt, crook + flail
    scale: 1.35,
    palette: { b: "#d8cdb0", d: "#a89a78", g: "#e8c33a", g2: "#b8922a", u: "#2a50a8", s: "#c8a878", e: "#6ad0e0" },
    boxes: [
      [1, 2, 0, 1, 3, 3, "b"], [3, 2, 0, 3, 3, 3, "b"],   // bandaged legs
      [1, 2, 0, 1, 3, 0, "d"], [3, 2, 0, 3, 3, 0, "d"],   // feet
      [1, 2, 3, 3, 4, 5, "g"],            // golden kilt
      [1, 2, 3, 3, 4, 3, "g2"],           // kilt hem shade
      [2, 4, 3, 2, 4, 5, "u"],            // lapis kilt stripe
      [1, 2, 5, 3, 4, 8, "b"],            // bandaged torso
      [1, 4, 6, 3, 4, 8, "g"],            // gold chest plate
      [2, 4, 6, 2, 4, 7, "u"],            // lapis inlay
      [0, 2, 5, 0, 4, 7, "b"], [4, 2, 5, 4, 4, 7, "b"],   // arms
      [1, 2, 8, 3, 4, 10, "s"],           // head
      [2, 4, 8, 2, 4, 8, "g2"],           // royal false beard
      [1, 2, 10, 3, 4, 11, "g"],          // nemes crown
      [0, 2, 8, 0, 3, 10, "g"], [4, 2, 8, 4, 3, 10, "g"], // nemes side drapes
      [0, 2, 9, 0, 2, 10, "u"], [4, 2, 9, 4, 2, 10, "u"], // lapis stripes on the drapes
      [1, 4, 11, 3, 4, 11, "u"],          // lapis brow band
      [2, 4, 12, 2, 4, 12, "g"],          // uraeus (cobra crest)
      [0, 4, 7, 0, 4, 11, "g2"], [0, 5, 11, 0, 5, 11, "g"], // crook (left) + hooked head
      [4, 4, 7, 4, 4, 10, "g2"], [4, 5, 9, 4, 5, 10, "u"],  // flail (right) + lapis strands
      [1, 4, 9, 1, 4, 9, "e"], [3, 4, 9, 3, 4, 9, "e"],   // glowing eyes
    ],
  },
  obsidian: { // golem-built boss — near-black volcanic glass, orange magma seams, furnace eyes, shoulder slabs
    scale: 1.5,
    palette: { s: "#221e2a", d: "#120e18", t: "#3a3444", m: "#f07020", m2: "#c04818", e: "#ffa020" },
    boxes: [
      [1, 1, 0, 2, 3, 4, "s"], [4, 1, 0, 5, 3, 4, "s"],   // thick glass legs
      [1, 1, 0, 2, 3, 0, "d"], [4, 1, 0, 5, 3, 0, "d"],   // feet shadow
      [1, 3, 2, 1, 3, 2, "m2"], [5, 3, 2, 5, 3, 2, "m2"], // magma glints at the knees
      [1, 1, 5, 5, 4, 11, "s"],           // massive torso
      [1, 1, 5, 5, 4, 5, "d"],            // under-torso shadow
      [1, 1, 11, 5, 4, 11, "t"],          // lit glass top
      [3, 4, 6, 3, 4, 10, "m"],           // magma seam (chest, vertical)
      [1, 4, 8, 5, 4, 8, "m2"],           // magma seam (chest, horizontal)
      [3, 1, 6, 3, 1, 9, "m2"],           // magma seam (back)
      [0, 1, 5, 0, 3, 10, "s"], [6, 1, 5, 6, 3, 10, "s"], // arms
      [0, 1, 5, 0, 3, 6, "d"], [6, 1, 5, 6, 3, 6, "d"],   // heavy fists (dark)
      [0, 0, 10, 1, 4, 11, "d"], [5, 0, 10, 6, 4, 11, "d"], // shoulder slabs
      [2, 1, 12, 4, 3, 15, "s"],          // head
      [2, 1, 14, 4, 3, 15, "t"],          // lit brow
      [3, 3, 12, 3, 3, 12, "m"],          // molten mouth
      [2, 3, 13, 2, 3, 13, "e"], [4, 3, 13, 4, 3, 13, "e"], // furnace eyes
    ],
  },
};

// Leg height per model: voxels with z < legH are treated as LEGS and animated into a
// walk cycle (lift + fore/aft swing) by voxel.js. 0 = legless (slime/snake — body only).
export const LEG_H = {
  wolf: 4, boar: 2, bear: 3, chicken: 2, cow: 3, sheep: 2, rabbit: 1, slime: 0, snake: 0,
  skeleton: 3, zombie: 3, golem: 4, giant: 6, dragon: 2, demon: 4,
  scarab: 1, scorpion: 1, mummy: 3, bandit: 3,
  bat: 0, spider: 1, treant: 4, yeti: 5, cobra: 0, imp: 2, necromancer: 3, pharaoh: 3, obsidian: 5,
};

// NPC voxel models (rendered via voxelSprite, face=2). Front faces LOW model-y (the camera).
export const NPC_MODELS = {
  // Elder Rowan — a hooded robed sage with a grey beard and a gemmed staff
  rowan: {
    scale: 1,
    palette: {
      r: "#46597e", rd: "#394966", h: "#323f5a", s: "#c89d73",
      b: "#e6e0d3", g: "#d8b033", w: "#6e4c2c", c: "#8fe3ef", k: "#221a12",
    },
    boxes: [
      // robe (flared base -> body)
      [3, 2, 0, 10, 7, 2, "r"], [4, 2, 2, 9, 7, 7, "r"], [4, 2, 7, 9, 6, 12, "r"],
      [4, 1, 6, 9, 6, 7, "g"],             // gold sash belt
      // sleeves + hands
      [3, 3, 6, 4, 6, 11, "r"], [3, 3, 5, 4, 6, 6, "rd"],
      [9, 3, 6, 10, 6, 11, "r"], [9, 3, 5, 10, 6, 6, "rd"],
      [3, 3, 4, 4, 5, 5, "s"], [9, 3, 4, 10, 5, 5, "s"],
      // neck + head
      [6, 3, 12, 7, 6, 13, "s"], [5, 3, 13, 8, 6, 16, "s"],
      [5, 3, 15, 5, 3, 15, "k"], [7, 3, 15, 7, 3, 15, "k"], // eyes (front)
      // beard — the elder's signature, proud of the robe (chin -> chest)
      [5, 1, 8, 8, 1, 13, "b"], [6, 1, 7, 7, 1, 8, "b"], [5, 1, 13, 8, 1, 14, "b"],
      // hair top + back
      [5, 3, 16, 8, 6, 17, "b"], [5, 5, 13, 8, 6, 16, "b"],
      // hood (frames the face: sides, back, crown)
      [4, 3, 13, 4, 6, 19, "h"], [9, 3, 13, 9, 6, 19, "h"],
      [4, 5, 16, 9, 7, 20, "h"], [5, 5, 17, 8, 6, 19, "h"], [5, 5, 20, 8, 6, 21, "h"],
      // staff + glowing gem
      [11, 4, 0, 12, 5, 19, "w"], [11, 4, 19, 12, 5, 21, "c"],
    ],
  },
};
