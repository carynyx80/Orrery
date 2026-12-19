# Orrery — Mainnet Deploy Runbook (Robinhood Chain `4663`)

Scripts: `packages/contracts/script/DeployCore.s.sol` (spec §13.3 steps 1–6), `DeployToken.s.sol` (step 7) and
`SmokeFork.s.sol` (fork-only rehearsal of the step 11 smoke checks). All commands run from `packages/contracts/`.

## 0. Read first: who controls the protocol

- **The company wallet `0x54d6A3C2cED47946CD7659C9adc28E6239370d16` is an EOA** (`eth_getCode = 0x`,
  verification-log "Extra"). As requested, it is the default for every role when the env var is unset:
  `SAFE_MULTISIG_ADDRESS` (sole OwnerTimelock proposer, executor and canceller), `PAUSE_GUARDIAN_ADDRESS`,
  `TEAM_VESTING_BENEFICIARY`, `LP_FEE_RECIPIENT`, `REWARDS_PUBLISHER_ADDRESS` and the LP-locker beneficiary.
- **Recommendation:** set `SAFE_MULTISIG_ADDRESS` to a Safe multisig (spec §7.4 calls for 3-of-5). With the default,
  one private key can schedule (and 24 h later execute) any owner action on every contract: listing collateral,
  changing oracles, moving the burn pool. `OwnerTimelock` has no admin, so **this choice cannot be changed later
  without redeploying the timelock and re-pointing every contract through it.**
- The deployer (`DEPLOYER_PRIVATE_KEY` or `--account/--ledger`) is only a temporary owner during `DeployCore`.
  It ends with no role anywhere; after `DeployToken` it holds only ~4.6e-12 ORRY of LP rounding dust.

## 1. Prerequisites

| Item | Value |
|---|---|
| Foundry | 1.5.x, `solc 0.8.28` (installed offline, `offline = true`) |
| RPC | `RBH_MAINNET_RPC_URL=https://rpc.mainnet.chain.robinhood.com` |
| Deployer ETH | **at least 0.005 ETH** on 4663 (computed need 0.00064 ETH, 2x margin 0.0013 ETH; see §6) |
| Deployer tokens | none (the ORRY pool is seeded single-sided; no USDG is needed) |
| Launch price | `ORRY_INITIAL_PRICE_USDG` (USDG per 1 ORRY): **a business decision, required, never defaulted** |
| Blockscout | `BLOCKSCOUT_API_KEY` (optional for Blockscout). The API answered a Cloudflare challenge from the build sandbox (verification-log V5); run verification from a normal machine. |

Env vars (see `packages/contracts/.env.example`; forge auto-loads `packages/contracts/.env`):

| Var | Used by | Default |
|---|---|---|
| `DEPLOYER_PRIVATE_KEY` | both | unset: sign with `--account` / `--ledger` / `--private-key` |
| `SAFE_MULTISIG_ADDRESS` | both | company wallet |
| `PAUSE_GUARDIAN_ADDRESS` | DeployCore | company wallet |
| `TEAM_VESTING_BENEFICIARY` | DeployToken | company wallet |
| `LP_FEE_RECIPIENT` | DeployToken | company wallet |
| `REWARDS_PUBLISHER_ADDRESS` | DeployToken | company wallet |
| `ORRERY_DEPLOY_CONFIRM=4663` | both | **required** for a real run: lets the scripts write `packages/shared/deployments/4663.json` |
| `ORRY_INITIAL_PRICE_USDG` | DeployToken | **required** (script reverts if unset) |
| `ORRY_POOL_FEE` / `ORRY_POOL_TICK_SPACING` | DeployToken | `3000` / `60`, no hooks |
| `REWARDS_MAX_EPOCH_ALLOCATION` | DeployToken | `288461e18` (15M / 52, rounded down) |
| `FORK_REHEARSAL=1` / `DEPLOYMENTS_OUT=<dir>` | all | rehearsal output redirect (never set these for the real run) |

