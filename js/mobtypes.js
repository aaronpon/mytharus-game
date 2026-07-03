// Mob definitions — shared by the client (rendering labels/feedback) and the
// server (the authoritative simulation). Keep dependency-free.
//
// speed: tiles/sec · aggro: chase radius (0 = passive) · hp · dmg: per hit ·
// attackCd: seconds between hits · meat: loot dropped on kill · passive: flees instead
// of attacking · fleeRange: flee radius for passive mobs.
export const MOB_TYPES = {
  wolf:    { speed: 2.3, aggro: 6.5, hp: 30, dmg: 7,  attackCd: 1.1, meat: 1, label: "Wolf",    blood: "#8a8f8c" },
  boar:    { speed: 2.0, aggro: 5.0, hp: 45, dmg: 10, attackCd: 1.3, meat: 2, label: "Boar",    blood: "#6b4a32" },
  bear:    { speed: 1.7, aggro: 5.5, hp: 75, dmg: 17, attackCd: 1.5, meat: 3, label: "Bear",    blood: "#5a3d28" },
  chicken: { speed: 2.7, aggro: 0,   hp: 8,  dmg: 0,  attackCd: 1,   meat: 1, label: "Chicken", blood: "#f2efe6", passive: true, fleeRange: 5 },
  cow:     { speed: 1.3, aggro: 0,   hp: 30, dmg: 0,  attackCd: 1,   meat: 4, label: "Cow",     blood: "#efe9dd", passive: true, fleeRange: 3 },
  sheep:   { speed: 1.5, aggro: 0,   hp: 40, dmg: 0,  attackCd: 1,   meat: 2, label: "Sheep",   blood: "#f1ede2", passive: true, fleeRange: 4 },
  rabbit:  { speed: 3.3, aggro: 0,   hp: 6,  dmg: 0,  attackCd: 1,   meat: 1, label: "Rabbit",  blood: "#a98a6a", passive: true, fleeRange: 7 },
  slime:   { speed: 1.4, aggro: 5.0, hp: 25, dmg: 6,  attackCd: 1.2, meat: 0, label: "Slime",   blood: "#5fb84a" },
  snake:   { speed: 2.6, aggro: 5.5, hp: 18, dmg: 9,  attackCd: 1.0, meat: 1, label: "Snake",   blood: "#6aa83f" },
  // ---- tougher monsters ----
  skeleton:{ speed: 2.4, aggro: 6.5, hp: 35,  dmg: 9,  attackCd: 1.0, meat: 1, label: "Skeleton", blood: "#dcd6c4" },
  zombie:  { speed: 1.4, aggro: 5.0, hp: 55,  dmg: 12, attackCd: 1.4, meat: 2, label: "Zombie",   blood: "#6a8a4a" },
  golem:   { speed: 1.0, aggro: 4.5, hp: 160, dmg: 26, attackCd: 1.8, meat: 2, label: "Stone Golem", blood: "#8a8278" },
  giant:   { speed: 1.3, aggro: 5.5, hp: 220, dmg: 34, attackCd: 1.9, meat: 5, label: "Giant",    blood: "#b08a6a" },
  dragon:  { speed: 2.6, aggro: 8.0, hp: 320, dmg: 45, attackCd: 1.3, meat: 6, label: "Dragon",   blood: "#a83a2a" },
  demon:   { speed: 2.8, aggro: 8.0, hp: 180, dmg: 38, attackCd: 1.1, meat: 4, label: "Demon",    blood: "#8a2a1e" },
  // ---- desert mobs (deep Dunes) ----
  scarab:   { speed: 2.5, aggro: 5.5, hp: 22,  dmg: 6,  attackCd: 1.0, meat: 0, label: "Scarab",         blood: "#3a586a" },
  scorpion: { speed: 2.2, aggro: 6.0, hp: 42,  dmg: 13, attackCd: 1.1, meat: 1, label: "Giant Scorpion", blood: "#b88840" },
  bandit:   { speed: 2.3, aggro: 6.5, hp: 58,  dmg: 14, attackCd: 1.0, meat: 2, label: "Desert Bandit",  blood: "#9a7340" },
  mummy:    { speed: 1.3, aggro: 5.5, hp: 80,  dmg: 16, attackCd: 1.5, meat: 2, label: "Mummy",          blood: "#d8cdb0" },
  // ---- expansion mobs ----
  // Optional data fields (the server interprets): drops[{id,n:[min,max],p}] · range (ranged bite
  // dist) · cowardly (flee at hp<30%) · summons · boss · respawnMs.
  bat:      { speed: 3.0, aggro: 5.0, hp: 12,  dmg: 4,  attackCd: 0.9, meat: 0, label: "Cave Bat",       blood: "#4a4055" },
  spider:   { speed: 2.6, aggro: 6.0, hp: 28,  dmg: 8,  attackCd: 0.9, meat: 0, label: "Giant Spider",   blood: "#3a3f2a", drops: [{ id: "silk", n: [1, 2], p: 0.6 }] },
  treant:   { speed: 0.9, aggro: 4.0, hp: 95,  dmg: 14, attackCd: 1.7, meat: 0, label: "Treant",         blood: "#6a8a3a", drops: [{ id: "wood", n: [2, 4], p: 1.0 }] },
  yeti:     { speed: 1.6, aggro: 6.0, hp: 140, dmg: 20, attackCd: 1.6, meat: 3, label: "Yeti",           blood: "#dfe8ee", drops: [{ id: "pelt", n: [1, 1], p: 0.6 }] },
  cobra:    { speed: 2.4, aggro: 6.5, hp: 30,  dmg: 11, attackCd: 1.4, meat: 1, label: "Spitting Cobra", blood: "#7a9a3a", range: 4, drops: [{ id: "venom", n: [1, 1], p: 0.5 }] },
  imp:      { speed: 3.0, aggro: 7.0, hp: 26,  dmg: 9,  attackCd: 0.8, meat: 0, label: "Imp",            blood: "#c8503a", cowardly: true, drops: [{ id: "ember", n: [1, 2], p: 0.4 }] },
  necromancer: { speed: 1.6, aggro: 7.5, hp: 70, dmg: 18, attackCd: 2.0, meat: 0, label: "Necromancer",  blood: "#5a4a7a", range: 5, summons: "skeleton", drops: [{ id: "bones", n: [3, 3], p: 1.0 }] },
  pharaoh:  { speed: 1.5, aggro: 6.0, hp: 380, dmg: 30, attackCd: 1.5, meat: 0, label: "The Pharaoh",    blood: "#d8c050", boss: true, respawnMs: 90000,  drops: [{ id: "gold", n: [2, 4], p: 1.0 }, { id: "ankh", n: [1, 1], p: 0.35 }] },
  obsidian: { speed: 0.8, aggro: 5.0, hp: 500, dmg: 40, attackCd: 2.2, meat: 0, label: "Obsidian Golem", blood: "#2a2630", boss: true, respawnMs: 120000, drops: [{ id: "obsidian", n: [1, 2], p: 1.0 }] },
};

