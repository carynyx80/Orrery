import { COLLATERAL_RISK, TOKENS, feedForAsset, type RbhToken } from "@orrery/shared";
import type { PublicClient } from "viem";
import type { ContractMap } from "./deployments.js";
import {
  chainlinkAggregatorAbi,
  creditViewAbi,
  erc8056Abi,
  feeBurnRouterViewAbi,
  priceOracleViewAbi,
  rewardsDistributorViewAbi,
  vaultViewAbi,
} from "./viewAbis.js";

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
  totalBorrows: bigint;
  reserveFactorBps: number;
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
              abi: priceOracleViewAbi,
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
              abi: creditViewAbi,
              functionName: "totalCollateral",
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
    const [totalAssets, totalSupply, totalBorrows, reserveFactorBps] = await Promise.all([
      this.client.readContract({ address: vault, abi: vaultViewAbi, functionName: "totalAssets" }),
      this.client.readContract({ address: vault, abi: vaultViewAbi, functionName: "totalSupply" }),
      this.client.readContract({ address: vault, abi: vaultViewAbi, functionName: "totalBorrows" }),
      this.client.readContract({ address: vault, abi: vaultViewAbi, functionName: "reserveFactorBps" }),
    ]);
    return { totalAssets, totalSupply, totalBorrows, reserveFactorBps: Number(reserveFactorBps) };
  }

  async burnRouterState(): Promise<BurnRouterState | null> {
    const router = this.contracts.FeeBurnRouter;
    if (!router) return null;
    const read = <F extends (typeof feeBurnRouterViewAbi)[number]["name"]>(functionName: F) =>
      this.client.readContract({ address: router, abi: feeBurnRouterViewAbi, functionName } as never) as Promise<unknown>;
    const [pending, threshold, cooldown, maxPerCall, bounty, last, enabled, cumulative] = await Promise.all([
      read("pendingUsdgForBurn"),
      read("minBurnThresholdUsdg"),
      read("minBurnCooldown"),
      read("maxBurnPerCallUsdg"),
      read("callerBountyBps"),
      read("lastBurnTimestamp"),
      read("burnEnabled"),
      read("cumulativeOrryBurned"),
    ]);
    return {
      pendingUsdgForBurn: pending as bigint,
      minBurnThresholdUsdg: threshold as bigint,
      minBurnCooldown: cooldown as bigint,
      maxBurnPerCallUsdg: maxPerCall as bigint,
      callerBountyBps: bounty as bigint,
      lastBurnTimestamp: last as bigint,
      burnEnabled: enabled as boolean,
      cumulativeOrryBurned: cumulative as bigint,
    };
  }

  async creditAccount(user: `0x${string}`): Promise<CreditAccountState | null> {
    const credit = this.contracts.OrreryCredit;
    if (!credit) return null;
    const tokens = creditCollateralTokens();
    const balances = await Promise.all(
      tokens.map((t) =>
        this.client.readContract({
          address: credit,
          abi: creditViewAbi,
          functionName: "collateralBalanceOf",
          args: [user, t.address],
        }),
      ),
    );
    const [scaledDebt, debtUsdg, healthFactorWad] = await Promise.all([
      this.client.readContract({ address: credit, abi: creditViewAbi, functionName: "scaledDebtOf", args: [user] }),
      this.client.readContract({ address: credit, abi: creditViewAbi, functionName: "debtOf", args: [user] }),
      this.client.readContract({ address: credit, abi: creditViewAbi, functionName: "healthFactorWad", args: [user] }),
    ]);
    return {
      collateral: tokens.map((t, i) => ({
        symbol: t.symbol,
        token: t.address.toLowerCase() as `0x${string}`,
        decimals: t.decimals,
        balanceRaw: balances[i]!,
      })),
      scaledDebt,
      debtUsdg,
      healthFactorWad,
    };
  }

  async rewardsMaxEpochAllocation(): Promise<bigint | null> {
    const dist = this.contracts.OrreryRewardsDistributor;
    if (!dist) return null;
    return this.client.readContract({ address: dist, abi: rewardsDistributorViewAbi, functionName: "maxEpochAllocation" });
  }
}

