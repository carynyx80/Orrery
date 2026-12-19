import { deployedAddress, type OrreryContractName } from "@orrery/shared";
import { isAddress } from "viem";
import { ACTIVE_CHAIN_ID } from "@/config/chains";

/**
 * $ORRY launches on Pons (not via our own deploy scripts), so its address may be absent from
 * packages/shared/deployments. NEXT_PUBLIC_ORRY_TOKEN_ADDRESS supplies it without a code change.
 * Must be referenced literally so Next.js inlines it at build time.
 */
const ORRY_TOKEN_ENV = process.env.NEXT_PUBLIC_ORRY_TOKEN_ADDRESS?.trim();
const ORRY_TOKEN_FALLBACK: `0x${string}` | undefined =
  ORRY_TOKEN_ENV && isAddress(ORRY_TOKEN_ENV, { strict: false }) ? (ORRY_TOKEN_ENV.toLowerCase() as `0x${string}`) : undefined;

/**
 * Deployed Orrery contract address from packages/shared/deployments, or undefined before deployment.
 * For OrreryToken, falls back to NEXT_PUBLIC_ORRY_TOKEN_ADDRESS when the deployments file has no entry.
 */
export function orreryAddress(name: OrreryContractName): `0x${string}` | undefined {
  const deployed = deployedAddress(ACTIVE_CHAIN_ID, name);
  if (deployed) return deployed;
  return name === "OrreryToken" ? ORRY_TOKEN_FALLBACK : undefined;
}

/** The $ORRY token address once known (deployments file or NEXT_PUBLIC_ORRY_TOKEN_ADDRESS). */
export function orryTokenAddress(): `0x${string}` | undefined {
  return orreryAddress("OrreryToken");
}
