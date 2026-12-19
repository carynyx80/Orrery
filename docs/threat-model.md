# Orrery — Threat Model (§12.3)

Scope: the contracts in `packages/contracts/src`, the Railway API and indexer in `apps/api`, and the web app in
`apps/web`, as they stand in this repository. Each surface lists the attack, the mitigation **as implemented** (with
the code that implements it), the residual risk, and any live finding from
[`docs/verification-log.md`](./verification-log.md) that changes the picture. Nothing here describes a mitigation
that is not in the code; where the spec asks for something that is not yet built, it is listed as a gap.

Status of the system at the time of writing: **not deployed** (`packages/shared/deployments/4663.json` has no
contracts). Every parameter value quoted below is either a compile-time constant or the default in
`packages/shared/src/params.ts`; deploy-time values must be re-checked against this document.

## Platform facts that shape every surface (verification log V1, V4, company wallet)

| Fact (live, 2026-12-19) | Consequence |
|---|---|
| Robinhood Chain 4663 is an Arbitrum Orbit chain (ArbOS 116). Inside the EVM `block.number` returns the **L1** block number (26,663,868 vs L2 height 141,852,880) and advances in coarse L1 steps. | All interest, cliff, vesting, staleness, cooldown and timelock logic uses `block.timestamp`. A `grep` of `packages/contracts/src` finds no use of `block.number`. |
| `BLOBBASEFEE` (`block.blobbasefee`) is rejected by the chain; PUSH0, TSTORE/TLOAD and MCOPY execute. | `evm_version = "cancun"` is correct, and no contract may read `block.blobbasefee`. None does. |
| Equity/ETF Chainlink feeds go silent over weekends for up to **209,902 s (58.3 h)**, resuming Monday 01:00 UTC; `USDG / USD` has a 24 h heartbeat (max gap 86,487 s). | Per-asset `maxStaleSeconds` must exceed these gaps or borrows and stock liquidations revert every weekend (surface 1). |
| The company wallet `0x54d6…0d16` is an **EOA** (no code, nonce 50), not a multisig. | Any role assigned to it is a single-key role (surface "Governance key risk" below). |
| The public RPC `rpc.mainnet.chain.robinhood.com` is not an archive node (historical state for old blocks is unavailable). | The indexer values events at their block (USD pricing, LP lock valuation). Backfilling far behind head needs an archive-capable `RBH_MAINNET_RPC_URL`; otherwise those reads fail and the indexer retries the chunk rather than storing a wrong value. |

---

## 1. Equity weekend / market-hours price gaps

**Attack.** Tokenized equities trade 24/7 on-chain while their Chainlink feeds only update during market sessions.
Over a weekend the on-chain price is frozen; at the Monday open the feed can gap. A borrower can borrow against a
stale Friday price, or a stale price can let an unhealthy position go unliquidated until the gap resolves into bad
debt. Corporate actions change the share multiplier (SPY's `uiMultiplier()` moved from `1.001718` to `1.003984…`
between 2026-12-17 and 2026-12-19).

**Mitigations as implemented.**
- **Conservative stock LTVs.** Defaults in `COLLATERAL_RISK` (`packages/shared/src/params.ts`): SPY/QQQ 70 %,
  AAPL/NVDA/SLV/USO 65 %, TSLA/COIN/MSTR 55 %, with liquidation thresholds 8–13 points above LTV.
  `OrreryAssetRegistry` enforces `MAX_LTV_BPS = 8500` and a minimum threshold-to-LTV gap
  (`MIN_THRESHOLD_LTV_GAP_BPS`); hard-denied tokens can never be configured (`configureAsset` reverts
  `TokenHardDenied`).
- **Per-asset staleness bounds.** Each asset carries `maxStaleSeconds`, bounded on-chain to
  `[MIN_STALE_SECONDS = 60, MAX_STALE_SECONDS = 604,800]`. `OrreryPriceOracle._readFeed` classifies a feed as
  INVALID (no code, reverting, non-positive answer, `decimals() > 36`) or STALE (older than `maxStaleSeconds`).
- **Borrow path is strict.** `getBorrowPriceWad` reverts `PrimaryOracleStale` / `PrimaryOracleInvalid` on a bad
  primary feed, reverts `IssuerOraclePaused` when the stock token's `oraclePaused()` is true, and reverts
  `OracleDeviationExceeded` when a fresh secondary feed deviates from the primary by more than `maxDeviationBps`
  (capped at `MAX_DEVIATION_BPS = 1000`). Borrowing and collateral withdrawal against a stale or paused price are
  therefore impossible.