**Output safety:** an anvil fork of 4663 also reports chain id 4663, so the scripts refuse to touch
`packages/shared/deployments/` unless `ORRERY_DEPLOY_CONFIRM=4663` is set, and `FORK_REHEARSAL=1` redirects
everything to the git-ignored `packages/contracts/broadcast-rehearsal/`. DeployCore also refuses to run if the
target file already records an `OrreryVault`; DeployToken refuses if it already records an `OrreryToken`.

## 2. Rehearse on a fork (do this the same day as the real run)

```bash
anvil --fork-url https://rpc.mainnet.chain.robinhood.com --port 8545
# second terminal, packages/contracts/
export FORK_REHEARSAL=1
export DEPLOYER_PRIVATE_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80   # anvil key #0 (public test key)
forge script script/DeployCore.s.sol  --rpc-url http://127.0.0.1:8545 --broadcast --slow
ORRY_INITIAL_PRICE_USDG=<price> forge script script/DeployToken.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --slow
forge script script/SmokeFork.s.sol   --rpc-url http://127.0.0.1:8545      # simulation only, must print ALL SMOKE CHECKS PASSED
rm -rf broadcast/DeployCore.s.sol/4663 broadcast/DeployToken.s.sol/4663 broadcast-rehearsal/*   # keep fork artefacts out of git
git status   # packages/shared/deployments/4663.json must be unchanged
```

## 3. Stage 1+2 — DeployCore (mainnet)

```bash
cd packages/contracts
export RBH_MAINNET_RPC_URL=https://rpc.mainnet.chain.robinhood.com
export ORRERY_DEPLOY_CONFIRM=4663
# export SAFE_MULTISIG_ADDRESS=0x...   # strongly recommended (see §0); unset = company wallet EOA
forge script script/DeployCore.s.sol \
  --rpc-url $RBH_MAINNET_RPC_URL --broadcast --slow \
  --verify --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
```

What it does (44 transactions): deploys `OwnerTimelock(86400, safe)` → `OrreryAssetRegistry` → `OrreryPriceOracle`
→ `FeeBurnRouter` (ORRY unset, burn disabled) → `OrreryVault` → `OrreryCredit` → `OrreryLPCredit` →
`OrreryFixedCredit` → `OrrerySwapRouter` → `OrreryOTC`, then:

- registry: USDG (enabled, LTV 0, supply cap 0 — needed for oracle pricing / LP pools, cannot be posted as Credit
  collateral), WETH, cbBTC (secondary BTC/USD, 300 bps breaker) and TSLA NVDA AAPL SPY QQQ COIN MSTR SLV USO with
  the §5.4 table. Stock USD caps are converted to raw units at the live Chainlink price x `uiMultiplier` (logged).
  **GLD is not listed.** Staleness: stocks 216,000 s, USDG 90,000 s, crypto 21,600 s (reasons in the script,
  numbers from verification-log V4). `fallbackAllowed` stays false.
- vault borrowers: Credit + LPCredit; `credit.setSwapRouter`; fee sources: SwapRouter, Vault, FixedCredit, OTC.
- default / conversion pools: USDG/WETH `200/4`, USDG/cbBTC `1500/15` (no hooks); `lpCredit.allowPool` for both.
- `transferOwnership(timelock)` on all 9 Ownable contracts (plain OZ `Ownable`: no accept step), then verifies
  owners, timelock roles, delay and a display price for every listed asset.
- writes `packages/shared/deployments/4663.json` (`chainId`, `deployedAt`, `deployer`, `contracts`).

If verification fails mid-way (Blockscout rate limit / challenge), re-run only verification:

```bash
forge script script/DeployCore.s.sol --rpc-url $RBH_MAINNET_RPC_URL --resume --verify \
  --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
```

## 4. Stage 3 — DeployToken (mainnet)

