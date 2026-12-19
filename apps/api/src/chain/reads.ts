import {
  COLLATERAL_RISK,
  FeeSource,
  TOKENS,
  feeBurnRouterAbi,
  feedForAsset,
  orreryCreditAbi,
  orreryLPCreditAbi,
  orreryPriceOracleAbi,
  orreryRewardsDistributorAbi,
  orreryVaultAbi,
  tokenByAddress,
  type RbhToken,
} from "@orrery/shared";
import type { PublicClient } from "viem";
import type { ContractMap } from "./deployments.js";
import { chainlinkAggregatorAbi, erc8056Abi } from "./viewAbis.js";

const WAD = 10n ** 18n;
const CHAINLINK_TO_WAD = 10n ** 10n; // all verified feeds are 8 decimals (§2.4)

export interface ChainlinkPrice {
  feed: `0x${string}`;
  answer: bigint;
  updatedAt: number;
  /** 8-decimal answer scaled to 18 decimals. */
  priceWad: bigint;
}

export interface StockState {
  uiMultiplierWad: bigint;
  oraclePaused: boolean;
}

export interface CollateralMarket {
  symbol: string;
  address: `0x${string}`;
  decimals: number;
  isStock: boolean;
  priceWad: bigint | null;
  priceSource: "orrery-oracle" | "chainlink" | null;
  priceUpdatedAt: number | null;
  isStale: boolean | null;
  uiMultiplierWad: bigint | null;
  oraclePaused: boolean | null;
  ltvBps: number;
  liqThresholdBps: number;
  liqBonusBps: number;
  supplyCap: string;
  totalDepositedRaw: bigint;
  readError: string | null;
}

export interface VaultState {
  totalAssets: bigint;
  totalSupply: bigint;
  /** currentTotalBorrows(): borrows including interest pending since the last accrual. */
  totalBorrows: bigint;
  reserveFactorBps: number;
  /** On-chain rate model outputs (RAY per year) at current utilization. */
  utilizationWad: bigint;
  borrowRatePerYearRay: bigint;
  supplyRatePerYearRay: bigint;
}

export interface BurnRouterState {
  pendingUsdgForBurn: bigint;
  minBurnThresholdUsdg: bigint;
  minBurnCooldown: bigint;
  maxBurnPerCallUsdg: bigint;
  callerBountyBps: bigint;
  lastBurnTimestamp: bigint;
  burnEnabled: boolean;
  cumulativeOrryBurned: bigint;
  /** USDG swapped into $ORRY across all burns (post-bounty). */
  cumulativeUsdgBurned: bigint;
  cumulativeBountiesPaidUsdg: bigint;
  cumulativeExternalRevenueUsdg: bigint;
  /** previewBounty(): USDG the next executeBuybackAndBurn() would process and the caller bounty on it. */
  nextBurnUsdgToProcess: bigint;
  nextBurnBountyUsdg: bigint;
  /** revenueBySource(source) per FeeSource index, in each source's accounting token raw units. */
  revenueBySource: Record<number, bigint>;
}

export interface LpPositionState {
  debtUsdg: bigint;
  healthFactorWad: bigint;
  valueUsdWad: bigint;
}

export interface CreditAccountState {
  collateral: Array<{ symbol: string; token: `0x${string}`; decimals: number; balanceRaw: bigint }>;
  scaledDebt: bigint;
  debtUsdg: bigint;
  healthFactorWad: bigint;
}

/** Everything the HTTP layer and jobs read from Robinhood Chain. Stubbed in tests. */
export interface ChainService {
  readonly contracts: ContractMap;
  headBlock(): Promise<bigint>;
  chainlinkPrice(feed: `0x${string}`, blockNumber?: bigint): Promise<ChainlinkPrice>;
  stockState(token: `0x${string}`, blockNumber?: bigint): Promise<StockState>;
  collateralMarkets(): Promise<CollateralMarket[]>;
  vaultState(): Promise<VaultState | null>;
  burnRouterState(): Promise<BurnRouterState | null>;
  creditAccount(user: `0x${string}`): Promise<CreditAccountState | null>;
  /** Live OrreryLPCredit valuation/debt for a locked LP NFT. */
  lpPosition(tokenId: bigint): Promise<LpPositionState | null>;
  /** OrreryLPCredit.lpValueUsdWad(tokenId) at a historical block (indexer enrichment). */
  lpValueUsdWad(tokenId: bigint, blockNumber?: bigint): Promise<bigint | null>;
  rewardsMaxEpochAllocation(): Promise<bigint | null>;
}

export function creditCollateralTokens(): RbhToken[] {
  return TOKENS.filter((t) => t.creditCollateral);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0]! : String(e));

export class ViemChainService implements ChainService {
  constructor(
    private readonly client: PublicClient,
    public readonly contracts: ContractMap,
  ) {}

  headBlock(): Promise<bigint> {
    return this.client.getBlockNumber({ cacheTime: 2_000 });
  }

