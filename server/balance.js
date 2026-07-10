// ============================================================================
//  Mytharus BALANCE CONFIG — the one place to tune combat/economy numbers.
//
//  WORKFLOW: edit a value below -> `systemctl restart mytharus-server.service`.
//  (Or edit server/balance.csv in a spreadsheet and hand the values back; the
//   csv is an EXPORT for editing, this file is the source the server reads.)
//  After a change:
//   • `node server/balance-preview.mjs` -> max-hit table + kills-per-level
//   • `node server/balance-csv.mjs`     -> regenerate server/balance.csv
//
//  NOT tuned here (they live elsewhere — documented so you know where to look):
//   • Mob HP / damage / meat / speed -> js/mobtypes.js  (the MOB_TYPES table)
//   • XP needed PER LEVEL (the curve shape) -> server/economy.js (XP_TABLE, OSRS curve)
// ============================================================================

export const BALANCE = {
  // ---- Combat XP per mob kill ----
  // Default award = round(mob HP * xpPerHp). Raise/lower xpPerHp to make the
  // whole game level faster/slower. To pin ONE mob, add it to mobXp below.
  xpPerHp: 0.4,                 // wolf(30hp)->12, bear(75)->30, golem(160)->64
  mobXp: {
    // wolf: 20,                // example: flat 20 xp per wolf, ignoring xpPerHp
    necromancer: 45,            // rewards more than its 70hp suggests (ranged + dangerous)
    pharaoh: 250,               // boss kill (380hp would only pay 152)
    obsidian: 300,              // boss kill (500hp would only pay 200)
  },

  // ---- Melee max hit ----
  // A swing rolls a random 0..maxHit (0 = a miss), RuneScape-style.
  // maxHit = weaponBase(tier) + round((combatLvl-1)/98 * levelBonus).
  maxHit: {
    fistsBase: 4,               // bare-handed (weaponTier 0)
    weaponBase: [8, 12, 16],    // bronze / iron / steel (weaponTier 1 / 2 / 3)
    levelBonus: 12,             // extra max-hit gained across combat L1 -> L99
  },

  // ---- HP restored by eating food (client mirrors these in js/main.js eat()) ----
  foodHeal: { cookedFish: 42, cookedMeat: 48, produce: 22, berry: 12 },

  // ---- Gathering throughput (OSRS-style) — action time PER RESOURCE, in ms. -------------
  // In RuneScape you fail most swings on high-value nodes at low level; the net effect is that
  // a gold ore takes far longer per success than a log. We model that failure-rate directly as
  // a per-resource action time. Actions stay snappy (1s wood) — the RS-pace brake is the XP
  // award per action (see the gatherXp grants in server/index.js), tuned 2026-07-04 after
  // playtest feedback that levels came too fast. Keep js/main.js GATHER_BASE/GATHER_FLOOR in
  // sync with these times or chops visually land but yield nothing.
  gather: {
    cooldownMs: { wood: 1000, stone: 1000, berry: 1000, iron: 2500, coal: 3000, gold: 4000, fish: 2500 },
  },
  // ---- Cooking throughput: a per-cook action time. Cooking had NO cooldown at all (a free XP
  // faucet — you could cook a full inventory instantly). 1.5s/cook caps it to ~30k XP/hr. -------
  cook: { cooldownMs: 1500 },
  // ---- Mob → player damage scalar. (Per-mob dmg still lives in js/mobtypes.js.) 0.7 with the
  // 2026-07-10 accuracy rework: misses now gate incoming damage, so landed hits should matter. ----
  combat: { mobDmgScale: 0.7 },

  // ==== 2026-07-10 combat rework: OSRS-style accuracy + Defence skill + scaling Hitpoints ========
  // Damage resolution is now OSRS-shaped: an ACCURACY roll decides hit-or-miss (attack roll vs
  // defence roll), then a uniform 0..maxHit damage roll on success. Armour moved from flat damage
  // reduction INTO the defence roll (RS: armour makes you harder to hit, not softer-hit).
  // OSRS refs: atkRoll = effLvl*(bonus+64); defRoll = (lvl+9)*(bonus+64);
  //            hit% = atk>def ? 1-(def+2)/(2(atk+1)) : atk/(2(def+1)).
  hp: { base: 18, perLevel: 2 },  // max HP = base + perLevel*combatLvl -> L1=20, L50=118, L99=216
  accuracy: {
    styleBonus: 16,        // flat effective-level bonus (OSRS's +8 base +8 style, folded into one)
    weaponAtkBonus: 20,    // attack equipment bonus per weapon tier (fists 0 .. steel 60)
    armorDefBonus: 150,    // defence equipment bonus at FULL armour (scaled by summed reduce/0.6)
    mobAtkFromDmg: 2,      // a mob's attack level = its dmg * this  (wolf 14, dragon 90)
    mobDefFromHp: 1 / 12,  // a mob's defence level = its hp * this  (chicken 1, dragon 27)
  },
  // Defence skill: XP ONLY for BLOCKED (missed) incoming hits, and only while actively fighting
  // (attacked something in the last inCombatMs) — standing in a mob pit AFK trains nothing.
  defence: { xpPerBlock: 0.3, xpCap: 20, inCombatMs: 12000 }, // xp = round(xpPerBlock * maxRoll) + 1
};

// ---- rework helpers (all tuning above; used by server/index.js + balance-preview) ----
export const maxHpFor = (combatLvl) => BALANCE.hp.base + BALANCE.hp.perLevel * Math.max(1, Math.min(99, combatLvl | 0));
// OSRS hit chance from the two rolls
export function hitChance(atkRoll, defRoll) {
  return atkRoll > defRoll ? 1 - (defRoll + 2) / (2 * (atkRoll + 1)) : atkRoll / (2 * (defRoll + 1));
}
export const playerAtkRoll = (combatLvl, weaponTier, boost = 0) => // `boost` = accuracy prayers (Clarity)
  Math.round((Math.max(1, combatLvl | 0) + BALANCE.accuracy.styleBonus) * (1 + boost)) * (64 + (weaponTier | 0) * BALANCE.accuracy.weaponAtkBonus);
export const playerDefRoll = (defLvl, armorRed, boost = 0) =>       // `armorRed` = econ.armorReduce (0..0.6); `boost` = defence prayers
  Math.round((Math.max(1, defLvl | 0) + 9) * (1 + boost)) * (64 + Math.round((Math.min(0.6, armorRed || 0) / 0.6) * BALANCE.accuracy.armorDefBonus));
export const mobAtkRoll = (dmg) => Math.round((dmg * BALANCE.accuracy.mobAtkFromDmg + 8) * 64);
export const mobDefRoll = (hp) => Math.round((hp * BALANCE.accuracy.mobDefFromHp + 9) * 64);

// Combat XP for a mob kill (a per-mob override in mobXp beats the xpPerHp rate).
export function mobKillXp(type, hp) {
  const o = BALANCE.mobXp[type];
  return Number.isFinite(o) ? Math.round(o) : Math.round((hp || 30) * BALANCE.xpPerHp);
}

// Max hit for a combat (skill) level + weapon tier.
export function maxHit(combatLevel, weaponTier) {
  const m = BALANCE.maxHit;
  const base = weaponTier > 0 ? (m.weaponBase[weaponTier - 1] || m.fistsBase) : m.fistsBase;
  return base + Math.round((Math.max(1, Math.min(99, combatLevel | 0)) - 1) / 98 * m.levelBonus);
}
