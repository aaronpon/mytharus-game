import { expect } from "chai";
import { ethers } from "hardhat";

// MythSettlement — the ATOMIC bond⇄MYTH split. Uses KinsToken as a standard ERC-20 stand-in for MYTH.
describe("MythSettlement", () => {
  async function deploy() {
    const [owner, settler, buyer, seller, treasury, other] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("KinsToken")).deploy(); // 1B minted to owner
    await token.waitForDeployment();
    const feeBps = 500; // 5%
    const s = await (await ethers.getContractFactory("MythSettlement")).deploy(
      await token.getAddress(), treasury.address, settler.address, feeBps,
    );
    await s.waitForDeployment();
    await token.transfer(buyer.address, ethers.parseEther("1000")); // fund the buyer
    return { token, s, owner, settler, buyer, seller, treasury, other, feeBps };
  }

  it("settles atomically in ONE tx: 95% to the seller, 5% to the treasury", async () => {
    const { token, s, settler, buyer, seller, treasury } = await deploy();
    const amount = ethers.parseEther("100");
    await token.connect(buyer).approve(await s.getAddress(), amount);
    await expect(s.connect(settler).settle(ethers.id("t1"), buyer.address, seller.address, amount))
      .to.emit(s, "Settled").withArgs(ethers.id("t1"), buyer.address, seller.address, ethers.parseEther("95"), ethers.parseEther("5"));
    expect(await token.balanceOf(seller.address)).to.equal(ethers.parseEther("95"));
    expect(await token.balanceOf(treasury.address)).to.equal(ethers.parseEther("5"));
  });

  it("is ALL-OR-NOTHING: if the approval can't cover the full amount, nothing moves", async () => {
    const { token, s, settler, buyer, seller, treasury } = await deploy();
    const amount = ethers.parseEther("100");
    await token.connect(buyer).approve(await s.getAddress(), ethers.parseEther("95")); // enough for the seller leg, NOT the fee leg
    await expect(s.connect(settler).settle(ethers.id("t2"), buyer.address, seller.address, amount)).to.be.reverted;
    expect(await token.balanceOf(seller.address)).to.equal(0n); // seller got NOTHING even though its leg alone was coverable
    expect(await token.balanceOf(treasury.address)).to.equal(0n);
  });

  it("only the settler may call settle()", async () => {
    const { s, buyer, seller, other } = await deploy();
    await expect(s.connect(other).settle(ethers.id("t3"), buyer.address, seller.address, 1n)).to.be.revertedWithCustomError(s, "NotSettler");
  });

  it("rejects a zero amount and a self-trade", async () => {
    const { token, s, settler, buyer, seller } = await deploy();
    await token.connect(buyer).approve(await s.getAddress(), ethers.parseEther("100"));
    await expect(s.connect(settler).settle(ethers.id("z"), buyer.address, seller.address, 0n)).to.be.revertedWithCustomError(s, "ZeroAmount");
    await expect(s.connect(settler).settle(ethers.id("self"), buyer.address, buyer.address, 1n)).to.be.revertedWithCustomError(s, "SelfTrade");
  });

  it("dust (fee floors to zero) sends the whole amount to the seller, skips the fee leg", async () => {
    const { token, s, settler, buyer, seller, treasury } = await deploy();
    await token.connect(buyer).approve(await s.getAddress(), 100n);
    await s.connect(settler).settle(ethers.id("d"), buyer.address, seller.address, 1n); // 1 * 5% -> 0 fee
    expect(await token.balanceOf(seller.address)).to.equal(1n);
    expect(await token.balanceOf(treasury.address)).to.equal(0n);
  });

  it("owner can rotate settler/treasury/fee and caps the fee at 20%; non-owner can't", async () => {
    const { s, owner, other } = await deploy();
    await s.connect(owner).setSettler(other.address);
    expect(await s.settler()).to.equal(other.address);
    await expect(s.connect(owner).setFeeBps(2001)).to.be.revertedWithCustomError(s, "BadFee");
    await s.connect(owner).setFeeBps(1000);
    expect(await s.feeBps()).to.equal(1000n);
    await expect(s.connect(other).setTreasury(other.address)).to.be.reverted; // not the owner
    await expect(s.connect(owner).setSettler(ethers.ZeroAddress)).to.be.revertedWithCustomError(s, "ZeroAddress");
  });

  it("constructor rejects a >20% fee and zero addresses", async () => {
    const [ , , , , treasury, settler] = await ethers.getSigners();
    const token = await (await ethers.getContractFactory("KinsToken")).deploy(); await token.waitForDeployment();
    const F = await ethers.getContractFactory("MythSettlement");
    await expect(F.deploy(await token.getAddress(), treasury.address, settler.address, 2001)).to.be.revertedWithCustomError(F, "BadFee");
    await expect(F.deploy(ethers.ZeroAddress, treasury.address, settler.address, 500)).to.be.revertedWithCustomError(F, "ZeroAddress");
  });
});
