import mainnet from "../deployments/4663.json" with { type: "json" };
import testnet from "../deployments/46630.json" with { type: "json" };

export type OrreryContractName =
  | "OwnerTimelock" | "OrreryAssetRegistry" | "OrreryPriceOracle" | "FeeBurnRouter"
  | "OrreryVault" | "OrreryCredit" | "OrreryLPCredit" | "OrreryFixedCredit"
  | "OrrerySwapRouter" | "OrreryOTC" | "OrreryToken" | "OrreryVesting"
  | "OrreryRewardsDistributor" | "OrreryLpLocker";

export interface DeploymentFile {
  chainId: number;
  deployedAt: string | null;
  deployer: string | null;
  contracts: Partial<Record<OrreryContractName, `0x${string}`>>;
}

/** Addresses are written exclusively by Foundry deploy scripts (never hand-edited). */
export const DEPLOYMENTS: Record<number, DeploymentFile> = {
  4663: mainnet as DeploymentFile,
  46630: testnet as DeploymentFile,
};

export function deployedAddress(chainId: number, name: OrreryContractName): `0x${string}` | undefined {
  return DEPLOYMENTS[chainId]?.contracts[name];
}
