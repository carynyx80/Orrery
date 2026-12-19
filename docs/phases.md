# Orrery — Phase Status (§14)

Each phase lists what is done and how it was verified, and what is still pending and why. "Verified" means a
command was run and its result is quoted; anything not run is marked pending with the reason. Last updated
2026-12-19.

| Phase | Status |
|---|---|
| 1 — Foundation & live verification | Done, except the items that need hosts unreachable from the build sandbox (V6, V7, testnet) or a deployment (V8, V10) |
| 2 — Smart contracts & fork verification | Contracts and the unit/fuzz/invariant suites done; fork suites partly run; **deploy scripts not written** |
| 3 — Railway backend, indexer & growth engine | Done; Vitest suite green against Postgres 16; event ABIs are the generated contract ABIs |
| 4 — Frontend | Built; production build passes; Hyperliquid flows unverified against the live API |
| 5 — E2E hardening, threat model & deploy readiness | CI pipeline, hygiene gate and threat model done; **Playwright suite, testnet dry run and mainnet deployment pending** |

---

## Phase 1 — Foundation & live verification

**Done**
- pnpm + Turborepo monorepo (`apps/web`, `apps/api`, `packages/contracts`, `packages/shared`).
- Verified addresses, hard-deny list, feeds, Uniswap v4 contracts and default parameters committed in
  `packages/shared/src` (`tokens.ts`, `denylist.ts`, `feeds.ts`, `uniswap.ts`, `params.ts`).
- Live verification against mainnet 4663 recorded verbatim in [`verification-log.md`](./verification-log.md):
  - V1 chain id 4663 (RPC and ArbSys precompile), `block.timestamp` behaviour, Cancun opcodes — **with two findings**:
    `BLOBBASEFEE` is not supported, and `block.number` inside the EVM is the L1 block number.
  - V2 decimals, names and code for all 16 verified tokens and all 6 hard-denied addresses (supply and SPY
    `uiMultiplier` drift recorded).
  - V4 all 14 Chainlink feeds (descriptions, 8 decimals, heartbeat sampling) — **finding**: equity feeds are silent
    for up to 58.3 h over weekends, so stock `maxStaleSeconds` must be ≥ ~60 h.
  - V5 no `RHGLD / USD` feed exists; a `GLD / USD` feed does (GLD stays disabled as collateral).
  - V9 both UniversalRouters have code and point at the PoolManager.
  - Every address in `packages/shared` has code on 4663 (except the intentionally codeless hard-denied address);
    the company wallet is an **EOA**.

**Pending**
- **V6 / V7 (Hyperliquid builder fee, equity perps list): unverified.** `api.hyperliquid.xyz` was unreachable from the
  build sandbox (egress proxy). The exact `curl` commands are in the verification log; until they are run, the
  builder-fee approval string, the `f = 15` integer and the list of hedgeable equity perps are unconfirmed.
- **Testnet 46630: blocked.** The sandbox proxy rejected `rpc.testnet.chain.robinhood.com` and the testnet explorer
  (HTTP 403). This is not evidence that the testnet is down.
- **V3 (pool keys)** was owned by the swap-router workstream and is not recorded in the log.
- **V8 / V10** are deploy-time: Blockscout verification needs a deployment and `BLOCKSCOUT_API_KEY`; the Safe signer
  addresses, WalletConnect project id and pause-guardian address must be provided by the operator.

## Phase 2 — Smart contracts & fork verification

**Done**
- 13 protocol contracts plus `OrreryLpLocker` in `packages/contracts/src`: OrreryAssetRegistry,
  OrreryPriceOracle, OrreryVault, OrreryCredit, OrreryLPCredit, OrreryFixedCredit, OrrerySwapRouter, OrreryOTC,
  OrreryToken, OrreryVesting, OrreryRewardsDistributor, FeeBurnRouter, OwnerTimelock.
- `FOUNDRY_PROFILE=ci forge test` (Foundry 1.5.1-stable, solc 0.8.28, fuzz `runs = 10_000`):
  **27 suites, 252 passed, 0 failed, 14 skipped** — the 14 skipped tests are the fork tests, which return early
  unless `FORK_TESTS=1`.
- `forge fmt --check` passes (one over-long event line in `src/interfaces/IFeeBurnRouter.sol` is excluded in
  `foundry.toml` so the gate does not require editing contract sources).
- Generated ABIs for every contract exported to `packages/shared/src/abis` (`scripts/export-abis.mjs`) and consumed by
  the API and web.
- Fork test `OrreryLPCredit.fork.t.sol` run against live mainnet (2 passed): mint, lock, fee claim, partial
  liquidation and unlock through the live PositionManager, and spot-manipulation resistance of the valuation.

**Pending**
- **Deterministic deploy scripts (`packages/contracts/script`) are not written.** `packages/shared/deployments/4663.json`
  and `46630.json` are empty. The scripts must encode §13.3 steps 1–8, including per-asset `maxStaleSeconds` that
  respect the V4 weekend finding and the Safe (not the EOA) as `OwnerTimelock` proposer/executor.
