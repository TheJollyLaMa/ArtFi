# ArtFi

![ArtFi ENS header banner with QR code](ArtFi_ens_header_banner_with_qrcode.png)

[ArtFi ENS profile](https://app.ens.domains/artfi.thejollylama.eth)

![ArtFi branding](https://github.com/user-attachments/assets/58069599-d5d0-4bf3-a066-a2ac34234ff8)

ArtFi is a simple soft-launch micro-liquidity layer for Artizen newcomers.

The core idea is straightforward: if someone is waiting for their first Artizen payout, they can post a request for ART (or another approved asset) with clear repayment terms. Another wallet can offer to fund it under those terms. Until that happens, or instead of it, people can also earn ART directly by contributing repo work or by running an IPFS node.

There are no boost points or off-chain credits in ArtFi. Everything is either a request/offer you fund on-chain, or ART you earn directly from a settlement fund.

## The short version

There are two practical ways to earn ART today:

1. Post a request and get it filled
   - A newcomer posts a request specifying the asset, principal amount, repayment amount, and deadlines.
   - Another wallet reviews those terms and funds the request as an offer.
   - The request and offer are escrowed, settled, and recorded on-chain.
   - This is the centerpiece of ArtFi: a newcomer does not have to wait in limbo for their first Artizen payout.

2. Earn ART directly from the network
   - Do repo work and claim a `bounty:` or `test-bounty:` labeled issue; payment comes from the `artfi-repo-dev` fund allocation.
   - Run and register an IPFS/Kubo node; payment comes from the `node-reward-fund` allocation once you pass checker spot-checks.

## Ways to earn tokens

### A. Request + offer flow

This is the main on-ramp for new Artizen participants.

- A creator posts a request: asset, principal, repayment amount, funding deadline, and repayment due date.
- A sponsor reviews those terms and funds the request, which mints their offer NFT.
- Funds are held in escrow until repayment or settlement.
- Repayment or settlement is recorded on-chain against the original request and offer.

This is the path for “I need a little runway on clear terms while I wait for my first real Artizen payout.”

### B. Repo and issue work

The payroll bot recognizes labels like:

- `bounty: 25 ART`
- `bounty: 100 ART`
- `test-bounty: 10 ART`
- `idea-credit: @username`

If a PR is merged into `main` and linked to the issue, the payout is queued from the `artfi-repo-dev` settlement fund for administrator review.

### C. IPFS node rewards

If you run a Kubo/IPFS node and register it through the ArtFi network registry:

- you must register the node and get admin approval
- the node must pass 25 independent checker spot-checks in a month
- once eligible, a configured ART reward is paid from the `node-reward-fund` allocation

This is the “keep the decent-artizen data alive” path for people who want to help power the network without needing an immediate funding request.

### Ommm settlement bridge (deployed on Base, pool not yet opened)

`OmmmSettlementFundingAdapter` can mint from its own approved Ommm pool and atomically credit an allowlisted fund in the shared settlement router. The router continues to enforce its existing asset approval, fund balance, contributor approval, payroll role, and work-reference rules; the adapter cannot pay contributors directly. Its funding role and destination-fund allowlist must be configured explicitly. Shared Ommm v1 is deployed on Base at `0xD3244Ac3552e983bdf2b9DD5c0FE51410447b778` (DLang `public/dlang/ommm-deployment.json`). The adapter is deployed on Base at [`0xE04721e581C7647898B2a1fe36F3DB38f447e686`](https://basescan.org/address/0xE04721e581C7647898B2a1fe36F3DB38f447e686#code) (compiler 0.8.24, viaIR, optimizer runs 1, cancun; verified on BaseScan and Sourcify exact match). Admin and funding operator: `0x807061DF657A7697c04045dA7d16D941861cAABc`. Allowlisted funds `dbusk-promotionals` and `decentcanopy-promotionals` were created on the router for it, and the router approved Ommm as an asset; see `deployments/base-ommm-settlement-adapter.json`. `fundOmmm` stays unusable until the Ommm owner opens a pool for the adapter with `openPool` and deposits the USDC that `requiredAssets` reports for its budget. Prototype recovery remains enabled.

Receiving acceptance uses the actual shared `Ommm.sol` and
`DLangOmmmLearningPool.sol` from DLang draft #10 (`a79892e15c27d708890a620d1fdfcc031a8e926d`),
compiled by its `contract-tools/ommm-artifact.mjs`, not duplicated token code. The
local `test/integration/OmmmActual.cjs` verifies reward/gift payouts, invariant
mint-time redemption price, independent learning allowance, exact 10% dilution
boundary and transaction rollback:

```sh
DLANG_CONTRACT_TOOLS=/path/to/DLang/contract-tools npx hardhat test test/integration/OmmmActual.cjs
```

This is a local synthetic-USDC rehearsal, not deployment or funding. Deployment,
pool funding, router asset/fund authorization and worker/frontend activation are
separate gates. Old Voice playback obligations must be reconciled before any pilot
retirement or recovery; token inventory alone is not evidence of no obligations.

## Getting started today

You do not need to deploy anything. ArtFi's contracts are already live; you just clone the repo, run it locally, and connect your wallet to the main deployed contracts.

The app can also be mirrored on IPFS. The pinned interface loads current payroll and Canopy data from GitHub Pages; email verification and shared Pinata uploads use the hosted Render auth service. Local IPFS Desktop uploads go directly to your own node. A gateway origin must be allowed by the auth service before email and shared Pinata features work from that mirror.

### 1) Clone and install

```bash
git clone https://github.com/TheJollyLaMa/ArtFi.git
cd ArtFi
npm install
cp .env.example .env
```

### 2) Point your local setup at the live contracts

Fill in `.env` with the already-deployed addresses (do not generate new ones):

- `ARTFI_PROTOCOL_ADDRESS`
- `ARTFI_NETWORK_REGISTRY_ADDRESS`
- `ARTFI_SETTLEMENT_ROUTER_ADDRESS`
- `ART_TOKEN_ADDRESS`

These are the same contracts everyone else in ArtFi is using. Your local setup calls and posts to them; it does not create separate copies of them.

### 3) Run the app locally

```bash
npx http-server . -p 8002
```

Open `index.html` in the browser, connect your wallet, and you can create requests, fund offers, or manage your node reward settings against the live contracts.

### 4) Register and run a node (optional, but recommended)

Generate the required node hashes and register the node against the live registry:

```bash
npm run network:node-hashes
npm run network:register-node
```

An admin must approve your node before spot-checks count. Once approved, help build the read-only network index:

```bash
npm run index:network
```

### 5) Run the tests (optional, for contributors)

```bash
npm test
```

Deploying your own copy of `ArtFiProtocol`, `ArtFiNetworkRegistry`, and `ArtFiSettlementRouter` with `scripts/deploy.js` is only for someone forking the entire system into their own independent network. That is not what we're suggesting here — everyone in this soft launch shares the same main contracts.

### Reward NFT escrow sidecar (deployed on Base)

The settlement router handles only ETH and ERC-20, so `RewardNftEscrow` is a shared sidecar that holds Supporter NFTs (ERC-1155) and allowlisted ERC-721 rewards for campaigns, promotions and live performances. Each lot is keyed by a `bytes32` escrow ID (for example, `keccak256("decentbusking:campaign:<id>")`). A depositor sends tokens with `safeTransferFrom(..., abi.encode(escrowId, claimDeadline))`. The releaser pays winners one at a time with a unique `workRef`. After the claim deadline, the depositor or admin reclaims whatever remains. Only collections allowlisted with `setTokenKind` and senders with `DEPOSITOR_ROLE` can deposit. It is deployed at [`0x7a3C23dcAaa4cF3e87a41bEF113aCFb490E86b91`](https://basescan.org/address/0x7a3C23dcAaa4cF3e87a41bEF113aCFb490E86b91#code) (compiler 0.8.24, viaIR, optimizer runs 1, cancun; verified on BaseScan and Sourcify with an exact match). The admin, depositor and releaser is `0x807061DF657A7697c04045dA7d16D941861cAABc`. The only allowlisted collection is the Base DecentNFT v0.2 Supporter collection `0xe63ec9f8228720baac2fd528c0a6d06b3dc5439b`; see `deployments/base-reward-nft-escrow.json`. Prototype recovery remains enabled. To redeploy, run `node scripts/deployRewardNftEscrow.mjs` to dry-run, then add `--broadcast` to deploy.

## Soft launch note

ArtFi is ready for a soft launch with our first small group of participants.

It is intentionally simple:

- people can request ART on clear terms while waiting for a first Artizen payout
- people can earn ART directly through repo work or by running node infrastructure
- the protocol keeps requests, offers, and payouts transparent and auditable on-chain

The point is not perfection; it is to get the first 12 people moving, earning, and connected without friction.

If you are one of the first 12, start with one of these:

- post a request with your terms (asset, amount, repayment, deadline)
- review an open request and fund it as an offer
- claim a `bounty:` or `test-bounty:` labeled issue
- register an IPFS node and help keep the data layer alive

That is enough to get going today.

## License

Code: [Apache-2.0](LICENSE) · Art and docs: [CC BY 4.0](LICENSES/CC-BY-4.0.txt) · Please keep the [NOTICE](NOTICE) and give The Jolly LaMa / A Decent Agency a head nod when you reuse this work.
Support the work with a [Supporter DNFT](https://thejollylama.github.io/DecentMarket/).


## Link previews

Public entry pages include static Open Graph and Twitter large-image metadata,
with an absolute HTTPS image URL. The 1200 x 630 JPEG at
`assets/social-preview.jpg` previews this public website without a connected wallet.
Keep the image in the deployed artifact when changing the build. After updating
it, check the raw HTML and image response as a crawler; Discord and other services
may cache earlier previews. ENS/IPFS snapshots need a separate site publication;
metadata alone does not update an existing immutable snapshot.
