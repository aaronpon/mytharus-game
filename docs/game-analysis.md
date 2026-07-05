# Mytharus — deep game analysis & improvement roadmap (2026-07-05)

Director-level review of the live game (game.jailmine.co.uk). Grounded in the code
(~10k lines) and live play. Ordered by impact.

## What's strong (keep leaning on it)
- **Broad skill base**: farming, woodcutting, mining, fishing, cooking, prayer, combat,
  plus slayer/rider/tycoon — a real RuneScape-like spread.
- **World variety**: Mainland + The Mines + The Volcano + Deep Wild (PvP), interiors,
  a furnished home, shops, bank, Grand Exchange.
- **Systems maturity**: 21 quests, mounts (taming/riding), daily rewards, server-authoritative
  economy (Postgres), HMAC sessions, multi-world.
- **Art is now cohesive** (AI building/furniture pipeline) and it's mobile-friendly.

## Tier 1 — Highest impact (do first)

1. **First 5 minutes / onboarding.** The entry funnel (title → "Connect wallet" / login →
   "Choose your name" modal → dropped in) has friction and a dead first moment. Fixes:
   - Let players **try before wallet** (guest/spectator or a sandbox first zone). Gating the
     first taste behind a wallet is the biggest top-of-funnel leak.
   - Turn Elder Rowan into a **guided golden path**: 3–4 chained micro-quests with instant
     rewards (chop → sell → buy → kill), each teaching one system, each with a dopamine hit.
   - Kill the empty "choose your name" screen feel — theme it, auto-suggest a name, show the
     world alive behind it.

2. **Combat depth.** Combat is the retention core and right now it's thin (basic attack +
   block, cooldowns, no specials/crits/abilities). Add, in order:
   - **Special attacks** per weapon + an energy bar; **crits**; **telegraphed mob attacks**
     you can dodge/block for skill expression.
   - Make **Prayer matter in combat** (protection prayers, damage boosts) — the system exists,
     wire it into fights.
   - Mob **variety of behaviour** (ranged, chargers, healers) not just stat sponges.

3. **Gear progression is too thin: only 3 weapons / 9 armor.** RuneScape-likes live on the
   gear treadmill. Expand to clear tiers (e.g., bronze→iron→steel→mithril→rune→+) with
   visible power and look changes. **Use the AI-art pipeline we just built** to mass-produce
   weapon/armor icons + mob art quickly.

## Tier 2 — Retention & depth

4. **Goals & feedback loops.** Add an **achievements/collection log** and surface the
   **total-level leaderboard** prominently (it exists in code). Daily rewards exist — add
   streaks + a visible "next goal" nudge.
5. **Economy sinks.** With a Grand Exchange, guard against gold inflation: sinks like gear
   repair, teleport fees, cosmetic dyes/furniture, house upgrades. Track faucet/sink balance.
6. **Social.** Chat exists but trade/party/friends are thin. Priorities: **player-to-player
   trade**, **grouping for bosses/Deep Wild**, friends online list. MMOs retain through people.
7. **Audio: there is NO music, only SFX.** Add **per-zone ambient music** (town, mine,
   volcano, wilderness) + combat stinger. Cheap, huge mood/retention lift. (audio-generator
   skill can produce loops.)

## Tier 3 — Polish & "juice"

8. **Combat/gathering juice**: bigger hit-splats, floating XP-drops, level-up flourish,
   screen shake on big hits, resource-node particles. Some exist — make them pop.
9. **Mobile UX pass**: bigger tap targets, one-thumb reachability, panel sizes on small
   screens, and a **minimap** (referenced in code — make sure it's on and useful).
10. **Day/night & weather** (time exists via env.now) — push it visually for a living world.

## Tier 4 — Endgame & growth

11. **Reasons to go to the Deep Wild / Volcano**: unique drops, bosses, risk-vs-reward. PvP
    zones need bait.
12. **Bosses / group content** as the aspirational endgame + gold/gear source.
13. **Web3 clarity**: keep the *fun* free and unated; make the wallet/bond layer additive
    (cosmetics, land, trading), never a gate on core play. Be explicit about what it's for.

## Suggested near-term sprint (2 weeks of value)
- Onboarding golden-path + guest try (Tier 1.1)
- Weapon specials + crits + 2 new weapon tiers via AI art (Tier 1.2/1.3)
- Per-zone ambient music (Tier 2.7)
- Achievements + leaderboard surfacing (Tier 2.4)
- Juice pass on combat/gathering (Tier 3.8)

These five alone would meaningfully lift first-session conversion and D1 retention.
