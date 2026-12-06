const { expect } = require("chai");
const { ethers } = require("hardhat");

const PLAYBACK_FUND = ethers.id("dbusk-playback");
const TOP10_FUND = ethers.id("dbusk-top10");

describe("OmmmSettlementFundingAdapter", function () {
  let admin;
  let operator;
  let outsider;
  let router;
  let ommm;
  let adapter;
  const units = ethers.parseEther("100");

  beforeEach(async function () {
    [admin, operator, outsider] = await ethers.getSigners();

    const Router = await ethers.getContractFactory("ArtFiSettlementRouter");
    router = await Router.deploy(admin.address);
    await router.createFund(PLAYBACK_FUND, "ipfs://playback-fund");
    await router.createFund(TOP10_FUND, "ipfs://top10-fund");

    const Ommm = await ethers.getContractFactory("MockOmmmRewardPool");
    ommm = await Ommm.deploy(admin.address);

    const Adapter = await ethers.getContractFactory("OmmmSettlementFundingAdapter");
    adapter = await Adapter.deploy(
      admin.address,
      operator.address,
      await ommm.getAddress(),
      await router.getAddress(),
      [PLAYBACK_FUND, TOP10_FUND]
    );
    await ommm.setBudget(await adapter.getAddress(), ethers.parseEther("1000"));
    await router.setAssetApproved(await ommm.getAddress(), true);
  });

  it("atomically credits the selected fund and leaves no minted tokens or allowance behind", async function () {
    const evidence = ethers.id("busking-weekly-funding-1");

    await expect(adapter.connect(operator).fundOmmm(PLAYBACK_FUND, units, evidence))
      .to.emit(adapter, "OmmmFunded")
      .withArgs(PLAYBACK_FUND, operator.address, units, evidence);

    expect(await router.fundBalances(PLAYBACK_FUND, await ommm.getAddress())).to.equal(units);
    expect(await router.fundBalances(TOP10_FUND, await ommm.getAddress())).to.equal(0);
    expect(await ommm.balanceOf(await adapter.getAddress())).to.equal(0);
    expect(await ommm.allowance(await adapter.getAddress(), await router.getAddress())).to.equal(0);
    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("900"));
  });

  it("restricts funding authority and destination funds", async function () {
    await expect(adapter.connect(outsider).fundOmmm(PLAYBACK_FUND, units, ethers.id("unauthorized")))
      .to.be.reverted;
    await expect(adapter.connect(admin).fundOmmm(PLAYBACK_FUND, units, ethers.id("admin-not-operator")))
      .to.be.reverted;
    await expect(adapter.connect(operator).fundOmmm(ethers.id("unlisted-fund"), units, ethers.id("unlisted")))
      .to.be.revertedWithCustomError(adapter, "UnauthorizedDestination");

    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("1000"));
  });

  it("can fund each separately allowlisted Busking payroll fund", async function () {
    await adapter.connect(operator).fundOmmm(PLAYBACK_FUND, units, ethers.id("playback-budget"));
    await adapter.connect(operator).fundOmmm(TOP10_FUND, units, ethers.id("top10-budget"));

    expect(await router.fundBalances(PLAYBACK_FUND, await ommm.getAddress())).to.equal(units);
    expect(await router.fundBalances(TOP10_FUND, await ommm.getAddress())).to.equal(units);
    expect(await ommm.balanceOf(await adapter.getAddress())).to.equal(0);
    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("800"));
  });

  it("rolls back minting and evidence when the router rejects a destination", async function () {
    await router.setFundActive(PLAYBACK_FUND, false);
    const evidence = ethers.id("inactive-fund-attempt");

    await expect(adapter.connect(operator).fundOmmm(PLAYBACK_FUND, units, evidence))
      .to.be.revertedWith("Fund is inactive");

    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("1000"));
    expect(await ommm.usedEvidence(evidence)).to.equal(false);
    expect(await ommm.balanceOf(await adapter.getAddress())).to.equal(0);
    expect(await router.fundBalances(PLAYBACK_FUND, await ommm.getAddress())).to.equal(0);
  });

  it("rolls back minting when Ommm is not an approved router asset", async function () {
    await router.setAssetApproved(await ommm.getAddress(), false);
    const evidence = ethers.id("unapproved-asset-attempt");

    await expect(adapter.connect(operator).fundOmmm(PLAYBACK_FUND, units, evidence))
      .to.be.revertedWith("Asset is not approved");

    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("1000"));
    expect(await ommm.usedEvidence(evidence)).to.equal(false);
    expect(await ommm.balanceOf(await adapter.getAddress())).to.equal(0);
    expect(await router.fundBalances(PLAYBACK_FUND, await ommm.getAddress())).to.equal(0);
  });

  it("rejects repeated evidence without consuming additional budget", async function () {
    const evidence = ethers.id("reused-evidence");
    await adapter.connect(operator).fundOmmm(PLAYBACK_FUND, units, evidence);

    await expect(adapter.connect(operator).fundOmmm(TOP10_FUND, units, evidence))
      .to.be.revertedWith("Evidence already used");
    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(ethers.parseEther("900"));
    expect(await router.fundBalances(TOP10_FUND, await ommm.getAddress())).to.equal(0);
  });

  it("allows only the admin to recover accidentally sent tokens before recovery is disabled", async function () {
    await ommm.setBudget(outsider.address, units);
    await ommm.connect(outsider).reward(await adapter.getAddress(), units, ethers.id("accidental-token-1"));
    await expect(adapter.connect(outsider).recoverPrototype(await ommm.getAddress(), outsider.address))
      .to.be.reverted;

    await expect(adapter.recoverPrototype(await ommm.getAddress(), outsider.address))
      .to.emit(adapter, "PrototypeRecovery")
      .withArgs(admin.address, await ommm.getAddress(), outsider.address, units);
    expect(await ommm.balanceOf(outsider.address)).to.equal(units);

    await adapter.disablePrototypeRecovery();
    await ommm.setBudget(outsider.address, units);
    await ommm.connect(outsider).reward(await adapter.getAddress(), units, ethers.id("accidental-token-2"));
    await expect(adapter.recoverPrototype(await ommm.getAddress(), outsider.address))
      .to.be.revertedWithCustomError(adapter, "InvalidRecovery");
  });
});
