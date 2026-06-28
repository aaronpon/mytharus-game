import { expect } from "chai";
import { ethers } from "hardhat";

// $KINS is a fixed-supply ERC-20: full supply minted to the deployer, no mint path, immutable.
describe("KinsToken ($KINS)", () => {
  const SUPPLY = 1_000_000_000n * 10n ** 18n;

  async function deploy() {
    const [deployer, alice] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("KinsToken")).deploy();
    await token.waitForDeployment();
    return { token, deployer, alice };
  }

  it("has the right metadata + the full fixed supply minted to the deployer", async () => {
    const { token, deployer } = await deploy();
    expect(await token.name()).to.equal("Mytharus");
    expect(await token.symbol()).to.equal("KINS");
    expect(await token.decimals()).to.equal(18);
    expect(await token.totalSupply()).to.equal(SUPPLY);
    expect(await token.balanceOf(deployer.address)).to.equal(SUPPLY);
  });

  it("transfers move balances correctly", async () => {
    const { token, deployer, alice } = await deploy();
    await token.transfer(alice.address, 1000n);
    expect(await token.balanceOf(alice.address)).to.equal(1000n);
    expect(await token.balanceOf(deployer.address)).to.equal(SUPPLY - 1000n);
  });

  it("has NO mint path — total supply is immutable", async () => {
    const { token } = await deploy();
    // no mint() in the ABI at all (fixed supply)
    expect(token.interface.fragments.some((f: any) => f.type === "function" && f.name === "mint")).to.equal(false);
    expect((token as any).mint).to.equal(undefined);
    // and the supply is unchanged after deploy
    expect(await token.totalSupply()).to.equal(SUPPLY);
  });
});