  async chainlinkPrice(feed: `0x${string}`, blockNumber?: bigint): Promise<ChainlinkPrice> {
    const [, answer, , updatedAt] = await this.client.readContract({
      address: feed,
      abi: chainlinkAggregatorAbi,
      functionName: "latestRoundData",
      ...(blockNumber !== undefined ? { blockNumber } : {}),
    });
    if (answer <= 0n) throw new Error(`Chainlink feed ${feed} returned non-positive answer`);
    return { feed, answer, updatedAt: Number(updatedAt), priceWad: answer * CHAINLINK_TO_WAD };
  }

  async stockState(token: `0x${string}`, blockNumber?: bigint): Promise<StockState> {
    const opts = blockNumber !== undefined ? { blockNumber } : {};
    const [uiMultiplierWad, oraclePaused] = await Promise.all([
      this.client.readContract({ address: token, abi: erc8056Abi, functionName: "uiMultiplier", ...opts }),
      this.client.readContract({ address: token, abi: erc8056Abi, functionName: "oraclePaused", ...opts }),
    ]);
    return { uiMultiplierWad, oraclePaused };
  }

  async collateralMarkets(): Promise<CollateralMarket[]> {
    const oracle = this.contracts.OrreryPriceOracle;
    const credit = this.contracts.OrreryCredit;
    return Promise.all(
      creditCollateralTokens().map(async (t): Promise<CollateralMarket> => {
        const risk = COLLATERAL_RISK.find((r) => r.symbol === t.symbol);
        const token = t.address.toLowerCase() as `0x${string}`;
        const base: CollateralMarket = {
          symbol: t.symbol,
          address: token,
          decimals: t.decimals,
          isStock: t.isStock,
          priceWad: null,
          priceSource: null,
          priceUpdatedAt: null,
          isStale: null,
          uiMultiplierWad: null,
          oraclePaused: null,
          ltvBps: risk?.ltvBps ?? 0,
          liqThresholdBps: risk?.liqThresholdBps ?? 0,
          liqBonusBps: risk?.liqBonusBps ?? 0,
          supplyCap: risk?.supplyCap ?? "0",
          totalDepositedRaw: 0n,
          readError: null,
        };
        const errors: string[] = [];
        if (t.isStock) {
          try {
            const s = await this.stockState(token);
            base.uiMultiplierWad = s.uiMultiplierWad;
            base.oraclePaused = s.oraclePaused;
          } catch (e) {
            errors.push(`stock state: ${errMsg(e)}`);
          }
        }
        if (oracle) {
          try {
            const [priceWad, isStale, isIssuerPaused] = await this.client.readContract({
              address: oracle,
              abi: orreryPriceOracleAbi,
              functionName: "getDisplayPriceWad",
              args: [token],
            });
            base.priceWad = priceWad;
            base.priceSource = "orrery-oracle";
            base.isStale = isStale;
            if (t.isStock) base.oraclePaused = isIssuerPaused;
          } catch (e) {
            errors.push(`oracle: ${errMsg(e)}`);
          }
        }
        if (base.priceWad === null) {
          const feed = feedForAsset(t.symbol);
          if (feed) {
            try {
              const p = await this.chainlinkPrice(feed.proxy);
              base.priceWad = t.isStock && base.uiMultiplierWad !== null ? (p.priceWad * base.uiMultiplierWad) / WAD : p.priceWad;
              base.priceSource = "chainlink";
              base.priceUpdatedAt = p.updatedAt;
              if (t.isStock && base.uiMultiplierWad === null) {
                base.priceWad = null;
                base.priceSource = null;
                errors.push("price unavailable: uiMultiplier read failed");
              }
            } catch (e) {
              errors.push(`chainlink: ${errMsg(e)}`);
            }
          }
        }
        if (credit) {
          try {
            base.totalDepositedRaw = await this.client.readContract({
              address: credit,
              abi: orreryCreditAbi,
              functionName: "totalCollateralRaw",
              args: [token],
            });
          } catch (e) {
            errors.push(`credit: ${errMsg(e)}`);
          }
        }
        base.readError = errors.length > 0 ? errors.join("; ") : null;
        return base;
      }),
    );
  }

  async vaultState(): Promise<VaultState | null> {
    const vault = this.contracts.OrreryVault;
    if (!vault) return null;
    const v = { address: vault, abi: orreryVaultAbi } as const;
    const [totalAssets, totalSupply, totalBorrows, reserveFactorBps, utilizationWad, borrowRatePerYearRay, supplyRatePerYearRay] =
      await Promise.all([
        this.client.readContract({ ...v, functionName: "totalAssets" }),
        this.client.readContract({ ...v, functionName: "totalSupply" }),
        this.client.readContract({ ...v, functionName: "currentTotalBorrows" }),
        this.client.readContract({ ...v, functionName: "reserveFactorBps" }),
        this.client.readContract({ ...v, functionName: "utilizationWad" }),
        this.client.readContract({ ...v, functionName: "borrowRatePerYearRay" }),
        this.client.readContract({ ...v, functionName: "supplyRatePerYearRay" }),
      ]);
    return {
      totalAssets,
      totalSupply,
      totalBorrows,
      reserveFactorBps: Number(reserveFactorBps),
      utilizationWad,
      borrowRatePerYearRay,
      supplyRatePerYearRay,
    };
  }

