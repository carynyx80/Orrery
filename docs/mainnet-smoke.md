# Orrery — Mainnet Smoke Test (§13.3 step 11)

Run after the contracts are deployed to Robinhood Chain 4663, verified on Blockscout, and
`packages/shared/deployments/4663.json` is committed (§13.3 steps 1–8), and after the API and web services are live
on Railway (steps 9–10). Use small amounts from a dedicated test wallet. Record every transaction hash; a row is
complete only when its check has been confirmed on `https://robinhoodchain.blockscout.com` and on the matching
Orrery page.

Status: **not started — contracts are not deployed** (deployment is pending a funded deployer key).

- Date (UTC):
- Operator:
- Test wallet:
- Deployment commit:
- Deployment block range:

| # | Flow | Step | Contract / call | Expected result | Tx hash | Confirmed |
|---|---|---|---|---|---|---|
| 1 | Vault | Small USDG deposit | `OrreryVault.deposit(assets, receiver)` | `Deposit` event; orUSDG shares minted; `/earn` shows the position | | |
| 2 | Vault | Withdraw | `OrreryVault.withdraw(assets, receiver, owner)` (or `redeem`) | `Withdraw` event; USDG returned; shares burned | | |
| 3 | Credit | Stock collateral deposit (NVDA or TSLA) | `OrreryCredit.depositCollateral(token, amountRaw)` | `CollateralDeposited` event; `/v1/credit/positions/:address` lists the balance | | |
| 4 | Credit | USDG borrow | `OrreryCredit.borrow(usdgAmount, to)` | `Borrowed` event (and `BorrowedFor` on the vault); health factor ≥ 1 | | |
| 5 | Credit | Full repay | `OrreryCredit.repay(borrower, type(uint256).max)` | `Repaid` event with `newScaledDebt = 0`; debt shows 0 | | |
| 6 | Swap | Live Uniswap v4 swap | `OrrerySwapRouter.swapExactInput(...)` | `OrrerySwap` event; `FeeBurnRouter.ProtocolFeeReceived` with `source = SWAP` and amount = 0.10 % of gross output | | |
| 7 | OTC | Vested deal creation | `OrreryOTC.createDeal(allowedTaker, sellToken, totalSell, minFill, buyToken, totalBuy, expiry, cliff, vesting)` | `OtcDealCreated` event; deal visible at `/otc/[dealId]` | | |
| 8 | OTC | Partial fill | `OrreryOTC.fillDeal(dealId, fillSellAmount, referrer)` | `OtcDealFilled` with `vestingId > 0` and `OtcVestingCreated`; `ProtocolFeeReceived` with `source = OTC` | | |
| 9 | OTC | Post-cliff claim | `OrreryOTC.claimVested(vestingId)` | `OtcVestingClaimed` event; claimed amount ≤ vested amount | | |
| 10 | Burn | Permissionless buyback-and-burn | `FeeBurnRouter.executeBuybackAndBurn(minOrryOut)` | `BuybackAndBurnExecuted`; `$ORRY` `totalSupply()` decreases by `orryBurned`; caller receives `bountyUsdg` = 0.5 % of processed USDG | | |

Supporting reads to record next to rows 6 and 10 (block number and value):

| Read | Before | After |
|---|---|---|
| `FeeBurnRouter.pendingUsdgForBurn()` | | |
| `FeeBurnRouter.revenueBySource(1)` (SWAP) | | |
| `FeeBurnRouter.revenueBySource(4)` (OTC) | | |
| `OrreryToken.totalSupply()` | | |
| Caller USDG balance | | |
| `GET /v1/burns/ledger` → `cumulative.orryBurnedRaw` | | |
