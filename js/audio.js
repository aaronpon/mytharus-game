// Procedural 8-bit sound effects — synthesized with the Web Audio API (no audio files).
// Tiny square/triangle/noise voices with quick envelopes give a chiptune feel. Call
// playSfx(name) at game events; the context is unlocked on the first user gesture.

let ctx = null, master = null, muted = false;
let noiseBuf = null;

function unlock() {
  if (ctx) { if (ctx.state === "suspended") ctx.resume(); return ctx; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    // 1s of white noise reused for percussive voices
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { ctx = null; }
  return ctx;
}
// unlock on first interaction (autoplay policy)
export function initAudio() {
  const go = () => { unlock(); window.removeEventListener("pointerdown", go); window.removeEventListener("keydown", go); };
  window.addEventListener("pointerdown", go); window.addEventListener("keydown", go);
}
export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.5; }
export function toggleMuted() { setMuted(!muted); return muted; }
export function isMuted() { return muted; }

// ---- voices ----
function tone(t, freq, dur, { type = "square", vol = 0.16, glide = 0, attack = 0.004 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * glide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function noise(t, dur, { vol = 0.18, freq = 1400, q = 0.9, sweep = 1 } = {}) {
  const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
  const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
  if (sweep !== 1) f.frequency.exponentialRampToValueAtTime(Math.max(80, freq * sweep), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master); src.start(t); src.stop(t + dur + 0.02);
}
// a little melody: notes = [[freqMul or hz, durSec], ...] from a base
function seq(t, base, notes, opts = {}) {
  let at = t;
  for (const [f, d] of notes) { tone(at, f < 40 ? base * f : f, d, opts); at += d; }
}

// ---- 8-bit SFX library ---- (each: function(t) scheduling its voices)
const A = 440;
const SFX = {
  // gathering / farming
  chop:    (t) => { noise(t, 0.09, { freq: 380, q: 0.7, vol: 0.22, sweep: 0.5 }); tone(t, 150, 0.1, { type: "triangle", vol: 0.12, glide: 0.6 }); },
  mine:    (t) => { noise(t, 0.07, { freq: 2200, q: 1.4, vol: 0.18 }); tone(t + 0.02, 320, 0.08, { glide: 0.7, vol: 0.1 }); },
  harvest: (t) => seq(t, A, [[660, 0.06], [880, 0.08]], { type: "triangle", vol: 0.14 }),
  plant:   (t) => tone(t, 240, 0.1, { type: "triangle", glide: 1.3, vol: 0.14 }),
  water:   (t) => noise(t, 0.22, { freq: 900, q: 0.5, vol: 0.12, sweep: 2.2 }),
  fish:    (t) => tone(t, 300, 0.18, { type: "sine", glide: 1.8, vol: 0.13 }),       // cast
  catch:   (t) => seq(t, A, [[523, 0.07], [659, 0.07], [784, 0.1]], { type: "square", vol: 0.14 }),
  cook:    (t) => { noise(t, 0.18, { freq: 1200, q: 0.4, vol: 0.1, sweep: 1.3 }); tone(t + 0.05, 500, 0.12, { type: "triangle", glide: 1.4, vol: 0.1 }); },
  fire:    (t) => noise(t, 0.3, { freq: 700, q: 0.3, vol: 0.13, sweep: 1.4 }),
  eat:     (t) => tone(t, 520, 0.12, { type: "triangle", glide: 0.6, vol: 0.14 }),
  // economy / ui
  coin:    (t) => seq(t, A, [[988, 0.05], [1319, 0.12]], { type: "square", vol: 0.13 }),
  buy:     (t) => seq(t, A, [[784, 0.06], [1047, 0.1]], { type: "square", vol: 0.13 }),
  levelup: (t) => seq(t, A, [[523, 0.09], [659, 0.09], [784, 0.09], [1047, 0.16]], { type: "square", vol: 0.15 }),
  click:   (t) => tone(t, 880, 0.04, { vol: 0.08 }),
  error:   (t) => seq(t, A, [[300, 0.09], [220, 0.13]], { type: "square", vol: 0.13 }),
  open:    (t) => seq(t, A, [[660, 0.05], [880, 0.07]], { type: "triangle", vol: 0.1 }),
  door:    (t) => { tone(t, 180, 0.14, { type: "triangle", glide: 0.7, vol: 0.13 }); noise(t, 0.1, { freq: 500, q: 0.5, vol: 0.08 }); },
  // combat
  swing:   (t) => noise(t, 0.08, { freq: 1600, q: 0.6, vol: 0.12, sweep: 0.4 }),
  hit:     (t) => { noise(t, 0.08, { freq: 800, q: 0.8, vol: 0.2 }); tone(t, 200, 0.08, { glide: 0.5, vol: 0.12 }); },
  mobhit:  (t) => { noise(t, 0.07, { freq: 600, q: 0.7, vol: 0.16 }); tone(t, 160, 0.07, { type: "triangle", glide: 0.6, vol: 0.1 }); },
  hurt:    (t) => { tone(t, 300, 0.16, { type: "sawtooth", glide: 0.45, vol: 0.16 }); noise(t, 0.1, { freq: 400, q: 0.5, vol: 0.1 }); },
  die:     (t) => seq(t, A, [[330, 0.1], [247, 0.1], [165, 0.22]], { type: "square", glide: 0.7, vol: 0.15 }),
  // mob voices (played on aggro/attack/death depending on caller)
  growl:   (t) => tone(t, 130, 0.22, { type: "sawtooth", glide: 0.7, vol: 0.16 }),         // wolf/bear/boar
  squish:  (t) => tone(t, 220, 0.16, { type: "sine", glide: 0.4, vol: 0.16 }),             // slime
  hiss:    (t) => noise(t, 0.22, { freq: 3000, q: 0.6, vol: 0.12, sweep: 0.7 }),           // snake
  rattle:  (t) => { for (let i = 0; i < 4; i++) noise(t + i * 0.04, 0.03, { freq: 2600, q: 2, vol: 0.1 }); }, // skeleton
  groan:   (t) => tone(t, 110, 0.32, { type: "sawtooth", glide: 0.85, vol: 0.15 }),        // zombie
  thud:    (t) => { tone(t, 80, 0.2, { type: "square", glide: 0.6, vol: 0.2 }); noise(t, 0.12, { freq: 200, q: 0.4, vol: 0.12 }); }, // golem
  boom:    (t) => { tone(t, 60, 0.35, { type: "square", glide: 0.6, vol: 0.22 }); noise(t, 0.25, { freq: 140, q: 0.3, vol: 0.16, sweep: 0.5 }); }, // giant
  roar:    (t) => { tone(t, 90, 0.4, { type: "sawtooth", glide: 1.6, vol: 0.2 }); noise(t, 0.3, { freq: 600, q: 0.4, vol: 0.14, sweep: 1.6 }); }, // dragon
  screech: (t) => { tone(t, 700, 0.28, { type: "sawtooth", glide: 2.2, vol: 0.16 }); noise(t, 0.2, { freq: 2400, q: 0.6, vol: 0.12 }); }, // demon
};

// map a mob type -> its voice
const MOB_VOICE = {
  wolf: "growl", bear: "growl", boar: "growl", slime: "squish", snake: "hiss",
  skeleton: "rattle", zombie: "groan", golem: "thud", giant: "boom", dragon: "roar", demon: "screech",
  chicken: "harvest", cow: "groan", sheep: "harvest", rabbit: "harvest",
};

export function playSfx(name) {
  if (muted || !name) return;
  const c = unlock(); if (!c) return;
  const fn = SFX[name]; if (!fn) return;
  try { fn(c.currentTime + 0.001); } catch { /* ignore audio glitches */ }
}
// play a mob's characteristic voice (falls back to a generic growl)
export function playMobSfx(type) { playSfx(MOB_VOICE[type] || "growl"); }
