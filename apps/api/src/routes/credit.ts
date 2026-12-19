import { z } from "zod";
import { ok } from "../lib/envelope.js";
import { unavailable } from "../lib/errors.js";
import { zAddress } from "../lib/validation.js";
import { vaultRates } from "../services/rates.js";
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
      const rates = vault ? vaultRates(vault.totalAssets, vault.totalBorrows, vault.reserveFactorBps) : null;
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
      const lpPositions: Array<{ tokenId: string; valueUsdWadAtLock: string; lockedAt: string; txHash: string }> = [];
      if (lpContract) {
        const events = await db.protocolEvent.findMany({
          where: { contract: lpContract, eventName: { in: ["LPCollateralLocked", "LPCollateralUnlocked"] } },
          orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        });
        const open = new Map<string, (typeof lpPositions)[number]>();
        for (const e of events) {
          const args = (e.payloadJson as { args: Record<string, string> }).args;
          if (args.owner !== user) continue;
          if (e.eventName === "LPCollateralLocked") {
            open.set(args.tokenId!, { tokenId: args.tokenId!, valueUsdWadAtLock: args.valueUsdWad ?? "0", lockedAt: e.blockTime.toISOString(), txHash: e.txHash });
          } else {
            open.delete(args.tokenId!);
          }
        }
        lpPositions.push(...open.values());
      }

      const fixedContract = chain.contracts.OrreryFixedCredit;
      const fixedLoans: Array<Record<string, string | number>> = [];
      if (fixedContract) {
        const events = await db.protocolEvent.findMany({
          where: { contract: fixedContract, eventName: { in: ["FixedLoanStarted", "FixedLoanRepaid", "FixedLoanDefaultClaimed"] } },
          orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        });
        const loans = new Map<string, Record<string, string | number>>();
        for (const e of events) {
          const args = (e.payloadJson as { args: Record<string, string> }).args;
          const id = args.loanId!;
          if (e.eventName === "FixedLoanStarted") {
            if (args.lender !== user && args.borrower !== user) continue;
            loans.set(id, {
              loanId: id,
              role: args.lender === user ? "lender" : "borrower",
              lender: args.lender!,
              borrower: args.borrower!,
              collateralToken: args.collateralToken!,
              collateralAmountRaw: args.collateralAmountRaw!,
              principalUsdgRaw: args.principalUsdg!,
              aprBps: Number(args.aprBps),
              maturity: new Date(Number(args.maturity) * 1000).toISOString(),
              status: "active",
              startedTxHash: e.txHash,
            });
          } else {
            const loan = loans.get(id);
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
