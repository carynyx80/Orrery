import { parseAbi } from "viem";

/** OrreryLPCredit (§5.5). Locking requires PositionManager.approve(OrreryLPCredit, tokenId). */
export const orreryLPCreditAbi = parseAbi([
  "function lockLPAndBorrow(uint256 tokenId, uint256 borrowUsdg, address to)",
  "function claimLPFees(uint256 tokenId, address recipient)",
  "function repayAndUnlockLP(uint256 tokenId, uint256 repayUsdg)",
  "function lpValueUsdWad(uint256 tokenId) view returns (uint256)",
  "function healthFactorWad(uint256 tokenId) view returns (uint256)",
  "function debtOf(uint256 tokenId) view returns (uint256)",
  "function isPoolApproved(bytes32 poolId) view returns (bool)",
]);
