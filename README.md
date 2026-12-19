# Orrery

Orrery is an open-access, non-custodial prime trading, stock-backed credit and OTC block desk on **Robinhood Chain**
(chain id `4663`, an Arbitrum Orbit L2). In one app it offers:

- **Perps** on Hyperliquid through a browser-local, non-withdrawal agent key, with a 0.015 % builder fee and a
  1-Click Spot Hedge for spot holdings.
- **Swap** through Uniswap v4 via `OrrerySwapRouter` (0.10 % fee).
- **Credit**: borrow USDG against Robinhood tokenized stocks and ETFs (TSLA, NVDA, AAPL, SPY, QQQ, COIN, MSTR, SLV,
  USO), cbBTC and WETH (`OrreryCredit`), against Uniswap v4 LP NFTs (`OrreryLPCredit`), or peer-to-peer at a fixed
  APR (`OrreryFixedCredit`). Lenders earn in the `orUSDG` ERC-4626 vault (`OrreryVault`).
- **Pro OTC desk** (`OrreryOTC`): partial fills, private invite-link deals and on-chain cliff + linear vesting.
- **Buyback-and-burn**: all protocol revenue flows into `FeeBurnRouter`; anyone can trigger the USDG → $ORRY buyback
  and burn for a 0.5 % caller bounty, and every burn is listed on the live `/burns` ledger.

Six token addresses that impersonate verified assets are hard-denied in the contracts, the indexer and the UI. See
[docs/trust.md](docs/trust.md) for who holds what and what governance can and cannot do.

## Repository layout

```
apps/
  web/          Next.js 15 frontend (www.orrery.fit)
  api/          Fastify 5 + Prisma 6 API, reorg-safe Robinhood Chain indexer, Hyperliquid syncers, points engine
packages/
  contracts/    Foundry project: 13 protocol contracts + LP locker, unit / fuzz / invariant / fork tests
                (dependencies vendored under lib/, see lib/VENDORED.txt)
  shared/       Verified addresses, hard-deny list, feeds, parameters, generated contract ABIs, deployments
scripts/
  export-abis.mjs      Regenerates packages/shared/src/abis from Foundry artifacts
  hygiene-check.mjs    CI hygiene and safety grep gate
docs/           Verification log, threat model, phase status, smoke-test checklist, scope, trust model
.github/workflows/ci.yml
```

## Quickstart

Requirements: Node.js 22, pnpm 10 (`corepack enable`), Foundry (stable) and PostgreSQL 16 for the API.

```bash
pnpm install
pnpm --filter @orrery/shared build
```

**Contracts**

```bash
cd packages/contracts
forge build
forge test                                   # unit + fuzz + invariant (fork tests skip without FORK_TESTS=1)
FORK_TESTS=1 RBH_MAINNET_RPC_URL=https://rpc.mainnet.chain.robinhood.com forge test --match-path 'test/fork/**'
forge fmt --check
```

`foundry.toml` sets `offline = true` so builds use the installed solc 0.8.28 and the vendored libraries; set
`FOUNDRY_OFFLINE=false` once if solc 0.8.28 is not installed yet. After a contract ABI change, run
`node scripts/export-abis.mjs` to refresh `packages/shared/src/abis`.

**API** (`apps/api`, env vars in `apps/api/.env.example`)

```bash
export DATABASE_URL=postgresql://user:pass@localhost:5432/orrery
pnpm --filter @orrery/api prisma:migrate:deploy
pnpm --filter @orrery/api dev                # http://localhost:4000/v1/health, OpenAPI at /v1/openapi.json
```

The indexer and background jobs run in the same process unless `RUN_WORKER=false`. With no contracts in
`packages/shared/deployments/4663.json` the indexer idles and every endpoint returns honest zero states.

Tests run against a throwaway database (tables are truncated):

```bash
TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/orrery_test pnpm --filter @orrery/api test
```

**Web** (`apps/web`, env vars in `apps/web/.env.example`)

```bash
NEXT_PUBLIC_API_URL=http://localhost:4000 pnpm --filter @orrery/web dev   # http://localhost:3000
```

**Hygiene gate**

```bash
node scripts/hygiene-check.mjs                       # add --require-web-build after `pnpm --filter @orrery/web build`
```

## Hosting (Railway)

Everything runs on Railway in one project, **`orrery`**, with three services:

| Service | Source | Config | Notes |
|---|---|---|---|
| `web` | this repo, root `/` | `apps/web/railway.json` → `apps/web/Dockerfile` | Next.js standalone server on port 3000. `NEXT_PUBLIC_*` values are build args. |
| `api` | this repo, root `/` | `apps/api/railway.json` → `apps/api/Dockerfile` | Runs `prisma migrate deploy` on start, then the API and worker; health check `/v1/health`. |
| `Postgres` | Railway PostgreSQL 16 | — | Referenced from `api` as `DATABASE_URL=${{Postgres.DATABASE_URL}}`. |

Domains: the custom domain **`www.orrery.fit`** is the canonical host and is attached to `web`; the apex
`orrery.fit` is attached to the same service and permanently redirected to `https://www.orrery.fit` by the
host-based redirect in `apps/web/next.config.ts`. Point `NEXT_PUBLIC_API_URL` on `web` at the `api` service's public
domain, and keep `CORS_ORIGIN` on `api` at `https://www.orrery.fit,https://orrery.fit` (the default).

Contract deployment order and post-deploy checks are in spec §13.3; record smoke-test transactions in
[docs/mainnet-smoke.md](docs/mainnet-smoke.md).

## CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`: `pnpm install --frozen-lockfile`,
`forge fmt --check` and `forge test` (Foundry stable, `FOUNDRY_PROFILE=ci`), the shared build, the API typecheck and
test suite against a `postgres:16` service, the web production build and the hygiene gate. A weekly scheduled job
(also runnable by hand) runs the Robinhood Chain fork suite with `FORK_TESTS=1` and the `RBH_MAINNET_RPC_URL`
repository secret.

## Documentation

- [docs/verification-log.md](docs/verification-log.md) — live on-chain verification of every address, feed and chain property
- [docs/threat-model.md](docs/threat-model.md) — attack surfaces, implemented mitigations and residual risks
- [docs/phases.md](docs/phases.md) — what is built, what is verified and what is pending
- [docs/mainnet-smoke.md](docs/mainnet-smoke.md) — post-deployment smoke-test checklist
- [docs/scope.md](docs/scope.md) — what Orrery ships and deliberately does not build
- [docs/trust.md](docs/trust.md) — trust model, role holders and pause boundaries
