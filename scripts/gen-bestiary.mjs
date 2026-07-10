// Generate the static SEO bestiary page (bestiary/index.html) from js/mobtypes.js — the single
// source of truth for mob stats. Re-run after editing MOB_TYPES: node scripts/gen-bestiary.mjs
// Then: cp -r bestiary ~/mytharus-web/
import { MOB_TYPES, BIOME_SPAWN } from "../js/mobtypes.js";
import { writeFileSync, mkdirSync } from "node:fs";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
const ITEM_NAMES = { silk: "Silk", pelt: "Yeti Pelt", venom: "Venom Sac", ember: "Ember", ankh: "Golden Ankh", obsidian: "Obsidian Shard", wood: "Wood", gold: "Gold Ore", bones: "Bones" };

// which zone families a mob appears in (derived from the spawn tables)
const ZONES = { town: "Town", grass: "Greenwood", snow: "Frostpeak", desert: "Dunes", wilderness: "Wilderness", lava: "Lava Pit", wild: "Deep Wilderness", cave: "The Mines" };
const zonesOf = (id) => {
  const out = new Set();
  for (const [biome, table] of Object.entries(BIOME_SPAWN)) if (table[id]) {
    const fam = biome.replace(/\d+$/, "");
    out.add(ZONES[fam] || ZONES[Object.keys(ZONES).find((k) => fam.startsWith(k))] || fam);
  }
  return [...out];
};

const card = (id, d) => {
  const behavior = d.boss ? "Boss" : d.passive ? "Passive — flees when attacked" : `Aggressive — chases from ${d.aggro} tiles`;
  const drops = [];
  if (d.meat > 0) drops.push(`${d.meat}× Raw Meat`);
  drops.push("1× Bones");
  for (const dr of d.drops || []) drops.push(`${dr.n[0] === dr.n[1] ? dr.n[0] : dr.n[0] + "–" + dr.n[1]}× ${ITEM_NAMES[dr.id] || dr.id} (${Math.round(dr.p * 100)}%)`);
  const zones = zonesOf(id);
  return `<article class="mob${d.boss ? " boss" : ""}" id="${id}">
  <img src="/img/mobs/${id}.png" alt="${esc(d.label)} — a low-poly creature from Mytharus" width="96" height="96" loading="lazy">
  <h3>${esc(d.label)}${d.boss ? ' <span class="tag">BOSS</span>' : ""}</h3>
  <ul>
    <li><b>Hitpoints:</b> ${d.hp}</li>
    <li><b>Max hit:</b> ${d.dmg}${d.range ? ` (ranged, ${d.range} tiles)` : ""}</li>
    <li><b>Behaviour:</b> ${behavior}</li>
    ${zones.length ? `<li><b>Found in:</b> ${zones.join(", ")}</li>` : ""}
    <li><b>Drops:</b> ${drops.join(", ")}</li>
  </ul>
</article>`;
};

const mobs = Object.entries(MOB_TYPES);
const bosses = mobs.filter(([, d]) => d.boss), hostile = mobs.filter(([, d]) => !d.boss && !d.passive), passive = mobs.filter(([, d]) => d.passive);
const section = (title, list, blurb) => `<h2>${title}</h2><p>${blurb}</p><div class="grid">${list.map(([id, d]) => card(id, d)).join("\n")}</div>`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Mytharus Bestiary — All ${mobs.length} Monsters, Stats &amp; Drops</title>
  <meta name="description" content="Every monster in Mytharus, the free browser MMORPG: hitpoints, max hits, behaviour, spawn zones and drop tables for all ${mobs.length} creatures — from chickens to the Obsidian Golem.">
  <link rel="canonical" href="https://mytharus.com/bestiary/">
  <meta property="og:title" content="Mytharus Bestiary — Monsters, Stats &amp; Drops">
  <meta property="og:description" content="Hitpoints, damage, spawn zones and drop tables for all ${mobs.length} creatures of the valley.">
  <meta property="og:url" content="https://mytharus.com/bestiary/">
  <meta property="og:image" content="https://mytharus.com/img/ui/og.jpg">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon.png">
  <style>
    body { background: #0c0d0b; color: #cdc6b4; font-family: Georgia, serif; line-height: 1.6; margin: 0; padding: 24px 16px 48px; }
    main { max-width: 980px; margin: 0 auto; }
    h1 { font-size: 26px; color: #e8c860; letter-spacing: 3px; text-transform: uppercase; text-align: center; margin: 18px 0 6px; }
    .sub { text-align: center; color: #8a8474; margin-bottom: 26px; }
    h2 { color: #e8c860; font-size: 19px; letter-spacing: 2px; text-transform: uppercase; margin: 34px 0 8px; border-bottom: 1px solid #3a3228; padding-bottom: 6px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 14px; margin-top: 14px; }
    .mob { background: #181510; border: 1px solid #3a3228; border-radius: 10px; padding: 14px; }
    .mob.boss { border-color: #8a6a3a; background: #1d1710; }
    .mob img { float: right; margin: 0 0 8px 10px; image-rendering: auto; }
    .mob h3 { margin: 0 0 8px; color: #e8efcf; font-size: 16px; }
    .tag { background: #6a2f28; color: #ffd9d0; font-size: 10px; padding: 2px 7px; border-radius: 4px; vertical-align: 2px; letter-spacing: 1px; }
    .mob ul { margin: 0; padding: 0; list-style: none; font-size: 13px; color: #b8b2a0; }
    .mob li { margin-bottom: 3px; }
    .mob b { color: #cdc6b4; }
    nav { text-align: center; margin: 10px 0 4px; }
    nav a { color: #e8c860; text-decoration: none; border-bottom: 1px solid #6b5836; margin: 0 10px; }
    footer { text-align: center; color: #6a6458; margin-top: 40px; font-size: 13px; }
    footer a { color: #e8c860; }
  </style>
</head>
<body>
<main>
  <h1>Mytharus Bestiary</h1>
  <p class="sub">Every creature in the valley — hitpoints, max hits, spawn zones and drop tables. ${mobs.length} monsters and counting.</p>
  <nav><a href="/">⚔️ Play Mytharus free</a><a href="/docs/">📖 Player guide</a></nav>
  <p>Mytharus is a free browser MMORPG where combat pays: every kill grants Combat XP, drops Bones for Prayer training, and the tougher beasts carry rare materials you can sell on the player-run Grand Exchange. Watch for <b>Elite</b> variants — 2.5× hitpoints and 1.5× damage, but triple XP and double loot rolls.</p>
  ${section("Bosses", bosses, "The valley's two bosses respawn on their own slow clocks and guard the best loot in the game.")}
  ${section("Hostile creatures", hostile, "These attack on sight within their aggro radius. Deeper zones spawn deadlier packs — bring cooked food and armour.")}
  ${section("Passive creatures", passive, "Safe to farm for meat and bones — they flee rather than fight back.")}
  <footer>Data generated from the live game files. <a href="/">Play Mytharus</a> — free, in your browser, no download.</footer>
</main>
</body>
</html>
`;
mkdirSync("bestiary", { recursive: true });
writeFileSync("bestiary/index.html", html);
console.log(`bestiary/index.html: ${mobs.length} mobs (${bosses.length} bosses, ${hostile.length} hostile, ${passive.length} passive), ${html.length} bytes`);
