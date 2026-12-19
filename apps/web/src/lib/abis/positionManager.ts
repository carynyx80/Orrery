import { parseAbi } from "viem";

/** Uniswap v4 PositionManager (ERC-721). No enumerable extension: ownership is discovered via Transfer logs + ownerOf. */
export const positionManagerAbi = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 indexed id)",
  "function ownerOf(uint256 id) view returns (address)",
  "function balanceOf(address owner) view returns (uint256)",
  "function nextTokenId() view returns (uint256)",
  "function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)",
  "function getPoolAndPositionInfo(uint256 tokenId) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, uint256 info)",
  "function approve(address spender, uint256 id)",
  "function getApproved(uint256 id) view returns (address)",
]);
