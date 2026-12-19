import { parseAbi } from "viem";

/** OrreryVault (ERC-4626 orUSDG) + rate-model views. Replace with forge output when available. */
export const orreryVaultAbi = parseAbi([
  "function asset() view returns (address)",
  "function decimals() view returns (uint8)",
  "function totalAssets() view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function convertToAssets(uint256 shares) view returns (uint256)",
  "function convertToShares(uint256 assets) view returns (uint256)",
  "function previewDeposit(uint256 assets) view returns (uint256)",
  "function previewRedeem(uint256 shares) view returns (uint256)",
  "function maxWithdraw(address owner) view returns (uint256)",
  "function maxRedeem(address owner) view returns (uint256)",
  "function deposit(uint256 assets, address receiver) returns (uint256 shares)",
  "function redeem(uint256 shares, address receiver, address owner) returns (uint256 assets)",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256 shares)",
  "function utilizationWad() view returns (uint256)",
  "function borrowRatePerYearRay() view returns (uint256)",
  "function supplyRatePerYearRay() view returns (uint256)",
  "function availableLiquidity() view returns (uint256)",
  "function totalBorrows() view returns (uint256)",
  "function reserveFactorBps() view returns (uint16)",
]);
