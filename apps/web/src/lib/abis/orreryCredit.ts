import { parseAbi } from "viem";

/** OrreryCredit (§5.4). Deposits approve OrreryCredit; repay approves the VAULT (USDG pulled via OrreryVault.repayFrom). */
export const orreryCreditAbi = parseAbi([
  "function depositCollateral(address token, uint256 amountRaw)",
  "function withdrawCollateral(address token, uint256 amountRaw, address to)",
  "function borrow(uint256 usdgAmount, address to)",
  "function repay(address borrower, uint256 usdgAmount)",
  "function depositAndBorrow(address token, uint256 collateralRaw, uint256 borrowUsdg, address to)",
  "function borrowAndSwap(uint256 borrowUsdg, address tokenOut, uint256 minOut, bytes v4Path)",
  "function accountCollateral(address user) view returns (address[] tokens, uint256[] amountsRaw)",
  "function debtOf(address user) view returns (uint256)",
  "function healthFactorWad(address user) view returns (uint256)",
  "function borrowPowerUsdWad(address user) view returns (uint256)",
  "function totalDebtUsdWad(address user) view returns (uint256)",
]);
