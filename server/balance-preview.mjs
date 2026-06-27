// node server/balance-preview.mjs  ->  max-hit table + kills-per-level for the CURRENT balance.
// Run after editing balance.js to see the effect of a change before restarting.
import { maxHit, mobKillXp } from "./balance.js";
import { xpForLevel } from "./economy.js";
import { MOB_TYPES } from "../js/mobtypes.js";

const lv = [1, 25, 50, 75, 99];
console.log("MAX HIT  (combat level x weapon)");
console.log("weapon  " + lv.map((l) => ("L" + l).padStart(5)).join(""));
for (const [n, t] of [["Fists", 0], ["Bronze", 1], ["Iron", 2], ["Steel", 3]])
  console.log(n.padEnd(8) + lv.map((l) => String(maxHit(l, t)).padStart(5)).join(""));

const mobs = [["wolf", MOB_TYPES.wolf.hp], ["bear", MOB_TYPES.bear.hp], ["golem", MOB_TYPES.golem.hp]];
console.log("\nKILLS TO COMBAT LEVEL  (xp/kill: " + mobs.map(([n, hp]) => n + "=" + mobKillXp(n, hp)).join(" ") + ")");
console.log("Lvl  " + mobs.map(([n]) => n.padStart(9)).join(""));
for (const Lv of [10, 30, 50, 70, 99]) {
  const xp = xpForLevel(Lv);
  console.log(String(Lv).padStart(3) + "  " + mobs.map(([n, hp]) => String(Math.ceil(xp / mobKillXp(n, hp))).padStart(9)).join(""));
}
