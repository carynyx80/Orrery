# Orrery — Trust Model (§1.4)

Mirrors the `/docs/trust` page of the web app (`apps/web/src/lib/content.ts` `TRUST_MODEL` and
`apps/web/src/components/info/docsContent.tsx`). If the two differ, the web page is what users see; update both
together.

## Questions and exact answers

| Question | Answer |
|---|---|
| Who holds my Perps margin? | Your own Hyperliquid L1 account. Orrery requests only a browser-local non-withdrawal trading agent key and a 0.015 % builder fee approval. |
| Who holds my Credit collateral & Earn deposits? | Non-upgradeable OrreryCredit, OrreryLPCredit, OrreryFixedCredit and OrreryVault contracts on Robinhood Chain 4663. |
| Who holds my OTC escrow & vested blocks? | The non-upgradeable OrreryOTC contract. Makers may cancel unfilled remainders at any time; takers claim vested tokens linearly on-chain. |
| What can Orrery governance do? | Adjust bounded parameters (LTVs, caps, fees within hard ceilings) behind a 24-hour OwnerTimelock controlled by a 3-of-5 Safe multisig. The Pause Guardian can only pause new borrows, deposits or OTC listings. |
| What can Orrery governance never do? | Seize user collateral, block repayments or withdrawals, pause liquidations, allow-list hard-denied tokens, or mint additional $ORRY. |
| How are Hyperliquid builder fees burned? | They accrue in USDC on Hyperliquid at the builder address, are swept and bridged to USDG on Robinhood Chain, and are deposited via `FeeBurnRouter.depositExternalRevenue(amount, hlBatchRef)`. Every transaction hash is listed on `/burns`. |

## Role holders

The OwnerTimelock proposer/executor, the pause guardian, the team-vesting beneficiary, the LP-locker fee recipient
and the Hyperliquid builder address all default to the Orrery treasury wallet
`0x54d6a3c2ced47946cd7659c9adc28e6239370d16` on Robinhood Chain. Each role can be reassigned at deploy time, and the
governance roles are intended for a 3-of-5 Safe multisig.

That wallet is an externally owned account (verification log, "Company wallet"), so the "3-of-5 Safe" answer above
holds only once the Safe is passed to `OwnerTimelock` at deployment. See the governance key risk section of
[`threat-model.md`](./threat-model.md).

## Pause boundaries

- The pause guardian may only call `pauseNewActivity()`. In the contracts this exists on OrreryVault, OrreryCredit,
  OrreryLPCredit, OrreryFixedCredit and OrreryOTC (`packages/contracts/src/common/GuardedPause.sol`).
- Paused: new deposits, new borrows, new OTC listings (and new fixed-credit offers and requests).
- Never paused: repayments, withdrawals and redemptions, liquidations, OTC cancellations, vested token claims.
- Unpausing, or changing any risk or fee parameter, requires the 24-hour OwnerTimelock.
