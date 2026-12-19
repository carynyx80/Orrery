import {
  feeBurnRouterAbi,
  orreryCreditAbi,
  orreryFixedCreditAbi,
  orreryLPCreditAbi,
  orreryOTCAbi,
  orreryRewardsDistributorAbi,
  orrerySwapRouterAbi,
  orreryVaultAbi,
  type OrreryContractName,
} from "@orrery/shared";
import type { Abi } from "viem";

/**
 * Event ABIs indexed from Orrery contracts on Robinhood Chain 4663.
 *
 * Every ABI is the Foundry artifact ABI generated into @orrery/shared (packages/shared/src/abis,
 * produced by scripts/export-abis.mjs from packages/contracts/out). viem decodes only `event`
 * entries from these, so the full contract ABI is passed through unchanged.
 *
 * Projection handlers in ./handlers.ts are keyed by (contract, eventName): two contracts emit
 * an event named BadDebtRealized with different arguments (OrreryCredit: borrower,
 * residualDebtUsdg; OrreryLPCredit: owner, tokenId, residualDebtUsdg; OrreryVault: borrower,
 * usdgAmount, totalBorrows), so an event name alone never identifies a handler.
 */
export const INDEXED_CONTRACTS = {
  OrreryVault: orreryVaultAbi,
  OrreryCredit: orreryCreditAbi,
  OrreryLPCredit: orreryLPCreditAbi,
  OrreryFixedCredit: orreryFixedCreditAbi,
  OrrerySwapRouter: orrerySwapRouterAbi,
  OrreryOTC: orreryOTCAbi,
  FeeBurnRouter: feeBurnRouterAbi,
  OrreryRewardsDistributor: orreryRewardsDistributorAbi,
} as const satisfies Partial<Record<OrreryContractName, Abi>>;

export type IndexedContractName = keyof typeof INDEXED_CONTRACTS;
export const INDEXED_CONTRACT_NAMES = Object.keys(INDEXED_CONTRACTS) as IndexedContractName[];

/** Event names declared by an indexed contract's ABI. */
export function eventNamesOf(contract: IndexedContractName): string[] {
  return (INDEXED_CONTRACTS[contract] as Abi).flatMap((e) => (e.type === "event" ? [e.name] : []));
}
