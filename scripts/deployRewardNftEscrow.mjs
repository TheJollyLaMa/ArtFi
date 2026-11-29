// Deploys the shared RewardNftEscrow sidecar to Base mainnet.
// Dry run (default) simulates against live Base state; nothing is sent.
// Broadcast: DEPLOYER_PRIVATE_KEY=... node scripts/deployRewardNftEscrow.mjs --broadcast
import fs from 'node:fs';
import { JsonRpcProvider, Wallet, Contract, ContractFactory, keccak256, formatEther, id } from 'ethers';

const CHAIN_ID = 8453;
const RECORD = 'deployments/base-reward-nft-escrow.json';
const ADMIN = process.env.ESCROW_ADMIN || '0x807061DF657A7697c04045dA7d16D941861cAABc';
const DEPOSITOR = process.env.ESCROW_DEPOSITOR || ADMIN;
const RELEASER = process.env.ESCROW_RELEASER || ADMIN;
// Base DecentNFT v0.2 Supporter collection (ERC-1155).
const ERC1155_TOKENS = (process.env.ESCROW_ERC1155 || '0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b').split(',').map(s => s.trim()).filter(Boolean);
const broadcast = process.argv.includes('--broadcast');
const provider = new JsonRpcProvider(process.env.BASE_RPC_URL || 'https://mainnet.base.org', CHAIN_ID, { staticNetwork: true, batchMaxCount: 1 });
provider.pollingInterval = 3000;

const artifact = JSON.parse(fs.readFileSync('artifacts/contracts/RewardNftEscrow.sol/RewardNftEscrow.json'));
if (!process.env.DEPLOYER_PRIVATE_KEY) throw Error('DEPLOYER_PRIVATE_KEY is required (never commit it).');
const wallet = new Wallet(process.env.DEPLOYER_PRIVATE_KEY, provider);

if (fs.existsSync(RECORD)) {
  const record = JSON.parse(fs.readFileSync(RECORD));
  if (record.address && await provider.getCode(record.address) !== '0x') {
    console.log(`Already deployed at ${record.address}; nothing to do.`);
    process.exit(0);
  }
}

const args = [ADMIN, DEPOSITOR, RELEASER, ERC1155_TOKENS];
const factory = new ContractFactory(artifact.abi, artifact.bytecode, wallet);
const { data } = await factory.getDeployTransaction(...args);
const tx = { from: wallet.address, data };
const runtime = await provider.call(tx);
if (runtime === '0x') throw Error('Simulated deployment returned no runtime code.');
const gas = await provider.estimateGas(tx);
const fees = await provider.getFeeData();
const balance = await provider.getBalance(wallet.address);
const cost = gas * (fees.maxFeePerGas ?? fees.gasPrice);
console.log(JSON.stringify({ contract: 'RewardNftEscrow', deployer: wallet.address, constructorArgs: args, gas: String(gas),
  maxCostEth: formatEther(cost), balanceEth: formatEther(balance), runtimeCodeHash: keccak256(runtime) }, null, 2));
if (balance < cost) throw Error('Deployer balance is below the estimated maximum cost.');
if (!broadcast) {
  console.log('Dry run only. Re-run with --broadcast to deploy.');
  process.exit(0);
}

const sent = await wallet.sendTransaction({ data, gasLimit: gas * 12n / 10n });
console.log(`Submitted ${sent.hash}`);
const receipt = await sent.wait(2);
if (receipt.status !== 1 || !receipt.contractAddress) throw Error(`Deployment failed: ${sent.hash}`);
const address = receipt.contractAddress;
const onchain = await provider.getCode(address);
if (keccak256(onchain) !== keccak256(runtime)) throw Error('On-chain runtime code differs from the simulation.');
const escrow = new Contract(address, artifact.abi, provider);
const checks = {
  admin: await escrow.hasRole('0x' + '00'.repeat(32), ADMIN),
  depositor: await escrow.hasRole(id('DEPOSITOR_ROLE'), DEPOSITOR),
  releaser: await escrow.hasRole(id('RELEASER_ROLE'), RELEASER),
  erc1155: await Promise.all(ERC1155_TOKENS.map(async t => Number(await escrow.tokenKind(t)) === 1))
};
if (!checks.admin || !checks.depositor || !checks.releaser || checks.erc1155.includes(false)) throw Error(`Post-deploy checks failed: ${JSON.stringify(checks)}`);

fs.mkdirSync('deployments', { recursive: true });
fs.writeFileSync(RECORD, `${JSON.stringify({
  contractName: 'RewardNftEscrow', chainId: CHAIN_ID, address, deployer: wallet.address,
  transactionHash: sent.hash, blockNumber: receipt.blockNumber, constructorArgs: args,
  defaultAdmin: ADMIN, depositor: DEPOSITOR, releaser: RELEASER, erc1155Tokens: ERC1155_TOKENS,
  compiler: { solc: '0.8.24', viaIR: true, optimizerRuns: 1, evmVersion: 'cancun' },
  runtimeCodeHash: keccak256(onchain), prototypeRecovery: true
}, null, 2)}\n`);
console.log(`Deployed RewardNftEscrow at ${address} (block ${receipt.blockNumber}).`);
provider.destroy();
