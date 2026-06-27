// node server/balance-csv.mjs  ->  writes server/balance.csv (open in a spreadsheet, edit, hand the values back).
import { writeFileSync } from "node:fs";
import { BALANCE, mobKillXp } from "./balance.js";
import { MOB_TYPES } from "../js/mobtypes.js";

const L = [];
L.push("# Mytharus balance export (source = server/balance.js + js/mobtypes.js). Edit, then hand the values back to apply.");
L.push("# MOBS  (hp/dmg/meat are from js/mobtypes.js; xpPerKill is computed from balance.js)");
L.push("section,id,hp,dmg,meat,xpPerKill");
for (const [id, d] of Object.entries(MOB_TYPES)) L.push(`mob,${id},${d.hp},${d.dmg},${d.meat || 0},${mobKillXp(id, d.hp)}`);
L.push("");
L.push("# COMBAT KNOBS  (edit these in server/balance.js)");
L.push("section,key,value");
L.push(`combat,xpPerHp,${BALANCE.xpPerHp}`);
L.push(`combat,fistsBase,${BALANCE.maxHit.fistsBase}`);
L.push(`combat,weaponBase1,${BALANCE.maxHit.weaponBase[0]}`);
L.push(`combat,weaponBase2,${BALANCE.maxHit.weaponBase[1]}`);
L.push(`combat,weaponBase3,${BALANCE.maxHit.weaponBase[2]}`);
L.push(`combat,levelBonus,${BALANCE.maxHit.levelBonus}`);
L.push("");
L.push("# FOOD HEALS");
L.push("section,key,value");
for (const [k, v] of Object.entries(BALANCE.foodHeal)) L.push(`food,${k},${v}`);

const out = L.join("\n") + "\n";
writeFileSync(new URL("./balance.csv", import.meta.url), out);
console.log(out);
