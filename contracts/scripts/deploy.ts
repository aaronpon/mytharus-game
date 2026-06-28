import { ethers, network } from "hardhat";

// Deploy $KINS. Works on the local `hardhat` network and on `baseSepolia` (needs a funded
// PRIVATE_KEY + BASE_SEPOLIA_RPC in .env). Mainnet (`base`) is audit-gated — do not use yet.
async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Deploying KinsToken to "${network.name}" from ${deployer.address}`);

  const token = await (await ethers.getContractFactory("KinsToken")).deploy();
  await token.waitForDeployment();

  const addr = await token.getAddress();
  console.log(`KINS deployed at: ${addr}`);
  console.log(`name=${await token.name()} symbol=${await token.symbol()} totalSupply=${(await token.totalSupply()).toString()}`);
  console.log(`deployer balance=${(await token.balanceOf(deployer.address)).toString()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
