# ArtFi Pages

The public ArtFi site deploys automatically from `main` through [Deploy ArtFi Pages](../.github/workflows/deploy-pages.yml).

The deployment publishes only:

- `index.html`
- public branding images
- `payroll-queue.json`
- the browser-side UCAN client
- browser-side contract ABIs
- `artizen-network-index.json`, rebuilt from Base events before deployment

Contracts, tests, npm files, `.env` values, the Pinata JWT, SMTP credentials, and the browser-auth server are never copied into the Pages artifact.

## Scheduled refresh and deployment failures

The workflow also runs hourly (at minute 17) to refresh the public Canopy index.
GitHub can email a failure notification for each scheduled run, even when the
commit on `main` has not changed.

The index rebuild uses PublicNode's public Base endpoint by default. The former
`https://mainnet.base.org` endpoint repeatedly returned HTTP 429 (`request limit
reached`), including for single-block queries, so smaller block ranges did not
resolve those failures. Set the repository Actions secret `BASE_RPC_URL` to use
a dedicated Base mainnet RPC endpoint instead. This secret is used only by the
indexer and is not included in the published site.

The indexer splits rejected log queries into smaller, sequential block ranges,
down to a single block if needed, and retries rate limits and server errors.
If Base RPC still rejects a single-block query, refuses the runner (HTTP 403) or
retries are exhausted, the workflow shows a warning and redeploys the site with
the last published `artizen-network-index.json`, so site changes still go live
while the index stays at its previous block. If no published index exists, the
site deploys without it and shows the network index as temporarily unavailable.
Check the **Rebuild public Canopy index from Base events** step for the HTTP
status and affected block range.

As of December 2026 no free Base RPC serves this history: PublicNode requires a
personal token for archive logs (HTTP 403) and the other public endpoints cap
`eth_getLogs` at 0–100 blocks or reject it. A fresh index needs `BASE_RPC_URL`
set to a keyed Base endpoint.

Pages must use **GitHub Actions** as its build source. Branch ("legacy") builds
publish the raw repository, race this workflow and drop the generated index.

## Browser authorization

GitHub Pages serves static files only. The **Authorize browser** control therefore needs `meta[name="artfi-auth-endpoint"]` in `index.html` pointed at the separately hosted ArtFi browser-auth service. That service must allow the exact Pages origin in `ARTFI_ALLOWED_ORIGINS` and must serve HTTPS.

The relative default `/api/browser-auth/start` is useful when a reverse proxy serves the static site and auth service together. For ordinary `*.github.io` hosting, replace it with the deployed auth service URL before the first production authorization test.

## First deployment

1. Enable **Settings → Pages → GitHub Actions** as the source, if Pages is not enabled yet.
2. Merge changes to `main` or run **Actions → Deploy ArtFi Pages → Run workflow**.
3. Confirm the generated Pages URL and use that exact origin in `ARTFI_ALLOWED_ORIGINS` on the auth service.
4. Configure the auth service's `ARTFI_AUTH_PUBLIC_URL` and Pinata/SMTP secrets separately.

## IPFS metadata reminder

The Pages deployment does not upload user metadata to IPFS. Before the first live advance, create and upload these JSON documents through Pinata or IPFS Desktop:

- `profile.json`
- `request.json`
- `offer.json`
- `outcome.json`

Use the resulting `ipfs://CID` values in the corresponding wallet transactions. Do not commit those JSON files, email addresses, private salts, UCAN keys, Pinata credentials, or sensitive plaintext to this repository. See [IPFS_UCAN.md](IPFS_UCAN.md) for the upload and encryption flow.