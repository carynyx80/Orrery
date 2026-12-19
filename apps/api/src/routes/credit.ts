import { z } from "zod";
import { ok } from "../lib/envelope.js";
import { unavailable } from "../lib/errors.js";
import { zAddress } from "../lib/validation.js";
import { vaultRatesFromChain } from "../services/rates.js";
import type { ZApp } from "./types.js";

const errMsg = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0]! : String(e));

export async function creditRoutes(app: ZApp): Promise<void> {
  app.get(
    "/credit/markets",
    {
      schema: {
        tags: ["credit"],
        summary: "Enabled collateral assets with live price, uiMultiplier, oraclePaused, risk params and deposits",
      },
    },
    async () => {
      const { chain } = app.ctx;
      const [markets, vault] = await Promise.all([chain.collateralMarkets(), chain.vaultState().catch((e: unknown) => {
          throw unavailable("CHAIN_READ_FAILED", `OrreryVault read failed: ${errMsg(e)}`);
        })]);
      const rates = vault ? vaultRatesFromChain(vault) : null;
      return ok({
        deployed: {
          credit: chain.contracts.OrreryCredit !== undefined,
          oracle: chain.contracts.OrreryPriceOracle !== undefined,
          vault: chain.contracts.OrreryVault !== undefined,
        },
        vaultUtilizationBps: rates?.utilizationBps ?? 0,
        markets: markets.map((m) => ({
          symbol: m.symbol,
          address: m.address,
          decimals: m.decimals,
          isStock: m.isStock,
          priceWad: m.priceWad?.toString() ?? null,
          priceSource: m.priceSource,
          priceUpdatedAt: m.priceUpdatedAt,
          isStale: m.isStale,
          uiMultiplierWad: m.uiMultiplierWad?.toString() ?? null,
          oraclePaused: m.oraclePaused,
          ltvBps: m.ltvBps,
          liqThresholdBps: m.liqThresholdBps,
          liqBonusBps: m.liqBonusBps,
          supplyCap: m.supplyCap,
          totalDepositedRaw: m.totalDepositedRaw.toString(),
          utilizationBps: rates?.utilizationBps ?? 0,
          readError: m.readError,
        })),
      });
    },
  );

  app.get(
    "/credit/positions/:address",
    {
      schema: {
        tags: ["credit"],
        summary: "Cross-collateral balances, scaled debt, health factor, LP NFT positions and fixed-rate loans",
        params: z.object({ address: zAddress }),
      },
    },
    async (req) => {
      const { chain, db } = app.ctx;
      const user = req.params.address;

      let account = null;
      if (chain.contracts.OrreryCredit) {
        try {
          account = await chain.creditAccount(user);
        } catch (e) {
          throw unavailable("CHAIN_READ_FAILED", `OrreryCredit read failed: ${errMsg(e)}`);
        }
      }

      const lpContract = chain.contracts.OrreryLPCredit;
      const lpPositions: Array<{
        tokenId: string;
        poolId: string;
        liquidity: string;
        valueUsdE6AtLock: string | null;
        lockedAt: string;
        txHash: string;
        live: { debtUsdgRaw: string; healthFactorWad: string | null; valueUsdWad: string } | null;
        liveReadError: string | null;
      }> = [];
      if (lpContract) {
        const events = await db.protocolEvent.findMany({
          where: { contract: lpContract, eventName: { in: ["LPLocked", "LPLiquidated", "LPUnlocked"] } },
          orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        });
        const open = new Map<string, (typeof lpPositions)[number]>();
        for (const e of events) {
          const payload = e.payloadJson as { args: Record<string, string>; usdValueE6?: string | null };
          const args = payload.args;
          if (args.owner !== user) continue;
          const tokenId = args.tokenId!;
          if (e.eventName === "LPLocked") {
            open.set(tokenId, {
              tokenId,
              poolId: args.poolId!,
              liquidity: args.liquidity!,
              valueUsdE6AtLock: payload.usdValueE6 ?? null,
              lockedAt: e.blockTime.toISOString(),
              txHash: e.txHash,
              live: null,
              liveReadError: null,
            });
          } else if (e.eventName === "LPLiquidated") {
            const pos = open.get(tokenId);
            if (pos) {
              const left = BigInt(pos.liquidity) - BigInt(args.liquidityRemoved ?? "0");
              pos.liquidity = (left > 0n ? left : 0n).toString();
            }
          } else {
            open.delete(tokenId);
          }
        }
        await Promise.all(
          [...open.values()].map(async (pos) => {
            try {
              const live = await chain.lpPosition(BigInt(pos.tokenId));
              if (live) {
                pos.live = {
                  debtUsdgRaw: live.debtUsdg.toString(),
                  healthFactorWad: live.debtUsdg > 0n ? live.healthFactorWad.toString() : null,
                  valueUsdWad: live.valueUsdWad.toString(),
                };
              }
            } catch (e) {
              pos.liveReadError = errMsg(e);
            }
          }),
        );
        lpPositions.push(...open.values());
      }

      const fixedContract = chain.contracts.OrreryFixedCredit;
      const fixedLoans: Array<Record<string, string | number | boolean | null>> = [];
      if (fixedContract) {
        const events = await db.protocolEvent.findMany({
          where: {
            contract: fixedContract,
            eventName: { in: ["LenderOfferCreated", "BorrowerRequestCreated", "FixedLoanStarted", "FixedLoanRepaid", "DefaultCollateralClaimed"] },
          },
          orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        });
        // Loan terms (APR, duration) live on the offer or request a loan was started from.
        const terms = new Map<string, { aprBps: number; durationSeconds: number }>();
        const loans = new Map<string, Record<string, string | number | boolean | null>>();
        for (const e of events) {
          const args = (e.payloadJson as { args: Record<string, string> }).args;
          if (e.eventName === "LenderOfferCreated") {
            terms.set(`offer:${args.offerId}`, { aprBps: Number(args.aprBps), durationSeconds: Number(args.durationSeconds) });
          } else if (e.eventName === "BorrowerRequestCreated") {
            terms.set(`request:${args.requestId}`, { aprBps: Number(args.aprBps), durationSeconds: Number(args.durationSeconds) });
          } else if (e.eventName === "FixedLoanStarted") {
            if (args.lender !== user && args.borrower !== user) continue;
            const fromOffer = String(args.fromOffer) === "true";
            const t = terms.get(`${fromOffer ? "offer" : "request"}:${args.sourceId}`);
            loans.set(args.loanId!, {
              loanId: args.loanId!,
              role: args.lender === user ? "lender" : "borrower",
              lender: args.lender!,
              borrower: args.borrower!,
              fromOffer,
              sourceId: args.sourceId!,
              collateralToken: args.collateralToken!,
              collateralAmountRaw: args.collateralAmountRaw!,
              principalUsdgRaw: args.principalUsdg!,
              interestUsdgRaw: args.interestUsdg!,
              aprBps: t?.aprBps ?? null,
              durationSeconds: t?.durationSeconds ?? null,
              maturity: new Date(Number(args.maturity) * 1000).toISOString(),
              status: "active",
              startedTxHash: e.txHash,
            });
          } else {
            const loan = loans.get(args.loanId!);
            if (loan) loan.status = e.eventName === "FixedLoanRepaid" ? "repaid" : "defaulted";
          }
        }
        fixedLoans.push(...loans.values());
      }

      return ok({
        address: user,
        deployed: {
          credit: chain.contracts.OrreryCredit !== undefined,
          lpCredit: lpContract !== undefined,
          fixedCredit: fixedContract !== undefined,
        },
        collateral: (account?.collateral ?? [])
          .filter((c) => c.balanceRaw > 0n)
          .map((c) => ({ symbol: c.symbol, token: c.token, decimals: c.decimals, balanceRaw: c.balanceRaw.toString() })),
        scaledDebtRaw: (account?.scaledDebt ?? 0n).toString(),
        debtUsdgRaw: (account?.debtUsdg ?? 0n).toString(),
        healthFactorWad: account && account.debtUsdg > 0n ? account.healthFactorWad.toString() : null,
        lpPositions,
        fixedLoans,
      });
    },
  );
}