- **Remaining fork suites** (`test/fork/TradingFork.t.sol`, `test/fork/core/CoreFork.t.sol`: live-token deposits and
  borrows, NVDA `uiMultiplier` scaling, hard-denied reverts, live swap fee delivery) have no recorded run in the
  verification log. CI runs them weekly once `secrets.RBH_MAINNET_RPC_URL` is set.
- **TWAP price reference for the buyback.** `FeeBurnRouter` accepts an `IOrryPriceReference`, but no 30-minute TWAP
  implementation exists yet (see [`threat-model.md`](./threat-model.md) §3). Needed before Stage 3 burns are enabled.

## Phase 3 — Railway backend, indexer & growth engine

**Done**
- Fastify 5 + Prisma 6 + Zod API (`apps/api`) with `/v1` routes for health, markets, credit, OTC, burns, rewards,
  referrals and leaderboard; OpenAPI at `/v1/openapi.json`; 120 req/min/IP rate limit; CORS locked to
  `https://www.orrery.fit` and `https://orrery.fit` by default.
- Reorg-safe indexer: 2,000-block chunks, cursor stored in the same transaction as events, `parentHash` check and
  12-block rollback with deterministic replay.
- Indexer and on-chain reads use the generated contract ABIs from `@orrery/shared` (no hand-written Orrery ABIs).
  Handlers are keyed by (contract, event name) because OrreryCredit, OrreryLPCredit and OrreryVault each emit a
  different `BadDebtRealized`. The burns ledger reads FeeBurnRouter's own getters (`previewBounty`,
  `cumulativeUsdgBurned`, `cumulativeOrryBurned`, `cumulativeBountiesPaidUsdg`, `cumulativeExternalRevenueUsdg`,
  `revenueBySource`); vault APYs come from the vault's `borrowRatePerYearRay` / `supplyRatePerYearRay`.
- Hyperliquid builder-fee and leaderboard syncers; open-access referrals (SIWE EIP-191, 3 tiers); weekly points
  epochs with OpenZeppelin Merkle proofs. Credit points use each borrower's exact on-chain debt
  (`newScaledDebt × borrowIndex`); LP points value a position at its lock block via `lpValueUsdWad` and reduce it pro
  rata on liquidation.
- Vitest suite against a local PostgreSQL 16 with migrations applied:
  `TEST_DATABASE_URL=postgresql://…/orrery_test pnpm --filter @orrery/api test` →
  **10 files, 56 tests passed, 0 skipped** (reorg rollback, OTC partial fill and vesting transitions, ABI round-trips,
  credit/LP/burn-router decoding, SIWE referrals and tier upgrades, Merkle proofs, Zod validation, routes).

**Pending**
- Hyperliquid syncers are tested against recorded fixtures only; live behaviour depends on V6/V7.
- The indexer values events at their block. The public RPC is not an archive node, so a backfill far behind head
  needs an archive-capable `RBH_MAINNET_RPC_URL`.

## Phase 4 — Frontend

**Done**
- Next.js 15 app with centralized `brand.ts` and swappable theme, intro and procedural audio, collapsible sidebar and
  mobile navigation, perps terminal with 1-Click Spot Hedge, swap, credit / LP / fixed P2P, earn, OTC desk, burns
  ledger, rewards, portfolio and docs pages.
- `pnpm --filter @orrery/web build` passes (production build, standalone output for Railway), and the hygiene gate
  finds no `E2E_WALLET` in `apps/web/.next`.

**Pending**
- Perps and spot-hedge flows have not been exercised against the live Hyperliquid API (V6/V7 blocked).
- Every on-chain screen shows honest empty states until the contracts are deployed and
  `packages/shared/deployments/4663.json` is filled.

## Phase 5 — E2E hardening, threat model & deploy readiness

**Done**
- `.github/workflows/ci.yml` (§13.2): `pnpm install --frozen-lockfile`; `forge fmt --check` and `forge test` with
  Foundry stable; shared build, API typecheck and tests against a `postgres:16` service; web build; hygiene gate
  (`scripts/hygiene-check.mjs --require-web-build`); weekly fork job using `secrets.RBH_MAINNET_RPC_URL` with
  `FORK_TESTS=1`.
- Hygiene gate run locally: 222 source files and the web build output scanned, **0 violations**.
- [`threat-model.md`](./threat-model.md) covering all six §12.3 surfaces with the mitigations as implemented and the
  live findings, plus governance key risk.
- Railway configs for `apps/api` and `apps/web` (`railway.json` + Dockerfiles).

**Pending**
- **Playwright E2E suite: not written.** `apps/web` has a `test:e2e` script but no Playwright config or specs.
- **Testnet 46630 dry run: blocked** by the sandbox proxy (and by the missing deploy scripts).
- **Mainnet deployment: pending a funded deployer key** (`DEPLOYER_PRIVATE_KEY`), the Safe signer addresses and
  `BLOCKSCOUT_API_KEY`. After deployment, run the §13.3 step 11 checklist and record every transaction hash in
  [`mainnet-smoke.md`](./mainnet-smoke.md).
