import { ethers, network } from "hardhat";

// Deploy MythSettlement (atomic bond⇄MYTH split with an on-chain fee).
// Env:
//   MYTH_TOKEN     — the MYTH ERC-20 (0x7cE3…5CC00 on Monad)
//   MYTH_SETTLER   — the game backend EOA that will call settle() (the address of MYTH_SPENDER_KEY)
//   MYTH_TREASURY  — fee recipient (defaults to MYTH_SETTLER, i.e. spender == treasury)
//   MYTH_FEE_BPS   — fee in basis points (default 500 = 5%)
// Run e.g.:  npx hardhat run scripts/deploy-myth.ts --network monad
// Then set on the GAME server:  MYTH_SETTLEMENT=<deployed address>
// The client will now approve THIS contract instead of the settler EOA (server reports it via myth_config).
async function main() {
  const token = process.env.MYTH_TOKEN;
  const settler = process.env.MYTH_SETTLER;
  const treasury = process.env.MYTH_TREASURY || settler;
  const feeBps = Number(process.env.MYTH_FEE_BPS || 500);
  if (!token || !settler) throw new Error("set MYTH_TOKEN and MYTH_SETTLER (optionally MYTH_TREASURY, MYTH_FEE_BPS)");

  const [deployer] = await ethers.getSigners();
  console.log(`Deploying MythSettlement to "${network.name}" from ${deployer.address}`);
  console.log(`  token=${token}\n  settler=${settler}\n  treasury=${treasury}\n  feeBps=${feeBps}`);

  const s = await (await ethers.getContractFactory("MythSettlement")).deploy(token, treasury, settler, feeBps);
  await s.waitForDeployment();
  const addr = await s.getAddress();
  console.log(`\nMythSettlement deployed at: ${addr}`);
  console.log(`settler=${await s.settler()} treasury=${await s.treasury()} feeBps=${await s.feeBps()}`);
  console.log(`\n>>> Set on the game server:  MYTH_SETTLEMENT=${addr}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
