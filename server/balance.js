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
};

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
