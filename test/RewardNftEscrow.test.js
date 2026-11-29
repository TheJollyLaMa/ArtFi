const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const coder = ethers.AbiCoder.defaultAbiCoder();
const CAMPAIGN = ethers.id("decentbusking:campaign:test-pilot");
const LIVE = ethers.id("decentbusking:live:booking-1");
const DCAL = 77n;

describe("RewardNftEscrow", function () {
  let admin, winnerA, winnerB, outsider, escrow, supporter, nft, deadline;
  const data = (id, until = deadline) => coder.encode(["bytes32", "uint64"], [id, until]);
  const deposit = (from, qty, id = CAMPAIGN, until = deadline) => supporter.connect(from)
    .safeTransferFrom(from.address, escrow.target, DCAL, qty, data(id, until));

  beforeEach(async function () {
    [admin, winnerA, winnerB, outsider] = await ethers.getSigners();
    supporter = await (await ethers.getContractFactory("MockSupporter1155")).deploy();
    nft = await (await ethers.getContractFactory("MockReward721")).deploy();
    escrow = await (await ethers.getContractFactory("RewardNftEscrow")).deploy(admin.address, admin.address, admin.address, [supporter.target]);
    await supporter.mint(admin.address, DCAL, 5);
    await supporter.mint(outsider.address, DCAL, 1);
    deadline = BigInt(await time.latest()) + 86400n;
  });

  it("escrows a campaign lot, releases to two winners and returns the remainder after the deadline", async function () {
    await expect(deposit(admin, 3)).to.emit(escrow, "Deposited")
      .withArgs(CAMPAIGN, supporter.target, DCAL, admin.address, 3, deadline);
    expect(await escrow.held(CAMPAIGN, supporter.target, DCAL)).to.equal(3);
    expect(await supporter.balanceOf(escrow.target, DCAL)).to.equal(3);

    const refA = ethers.id("campaign:test-pilot:winner-a");
    await expect(escrow.release(CAMPAIGN, supporter.target, DCAL, winnerA.address, 1, refA))
      .to.emit(escrow, "Released").withArgs(CAMPAIGN, supporter.target, DCAL, winnerA.address, 1, refA);
    await escrow.release(CAMPAIGN, supporter.target, DCAL, winnerB.address, 1, ethers.id("campaign:test-pilot:winner-b"));
    expect(await supporter.balanceOf(winnerA.address, DCAL)).to.equal(1);
    expect(await supporter.balanceOf(winnerB.address, DCAL)).to.equal(1);

    await expect(escrow.reclaim(CAMPAIGN, supporter.target, DCAL, 1)).to.be.revertedWithCustomError(escrow, "ClaimWindowOpen");
    await time.increaseTo(deadline);
    await expect(escrow.reclaim(CAMPAIGN, supporter.target, DCAL, 1))
      .to.emit(escrow, "Reclaimed").withArgs(CAMPAIGN, supporter.target, DCAL, admin.address, 1);
    expect(await supporter.balanceOf(admin.address, DCAL)).to.equal(3);
    expect(await escrow.held(CAMPAIGN, supporter.target, DCAL)).to.equal(0);
  });

  it("keeps separate escrows isolated and refuses replayed work references", async function () {
    await deposit(admin, 1);
    await deposit(admin, 1, LIVE);
    const ref = ethers.id("same-work");
    await escrow.release(CAMPAIGN, supporter.target, DCAL, winnerA.address, 1, ref);
    await expect(escrow.release(LIVE, supporter.target, DCAL, winnerA.address, 1, ref))
      .to.be.revertedWithCustomError(escrow, "WorkReferenceUsed");
    await expect(escrow.release(CAMPAIGN, supporter.target, DCAL, winnerB.address, 1, ethers.id("other")))
      .to.be.revertedWithCustomError(escrow, "InsufficientEscrow");
    expect(await escrow.held(LIVE, supporter.target, DCAL)).to.equal(1);
  });

  it("holds and releases ERC-721 rewards", async function () {
    await nft.mint(admin.address, 9);
    await expect(nft["safeTransferFrom(address,address,uint256,bytes)"](admin.address, escrow.target, 9, data(LIVE)))
      .to.be.revertedWithCustomError(escrow, "InvalidDeposit");
    await escrow.setTokenKind(nft.target, 2);
    await nft["safeTransferFrom(address,address,uint256,bytes)"](admin.address, escrow.target, 9, data(LIVE));
    expect(await escrow.held(LIVE, nft.target, 9)).to.equal(1);
    await escrow.release(LIVE, nft.target, 9, winnerA.address, 1, ethers.id("live:tip-winner"));
    expect(await nft.ownerOf(9)).to.equal(winnerA.address);
  });

  it("rejects deposits from non-depositors, malformed data or expired deadlines", async function () {
    await expect(deposit(outsider, 1)).to.be.revertedWithCustomError(escrow, "InvalidDeposit");
    await expect(supporter.safeTransferFrom(admin.address, escrow.target, DCAL, 1, "0x"))
      .to.be.revertedWithCustomError(escrow, "InvalidDeposit");
    await expect(deposit(admin, 1, CAMPAIGN, BigInt(await time.latest())))
      .to.be.revertedWithCustomError(escrow, "InvalidDeposit");
  });

  it("ignores receiver hooks called by collections that are not allowlisted", async function () {
    await expect(escrow.connect(outsider).onERC1155Received(admin.address, admin.address, DCAL, 1, data(CAMPAIGN, deadline * 2n)))
      .to.be.revertedWithCustomError(escrow, "InvalidDeposit");
    await expect(escrow.connect(outsider).setTokenKind(outsider.address, 1))
      .to.be.revertedWithCustomError(escrow, "AccessControlUnauthorizedAccount");
  });

  it("restricts release, reclaim and recovery to their roles", async function () {
    await deposit(admin, 2);
    await expect(escrow.connect(outsider).release(CAMPAIGN, supporter.target, DCAL, outsider.address, 1, ethers.id("x")))
      .to.be.revertedWithCustomError(escrow, "AccessControlUnauthorizedAccount");
    await time.increaseTo(deadline);
    await expect(escrow.connect(outsider).reclaim(CAMPAIGN, supporter.target, DCAL, 1))
      .to.be.revertedWithCustomError(escrow, "Unauthorized");
    await expect(escrow.connect(outsider).recoverPrototype(supporter.target, DCAL, 1, outsider.address))
      .to.be.revertedWithCustomError(escrow, "AccessControlUnauthorizedAccount");
  });

  it("lets the admin recover held assets until recovery is disabled", async function () {
    await deposit(admin, 2);
    await expect(escrow.recoverPrototype(supporter.target, DCAL, 1, winnerA.address))
      .to.emit(escrow, "PrototypeRecovery").withArgs(admin.address, supporter.target, DCAL, winnerA.address, 1);
    expect(await supporter.balanceOf(winnerA.address, DCAL)).to.equal(1);
    await escrow.disablePrototypeRecovery();
    await expect(escrow.recoverPrototype(supporter.target, DCAL, 1, winnerA.address))
      .to.be.revertedWithCustomError(escrow, "InvalidRecovery");
  });

  it("extends the claim deadline only forward", async function () {
    await deposit(admin, 1);
    await expect(escrow.extendClaimDeadline(CAMPAIGN, deadline - 1n)).to.be.revertedWithCustomError(escrow, "InvalidDeposit");
    await expect(escrow.extendClaimDeadline(CAMPAIGN, deadline + 60n)).to.emit(escrow, "ClaimDeadlineExtended");
    await expect(escrow.connect(outsider).extendClaimDeadline(CAMPAIGN, deadline + 120n))
      .to.be.revertedWithCustomError(escrow, "Unauthorized");
  });
});