> **Current plan (2026-12-19): $ORRY launches on Pons, so DeployToken is NOT run.** Pons V2 tokens
> (factory `0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e`) are fixed-supply 1B, 18-decimal ERC20s with a public
> `burn(uint256)`, verified on-chain. After the Pons launch the timelock (company wallet proposes, executes 24 h later):
> 1. `FeeBurnRouter.setOrryToken(<ORRY address>)`
> 2. `FeeBurnRouter.setBuybackAdapter(<adapter>)` once the graduated pool is known (adapter implements
>    `IOrryBuybackAdapter`; the router enforces min-out and the exact USDG pull itself), or `enableBurn(fee,
>    tickSpacing, hooks)` if a USDG/$ORRY v4 pool exists.
> Burns cannot be enabled without `FeeBurnRouter.setOrryPriceReference(<TWAP reference>)` first: `enableBurn` and
> `setBuybackAdapter` revert with `PriceReferenceRequired` (a caller-supplied minimum alone can be sandwiched).
> Set `NEXT_PUBLIC_ORRY_TOKEN_ADDRESS` on the Railway web service so the site shows the token.
> Rehearse core-only with `SMOKE_CORE_ONLY=1 forge script script/SmokeFork.s.sol ...`.
> The section below is kept for reference.

```bash
export ORRERY_DEPLOY_CONFIRM=4663
export ORRY_INITIAL_PRICE_USDG=<decided launch price, e.g. 0.01>
forge script script/DeployToken.s.sol \
  --rpc-url $RBH_MAINNET_RPC_URL --broadcast --slow \
  --verify --verifier blockscout --verifier-url https://robinhoodchain.blockscout.com/api/
```

What it does (10 transactions): `OrreryVesting(funder = deployer)` → `OrreryToken` (75M to the deployer, 15M to the
RewardsDistributor at its nonce-predicted address, 10M to Vesting) → `OrreryRewardsDistributor(owner = timelock,
publisher)` → `vesting.initialize` (team beneficiary, 90 d cliff + 365 d linear) → `OrreryLpLocker(beneficiary =
safe, feeRecipient = LP_FEE_RECIPIENT, unlock = now + 365 d + 1 h)` → `PoolManager.initialize(ORRY/USDG)` at the
given price → Permit2 approval (ORRY only) → `PositionManager.modifyLiquidities(MINT_POSITION, SETTLE_PAIR)` of a
**single-sided ORRY range** entirely on the ORRY side of the current tick (no USDG) → `safeTransferFrom` of the LP NFT
into the locker (PositionManager mints without a receiver hook, so the NFT goes to the deployer first). It merges
the 4 token addresses into `4663.json` and writes the two Safe batch files below.

Front-running note: the script reverts if the ORRY/USDG pool was already initialized by someone else, and because the
mint allows 0 USDG, a pool initialized at a different price can never pull USDG from the deployer.

## 5. 24 h timelock flow (enable buyback-and-burn)

FeeBurnRouter is already owned by the timelock, so DeployToken does **not** call it. It writes:

- `packages/shared/deployments/4663.safe-batch.json` — one call `OwnerTimelock.scheduleBatch([FeeBurnRouter.setOrryToken(ORRY), FeeBurnRouter.enableBurn(fee, tickSpacing, 0x0)], predecessor 0, salt keccak256("orrery.stage3.enable-burn.v1"), delay 86400)`
- `packages/shared/deployments/4663.safe-batch-execute.json` — the matching `OwnerTimelock.executeBatch(...)`

The timelock operation id is in the file `meta.description` and in the script log.

**If `SAFE_MULTISIG_ADDRESS` is a Safe:** Safe{Wallet} → Apps → Transaction Builder → drag in
`4663.safe-batch.json` → create batch → collect signatures → execute. After at least 24 h
(`cast call $TIMELOCK "isOperationReady(bytes32)(bool)" <opId>` returns `true`), load
`4663.safe-batch-execute.json` the same way.

**If it is the company wallet EOA (default):** the Transaction Builder cannot be used; send the same calldata directly:

