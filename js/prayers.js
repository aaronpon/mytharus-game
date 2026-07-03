// Shared Prayer data — dependency-free, imported by BOTH the client (js/main.js) and the
// server (server/index.js). The index of each entry in this array IS its bit in the Player
// `prayers` uint8 bitmask (≤8 prayers), and `id` is the wire id for `pray_toggle {id}`.
// `drain` = prayer points consumed per second while active (server-side).
export const PRAYERS = [
  { id: "thickskin", name: "Thick Skin",         level: 1,  drain: 0.3, effect: "defence",  mag: 0.05 }, // -5% dmg taken
  { id: "burst",     name: "Burst of Strength",  level: 4,  drain: 0.5, effect: "strength", mag: 0.05 }, // +5% dmg dealt
  { id: "clarity",   name: "Clarity of Thought", level: 7,  drain: 0.5, effect: "accuracy", mag: 0.05 }, // +5% accuracy
  { id: "rockskin",  name: "Rock Skin",          level: 10, drain: 0.6, effect: "defence",  mag: 0.10 }, // -10% dmg taken
  { id: "superstr",  name: "Superhuman Str",     level: 13, drain: 0.7, effect: "strength", mag: 0.10 }, // +10% dmg dealt
  { id: "restore",   name: "Rapid Restore",      level: 19, drain: 0.4, effect: "restore",  mag: 2.0  }, // 2x HP regen rate
  { id: "protmelee", name: "Protect from Melee", level: 43, drain: 1.0, effect: "protect",  mag: 0.40 }, // -40% mob+PvP dmg
];