  async burnRouterState(): Promise<BurnRouterState | null> {
    const router = this.contracts.FeeBurnRouter;
    if (!router) return null;
    const r = { address: router, abi: feeBurnRouterAbi } as const;
    const sources = Object.values(FeeSource).filter((v): v is FeeSource => typeof v === "number");
    const [
      pendingUsdgForBurn,
      minBurnThresholdUsdg,
      minBurnCooldown,
      maxBurnPerCallUsdg,
      callerBountyBps,
      lastBurnTimestamp,
      burnEnabled,
      cumulativeOrryBurned,
      cumulativeUsdgBurned,
      cumulativeBountiesPaidUsdg,
      cumulativeExternalRevenueUsdg,
      [nextBurnUsdgToProcess, nextBurnBountyUsdg],
      bySource,
    ] = await Promise.all([
      this.client.readContract({ ...r, functionName: "pendingUsdgForBurn" }),
      this.client.readContract({ ...r, functionName: "minBurnThresholdUsdg" }),
      this.client.readContract({ ...r, functionName: "minBurnCooldown" }),
      this.client.readContract({ ...r, functionName: "maxBurnPerCallUsdg" }),
      this.client.readContract({ ...r, functionName: "callerBountyBps" }),
      this.client.readContract({ ...r, functionName: "lastBurnTimestamp" }),
      this.client.readContract({ ...r, functionName: "burnEnabled" }),
      this.client.readContract({ ...r, functionName: "cumulativeOrryBurned" }),
      this.client.readContract({ ...r, functionName: "cumulativeUsdgBurned" }),
      this.client.readContract({ ...r, functionName: "cumulativeBountiesPaidUsdg" }),
      this.client.readContract({ ...r, functionName: "cumulativeExternalRevenueUsdg" }),
      this.client.readContract({ ...r, functionName: "previewBounty" }),
      Promise.all(sources.map((src) => this.client.readContract({ ...r, functionName: "revenueBySource", args: [src] }))),
    ]);
    return {
      pendingUsdgForBurn,
      minBurnThresholdUsdg,
      minBurnCooldown,
      maxBurnPerCallUsdg,
      callerBountyBps,
      lastBurnTimestamp,
      burnEnabled,
      cumulativeOrryBurned,
      cumulativeUsdgBurned,
      cumulativeBountiesPaidUsdg,
      cumulativeExternalRevenueUsdg,
      nextBurnUsdgToProcess,
      nextBurnBountyUsdg,
      revenueBySource: Object.fromEntries(sources.map((src, i) => [src, bySource[i]!])),
    };
  }

  async creditAccount(user: `0x${string}`): Promise<CreditAccountState | null> {
    const credit = this.contracts.OrreryCredit;
    if (!credit) return null;
    const c = { address: credit, abi: orreryCreditAbi } as const;
    const [[tokens, amounts], scaledDebt, debtUsdg, healthFactorWad] = await Promise.all([
      this.client.readContract({ ...c, functionName: "accountCollateral", args: [user] }),
      this.client.readContract({ ...c, functionName: "scaledDebtOf", args: [user] }),
      this.client.readContract({ ...c, functionName: "debtOf", args: [user] }),
      this.client.readContract({ ...c, functionName: "healthFactorWad", args: [user] }),
    ]);
    return {
      collateral: tokens.map((token, i) => {
        const meta = tokenByAddress(token);
        return {
          symbol: meta?.symbol ?? token.toLowerCase(),
          token: token.toLowerCase() as `0x${string}`,
          decimals: meta?.decimals ?? 18,
          balanceRaw: amounts[i] ?? 0n,
        };
      }),
      scaledDebt,
      debtUsdg,
      healthFactorWad,
    };
  }

  async lpPosition(tokenId: bigint): Promise<LpPositionState | null> {
    const lp = this.contracts.OrreryLPCredit;
    if (!lp) return null;
    const l = { address: lp, abi: orreryLPCreditAbi } as const;
    const [debtUsdg, healthFactorWad, valueUsdWad] = await Promise.all([
      this.client.readContract({ ...l, functionName: "debtOf", args: [tokenId] }),
      this.client.readContract({ ...l, functionName: "healthFactorWad", args: [tokenId] }),
      this.client.readContract({ ...l, functionName: "lpValueUsdWad", args: [tokenId] }),
    ]);
    return { debtUsdg, healthFactorWad, valueUsdWad };
  }

  async lpValueUsdWad(tokenId: bigint, blockNumber?: bigint): Promise<bigint | null> {
    const lp = this.contracts.OrreryLPCredit;
    if (!lp) return null;
    return this.client.readContract({
      address: lp,
      abi: orreryLPCreditAbi,
      functionName: "lpValueUsdWad",
      args: [tokenId],
      ...(blockNumber !== undefined ? { blockNumber } : {}),
    });
  }

  async rewardsMaxEpochAllocation(): Promise<bigint | null> {
    const dist = this.contracts.OrreryRewardsDistributor;
    if (!dist) return null;
    return this.client.readContract({ address: dist, abi: orreryRewardsDistributorAbi, functionName: "maxEpochAllocation" });
  }
}