```bash
F=packages/shared/deployments    # from the repo root
TL=$(jq -r '.transactions[0].to' $F/4663.safe-batch.json)
cast send $TL $(jq -r '.transactions[0].data' $F/4663.safe-batch.json)         --rpc-url $RBH_MAINNET_RPC_URL --account company
# >= 24 h later:
cast send $TL $(jq -r '.transactions[0].data' $F/4663.safe-batch-execute.json) --rpc-url $RBH_MAINNET_RPC_URL --account company
cast call $(jq -r .contracts.FeeBurnRouter $F/4663.json) "burnEnabled()(bool)" --rpc-url $RBH_MAINNET_RPC_URL   # true
```

Every other owner action (risk-parameter changes, unpause, new pools) follows the same pattern:
`schedule`/`scheduleBatch` from the Safe, wait `getMinDelay()` (86,400 s, cannot go lower), then `execute`.

Until a TWAP `IOrryPriceReference` is set through the timelock, `executeBuybackAndBurn(minOrryOut)` requires the
caller to pass a non-zero `minOrryOut` (the keeper / UI must compute it from the pool quote).

## 6. Gas and ETH budget (measured in the fork rehearsal, 2026-12-19)

| Script | Txs | Gas used (anvil) | + L1 component (NodeInterface `gasEstimateL1Component`, live RPC) | Total |
|---|---|---|---|---|
| DeployCore | 44 | 27,401,241 | 32,904 | 27,434,145 |
| DeployToken | 10 | 4,531,838 | 6,247 | 4,538,085 |
| **Total** | 54 | 31,933,079 | 39,151 | **31,972,230** |

`cast gas-price --rpc-url https://rpc.mainnet.chain.robinhood.com` = 20,020,000 wei (0.02002 gwei, base fee ≈
0.02004 gwei) → **0.00064 ETH**; with a 2x margin **0.0013 ETH**. Fund the deployer with **≥ 0.005 ETH**: each
transaction must also be covered up-front at `gasLimit × maxFeePerGas` (forge uses 130 % gas limits and ~2x base
fee), and the gas price can move. The Safe batch transactions are paid by the Safe/company wallet (2 small txs).

## 7. After the run — what to commit

1. `packages/shared/deployments/4663.json` (core + token addresses).
2. `packages/shared/deployments/4663.safe-batch.json` and `4663.safe-batch-execute.json`.
3. Optionally the broadcast receipts `packages/contracts/broadcast/DeployCore.s.sol/4663/run-latest.json` and
   `broadcast/DeployToken.s.sol/4663/run-latest.json` (public data). **Never** commit `packages/contracts/cache/`
   (it holds the "sensitive values" copy of the run) or `.env`.
4. Regenerate ABIs if contracts changed, then deploy `apps/api` (Railway) and `apps/web` (Vercel) — §13.3 steps 9–10.
5. Run the §13.3 step 11 smoke checklist on mainnet with small amounts and record every tx hash in
   `docs/mainnet-smoke.md` (`SmokeFork.s.sol` shows the exact call sequence; it is fork-only and never broadcasts).

## 8. Rehearsal record (2026-12-19, anvil fork of 4663 at block 141,865,319, defaults = company wallet)

- DeployCore: 44/44 receipts status 1; DeployToken: 10/10 status 1. Committed `4663.json` unchanged.
- Smoke (`SmokeFork.s.sol`): vault deposit 100,000 / withdraw 1,000 USDG; 10 NVDA → borrow 500 USDG (HF 2.13) →
  repay 500.001164 USDG after 1 h, reserve fee swept to FeeBurnRouter; 1,000 USDG → 0.6346 WETH with the 10 bps WETH
  fee in FeeBurnRouter, WETH → USDG with USDG fee, WETH fee converted to USDG; OTC 1 WETH deal (1 d cliff, 7 d vest),
  0.4 WETH partial fill with a 2 USDG fee; Safe scheduled the Stage 3 batch, 24 h warp, executed → `burnEnabled`;
  buyback of 1,003.5 USDG burned 98,842 ORRY (supply 99,901,157.7) and paid a 5.0175 USDG (0.5 %) bounty; OTC claims
  after the cliff and at the end (0.4 WETH total); LP-locker fee claim returned 2.995447 USDG of LP fees.