// per-biome spawn tables (server spawns each room's biome). Town is mostly safe farm
// animals; the wilderness biomes escalate; the lava pit holds demons + giants.
export const BIOME_SPAWN = { // counts ~halved (user: "too many mobs")
  town:       { chicken: 3, cow: 2, sheep: 2, rabbit: 3 },          // peaceful spawn (no hostiles)
  grass:      { cow: 2, sheep: 2, rabbit: 2, wolf: 2, boar: 1, treant: 1 },    // E arm — grassy
  snow:       { wolf: 3, bear: 2, rabbit: 2, skeleton: 1, yeti: 1 },           // W arm — the yeti is its top predator
  desert:     { snake: 3, boar: 2, slime: 2, skeleton: 1 },         // S arm
  wilderness: { skeleton: 3, zombie: 3, wolf: 2, slime: 1, snake: 1, spider: 2 }, // N arm (PvP)
  lava:       { demon: 2, giant: 1, golem: 1, skeleton: 1 },        // N arm far-north pit
  // deeper Wilderness (north chain) — escalates each level (II calm-ish, III lots, IV a firey hell)
  wild1:      { skeleton: 3, zombie: 3, wolf: 2, snake: 1, bear: 1, spider: 2 },      // Wilderness II
  wild2:      { zombie: 4, skeleton: 3, bear: 2, demon: 1, giant: 1, slime: 2, imp: 2, necromancer: 1 },   // Wilderness III — demons + a giant join the horde
  wild3:      { demon: 3, giant: 2, golem: 2, dragon: 1, zombie: 3, skeleton: 2, imp: 3, necromancer: 1 }, // Wilderness IV — firey hell: demon swarm, giants, golems + a DRAGON
  // deeper Dunes (south chain) — escalates each level
  desert1:    { scarab: 4, scorpion: 2, snake: 1, cobra: 1 },
  desert2:    { scorpion: 3, bandit: 2, scarab: 2, snake: 1, cobra: 2 },
  desert3:    { mummy: 2, bandit: 3, scorpion: 2, cobra: 1, pharaoh: 1 }, // tomb horde + its boss
  // deeper Frostpeak (west chain) — escalates each level: wolf packs give way to yetis + golems
  snow1:      { wolf: 3, bear: 2, skeleton: 2, yeti: 1 },
  snow2:      { bear: 3, yeti: 2, skeleton: 2, wolf: 2, golem: 1 },
  snow3:      { yeti: 3, golem: 2, bear: 2, skeleton: 3 },               // frozen wastes: yeti packs + frost golems (no biome boss yet)
  // deeper Greenwood (east chain) — escalates each level: the woods thicken with spiders + treants
  grass1:     { wolf: 2, boar: 2, spider: 2, treant: 1 },
  grass2:     { spider: 3, treant: 2, boar: 2, bear: 1, snake: 1 },
  grass3:     { treant: 3, spider: 3, bear: 2, golem: 1 },               // heartwood: ancient treants + a mossy golem
  cave:       { bat: 4, slime: 2 }, // the standalone mine — bats in the dark
};