- **Liquidation path is never blocked by the secondary feed or by `oraclePaused()`.**
  `getLiquidationPriceWad` uses the fresh primary (taking the lower of primary and a fresh secondary), falls back to
  a fresh secondary only where governance set `fallbackAllowed[token]`, and does not consult `oraclePaused()`.
- **Live multiplier.** Stock prices are multiplied by the token's live `uiMultiplier()` on every read
  (`_applyMultiplier`); the API's pricer (`apps/api/src/chain/pricer.ts`) reads it at the event block. Nothing caches it.
- **Graceful partial liquidations.** `OrreryCredit` closes 50 % (`PARTIAL_CLOSE_BPS`) while HF ≥ 0.90
  (`PARTIAL_HF_FLOOR_WAD`) and allows 100 % below that floor or when remaining debt would be under
  `DUST_DEBT_USDG = 100 USDG`; seized collateral is capped by the account's balance (`computeSeize`).

**Live finding (V4) and residual risk.** The spec's "weekend-calibrated" bound has to be at least **~216,000 s
(60 h)** for equity feeds: a 48 h bound would make `getBorrowPriceWad` revert for every stock every weekend, and
— because the liquidation path also reverts `AllOraclesStale` when the primary is stale and no fallback is allowed —
would also halt stock liquidations for those hours. A 60 h bound in turn means a borrower may borrow against a price
up to 60 h old. The LTV headroom (30–45 %) is the buffer for a Monday gap; there is no separate weekend LTV haircut.
There is no deploy script yet that commits the per-asset `maxStaleSeconds`, so the value actually configured must be
checked against this finding at deployment (see [`phases.md`](./phases.md)). The verified Robinhood stock tokens
expose no on-chain secondary equity feed today, so `fallbackAllowed` cannot be used to keep stock liquidations
running over a weekend.

## 2. Uniswap v4 LP flash-loan valuation skew

**Attack.** An LP NFT's token amounts depend on the pool price. If collateral value were computed from the pool's
spot `slot0`, an attacker could move the price with a flash loan inside one transaction, inflate the value of a
locked position, borrow against it and leave the protocol with bad debt.

**Mitigations as implemented.**
- `OrreryLPCredit` never reads `slot0`. `positionValuation` derives the price as
  `_oracleSqrtPriceX96(price0Wad, decimals0, price1Wad, decimals1)` from `OrreryPriceOracle` prices for both
  currencies (borrow prices for borrowing, liquidation prices for liquidation) and computes amounts from the
  position's liquidity and tick range at that oracle price.
- Only allow-listed pools (`isPoolAllowed`, `PoolAllowed` / `PoolDisallowed` events) whose currencies are enabled,
  non-hard-denied registry assets can be locked.
- LP parameters are bounded on-chain: LTV `[MIN_LP_LTV_BPS = 1000, MAX_LP_LTV_BPS = 7500]`, liquidation threshold
  ≤ `MAX_LP_LIQ_THRESHOLD_BPS = 8500` with a ≥ 5 % gap, bonus `[100, 1000]` bps; defaults 60 % / 72 % / 7.5 %.
- Fee claims while indebted require HF ≥ 1.05 (`CLAIM_FEES_MIN_HF_WAD`), so fees cannot be drained to push a
  position under water; at liquidation, pending fees are credited to the owner (`LiquidationFeesCredited`) and not
  seized.
