# Orrery — Scope (§1.2, §1.3)

Mirrors the `/docs/scope` page of the web app (`apps/web/src/components/info/docsContent.tsx`). If the two differ,
the web page is what users see; update both together.

## Deliberately not built

- **No Hyperliquid precompile perp-collateral borrowing.** Robinhood Chain is an Arbitrum Orbit L2 without
  Hyperliquid consensus precompiles, so Orrery never claims to borrow against open Hyperliquid perp positions. It
  borrows against tokenized stocks, cbBTC, WETH and Uniswap v4 LP NFTs instead.
- **No invite-code access gate.** Every trading, credit and OTC screen is open on day one.
- **No custodial trading deposits.** Orrery never holds user private keys or Hyperliquid withdrawal rights.
- **No upgradeable proxy backdoors.** Core contracts cannot be silently upgraded by admins. None of the contracts in
  `packages/contracts/src` is deployed behind a proxy.

## Rollout stages

1. **Stage 1 — Core prime hub.** Perps terminal with the 0.015 % builder fee and 1-Click Spot Hedge, Uniswap v4 swap
   router (0.10 %), orUSDG vault, stock and crypto cross-collateral credit, the OTC desk (partial fills, vesting,
   private links), the indexer and the transparency ledger.
2. **Stage 2 — LP credit, fixed P2P and growth.** Uniswap v4 LP NFT collateral, fixed-rate P2P loans, open-access
   referrals (10 % / 15 % / 25 %), weekly points epochs and the verifiable leaderboard.
3. **Stage 3 — $ORRY and the burn engine.** The fixed-supply token, vesting, rewards distributor, the $ORRY/USDG
   Uniswap v4 pool with its LP lock, and activation of the permissionless buyback-and-burn with the 0.5 % caller
   bounty.

Build and verification status for each stage is tracked in [`phases.md`](./phases.md): all three stages are built in
this repository; none is deployed yet.
