const { expect } = require('chai');
const { ethers } = require('hardhat');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

describe('Actual shared Ommm / DLang / Settlement Router integration', function () {
  let compileContract;
  before(async function () {
    // Opt-in cross-repo rehearsal; set DLANG_CONTRACT_TOOLS to the reviewed DLang contract-tools checkout.
    if (!process.env.DLANG_CONTRACT_TOOLS) this.skip();
    ({ compileContract } = await import(pathToFileURL(resolve(process.env.DLANG_CONTRACT_TOOLS, 'ommm-artifact.mjs')).href));
  });
  it('funds and pays campaign rewards/gifts without changing mint-time price or consuming the learning pool budget', async function () {
    const [admin, operator, learner, participant] = await ethers.getSigners();
    const usdc = await (await ethers.getContractFactory('MockERC20')).deploy('Local USDC', 'USDC', 6);
    const artifact = compileContract('Ommm');
    const ommm = await new ethers.ContractFactory(artifact.abi, artifact.bytecode, admin).deploy(
      await usdc.getAddress(), admin.address, ethers.parseEther('1000000'));
    const learningArtifact = compileContract('DLangOmmmLearningPool');
    const learning = await new ethers.ContractFactory(learningArtifact.abi, learningArtifact.bytecode, admin).deploy(
      await ommm.getAddress(), admin.address);
    const router = await (await ethers.getContractFactory('ArtFiSettlementRouter')).deploy(admin.address);
    const fund = ethers.id('dbusk-promotionals-ommm');
    await router.createFund(fund, 'ipfs://local-promotional-policy');
    const adapter = await (await ethers.getContractFactory('OmmmSettlementFundingAdapter')).deploy(
      admin.address, operator.address, await ommm.getAddress(), await router.getAddress(), [fund]);
    await usdc.mint(admin.address, 1000000n);
    await usdc.approve(await ommm.getAddress(), 1000000n);
    await ommm.openPool(await learning.getAddress(), 'DLang learning', ethers.parseEther('4400'), 440000n);
    const reserve = await ommm.reserveAssets(), committed = await ommm.committedSupply();
    const adapterBudget = ethers.parseEther('1000');
    const requiredUSDC = await ommm.requiredAssets(adapterBudget);
    await ommm.openPool(await adapter.getAddress(), 'Busking promotions and gifts', adapterBudget, requiredUSDC);
    expect((await ommm.reserveAssets()) * committed * 10000n).to.be.at.least(
      reserve * (await ommm.committedSupply()) * 9000n);
    await router.setAssetApproved(await ommm.getAddress(), true);
    const price = async () => (await ommm.reserveAssets()) * ethers.parseEther('1') / await ommm.committedSupply();
    const beforePrice = await price();
    await adapter.connect(operator).fundOmmm(fund, ethers.parseEther('100'), ethers.id('campaign-budget'));
    expect(await price()).to.equal(beforePrice);
    expect(await ommm.remainingBudget(await learning.getAddress())).to.equal(ethers.parseEther('4400'));
    expect(await ommm.balanceOf(await adapter.getAddress())).to.equal(0);
    expect(await ommm.allowance(await adapter.getAddress(), await router.getAddress())).to.equal(0);
    await learning.awardLevel(learner.address, 1, ethers.id('learning-level-one'));
    expect(await ommm.balanceOf(learner.address)).to.equal(ethers.parseEther('1'));
    expect(await ommm.remainingBudget(await learning.getAddress())).to.equal(ethers.parseEther('4399'));
    expect(await price()).to.equal(beforePrice);
    await router.setContributorApproved(participant.address, ethers.id(`promotions:${participant.address.toLowerCase()}`), true);
    for (const [leg, amount] of [['reward', '0.1'], ['gift-participation', '0.2']]) {
      const work = ethers.id(`decentbusking:promotions:v1:8453:local-campaign:${participant.address.toLowerCase()}:${leg}`);
      await router.payout(fund, await ommm.getAddress(), participant.address, ethers.parseEther(amount), work,
        ethers.id('TheJollyLaMa/DecentBusking'), ethers.id(participant.address), '', ethers.ZeroHash);
    }
    expect(await ommm.balanceOf(participant.address)).to.equal(ethers.parseEther('0.3'));
    expect(await router.fundBalances(fund, await ommm.getAddress())).to.equal(ethers.parseEther('99.7'));
    expect(await router.fundBalances(fund, await usdc.getAddress())).to.equal(0);
    expect(await price()).to.equal(beforePrice);
    await router.setFundActive(fund, false);
    const evidence = ethers.id('inactive-campaign-budget');
    const remaining = await ommm.remainingBudget(await adapter.getAddress());
    await expect(adapter.connect(operator).fundOmmm(fund, ethers.parseEther('1'), evidence)).to.be.reverted;
    expect(await ommm.remainingBudget(await adapter.getAddress())).to.equal(remaining);
    expect(await ommm.usedEvidence(evidence)).to.equal(false);
  });
});