- The fork test `test_fork_rejectsSpotManipulationInValuation` (verification log, "Live Uniswap v4 PositionManager
  integration") moves the live pool price and asserts the valuation does not change.

**Residual risk.** The valuation is only as good as the two oracle prices: the stock-feed staleness of surface 1
applies to LP positions containing a stock token. The API's LP-collateral points value a position at its lock block
(`OrreryLPCredit.lpValueUsdWad`), which is also oracle-based.

## 3. MEV sandwiching of the permissionless `executeBuybackAndBurn()`

**Attack.** Anyone can trigger the buyback. A searcher can sandwich the `USDG → $ORRY` swap (buy before, sell after),
or trigger it themselves with a zero minimum output and extract the difference.

**Mitigations as implemented** (`packages/contracts/src/token/FeeBurnRouter.sol`).
- **Chunking.** Each call processes at most `maxBurnPerCallUsdg` (default 25,000 USDG; bounded to
  `[100, 1,000,000]` whole USDG) and is rate-limited by `minBurnCooldown` (default 1 h; `[300 s, 86,400 s]`) and a
  minimum pending balance `minBurnThresholdUsdg` (default 250 USDG; `[50, 5,000]`).
- **Slippage floor.** `requiredOrryOut(usdgToSwap, minOrryOut)` returns the larger of the caller's `minOrryOut` and
  `expected × (1 − maxBurnSlippageBps)`, where `expected` comes from the governance-set `orryPriceReference`
  (`IOrryPriceReference.orryPerUsdgWad()`); `maxBurnSlippageBps` is bounded to `[10, 1000]` bps (default 200). The
  swap reverts `InsufficientOrryOut` below that floor.
- **No reference, no zero-minimum burns.** If no price reference is set, `requiredOrryOut` reverts
  `MinOrryOutRequired` unless the caller supplies a non-zero `minOrryOut`.
- **Bounty is bounded and computed before the swap.** `bountyUsdg = floor(usdgToProcess × callerBountyBps / BPS)`
  (default 0.5 %, max `MAX_CALLER_BOUNTY_BPS = 100`); only `usdgToProcess − bountyUsdg` is swapped, and
  `BuybackAndBurnExecuted.usdgSpent` reports that post-bounty amount. Burning is off until governance calls
  `enableBurn` with the `$ORRY / USDG` pool key.

**Gap.** The spec asks for a 30-minute Uniswap v4 TWAP. The repository contains the `IOrryPriceReference` interface
but **no TWAP implementation** (v4 pools have no built-in oracle; it needs an oracle hook or an external keeper).
Until one is deployed and set with `setOrryPriceReference`, the only sandwich guard is the caller's own
`minOrryOut` plus chunking: a self-sandwiching caller can set a loose minimum. Stage 3 must not enable burns before
a reference is set.

## 4. ERC-4626 first-depositor inflation attack

**Attack.** The first depositor mints a tiny number of shares, donates assets directly to the vault to inflate the
share price, and later depositors' deposits round down to zero shares.

**Mitigations as implemented.** `OrreryVault` extends OpenZeppelin `ERC4626` and overrides
`_decimalsOffset()` to return **6** (`orUSDG` has 12 decimals of share precision over 6-decimal USDG). OZ's virtual
shares and assets make the donation attack unprofitable: the attacker would have to donate about 10⁶× the victim's
deposit to steal it. `totalAssets()` is computed from internal accounting (`cash() + currentTotalBorrows −
accruedProtocolFees`); a stateful invariant (`totalAssets() ≥ totalBorrows`, reserve factor ≤
`MAX_RESERVE_FACTOR_BPS = 2000`) and fuzz tests on share/asset rounding direction run in CI.

**Residual risk.** Negligible for the inflation attack. Bad debt (`realizeBadDebt`, `BadDebtRealized`) is socialized
to lenders through a lower `totalAssets()`, which is by design and visible on-chain.

## 5. Impostor / empty bridge token confusion

**Attack.** Users or integrations pick a token that looks like a verified asset — an 18-decimal "WBTC", an empty
gateway-derived "cbBTC" with a total supply of 1, a codeless "USDT0" address, or "• Robinhood Token"-styled
look-alikes (GME, DJT) that Robinhood did not issue (verification log V2 lists all six with live reads).

**Mitigations as implemented.**
- **Contracts.** `OrreryAssetRegistry.isHardDenied()` is a `pure` function over the six addresses compiled into
  bytecode; nothing can add to or remove from it. `configureAsset` rejects them, `isEnabled()` returns false for
  them, and every entry point re-checks: `OrrerySwapRouter` (both legs), `OrreryOTC.createDeal` (sell and buy
  token), `OrreryCredit` (collateral deposit and `borrowAndSwap` output), `OrreryLPCredit` (pool currencies) and
  `OrreryFixedCredit` (collateral). Fork tests assert `TokenHardDenied` for all six on the registry, swap router and
  OTC desk.
- **Indexer.** `apps/api/src/indexer/handlers.ts` checks every token-bearing event argument (`token`, `tokenIn`,
  `tokenOut`, `sellToken`, `buyToken`, `collateralToken`) with `isHardDenied` from `@orrery/shared`; a matching event
  is stored with a `hardDenied` flag and never projected into deals, revenue, volume or points.
- **Frontend.** Token selectors use the verified token list and `isHardDenied` from `@orrery/shared`; the docs
  security page lists the six addresses with their reasons.
- **CI.** `scripts/hygiene-check.mjs` fails the build if any of the six addresses appears in `apps/*/src` or
  `packages/*/src` outside `denylist.ts` and `OrreryAssetRegistry.sol`.

**Residual risk.** New impostors are not covered automatically; they are stopped only because collateral, LP and
fixed-credit paths require registry-enabled assets. The swap router and OTC desk accept any non-denied ERC-20 by
design, so the UI flags unverified tokens instead of blocking them.

## 6. Browser agent-key XSS exposure

**Attack.** Perps trading uses a Hyperliquid agent key generated in the browser. Script injection on the web origin
could read the key and trade on the user's Hyperliquid account.

**Mitigations as implemented.**
- **Non-withdrawal by protocol.** Hyperliquid agent keys can place and cancel orders but cannot withdraw or
  transfer funds; the user's wallet signs only an EIP-712 `ApproveAgent` message and the builder-fee approval.
- **Encrypted at rest** (`apps/web/src/lib/hyperliquid/agentKey.ts`): 32 random bytes from
  `crypto.getRandomValues`, encrypted with AES-GCM-256 in IndexedDB under a non-extractable WebCrypto key, or
  optionally a PBKDF2-SHA256 (310,000 iterations) passphrase key that is never stored. The decrypted key lives only in
  memory for the session.
- **Security headers** (`apps/web/next.config.ts`): a Content-Security-Policy with `default-src 'self'`,
  `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, plus a restricted `frame-src`.

**Residual risk.** The CSP allows `script-src 'self' 'unsafe-inline'`, which does not stop inline script injection;
a nonce-based CSP would. A non-extractable key still lets injected script on the same origin call `decrypt` while the
page is open, so an XSS can trade (not withdraw) until the user revokes the agent on Hyperliquid. Builder-fee and
agent behaviour against the live Hyperliquid API (V6, V7) has not been verified from the build sandbox.

---

## Governance key risk (from the live company-wallet finding)

**Design.** Admin ownership of every core contract is to be transferred to `OwnerTimelock`
(`packages/contracts/src/governance/OwnerTimelock.sol`): OpenZeppelin `TimelockController` whose constructor rejects
a delay below `MIN_DELAY = 86,400 s` and whose `getMinDelay()` never reports less, with a single address as both
proposer and executor (the `safeMultisig` constructor argument) and no open executor role. Governance can only move
parameters inside compile-time bounds (fees, LTVs, thresholds, burn parameters) and cannot seize collateral, block
repayments or withdrawals, pause liquidations, allow-list hard-denied tokens or mint `$ORRY` (fixed 100,000,000
supply, no mint function). The pause guardian can only call `pauseNewActivity()` on OrreryVault, OrreryCredit,
OrreryLPCredit, OrreryFixedCredit and OrreryOTC; repay, withdraw, redeem, liquidate, `cancelDeal` and `claimVested`
are never paused, and unpausing requires the owner (the timelock).

**Finding.** The company wallet `0x54d6a3c2ced47946cd7659c9adc28e6239370d16` is an **EOA**. If it is passed as
`safeMultisig`, the 24 h timelock is controlled by one private key: a compromise lets an attacker queue any
in-bounds parameter change (for example maximum LTVs, maximum fees, swapping the price oracle or burn price
reference) that executes 24 h later. The delay gives users time to exit, but only if someone is watching the
timelock's `CallScheduled` events. The same key as pause guardian can only pause new activity.

**Required before mainnet.** Deploy with the 3-of-5 Safe from verification item V10 as `safeMultisig` (and as the
proposer/executor of record), keep the EOA only as pause guardian / fee recipient if desired, and monitor
`CallScheduled` on the timelock. Until the Safe signer addresses are provided, the governance column of the trust
model ("controlled by a 3-of-5 Safe multisig") describes the intended deployment, not a deployed fact.

## Backend-specific notes

- **Reorgs.** The indexer verifies `parentHash === lastBlockHash` before advancing, rolls back the last 12 blocks of
  `ProtocolEvent` rows on a mismatch and replays projections deterministically (`apps/api/src/indexer/poller.ts`,
  covered by `apps/api/test/indexer.test.ts`).
- **Event identity.** Projections are keyed by (contract, event name): OrreryCredit, OrreryLPCredit and OrreryVault
  each emit a different `BadDebtRealized`, and only the emitting contract's handler or reader interprets it. Event ABIs
  are the generated Foundry artifacts exported by `@orrery/shared`, and a test round-trips every event the API reads
  through those ABIs.
- **Client-submitted data.** Leaderboard PnL and volume come only from the Hyperliquid Info API; referral mutations
  require an EIP-191 SIWE signature; all request inputs are Zod-validated and rate-limited to 120 requests/min/IP.
