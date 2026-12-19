// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";

/// @notice Minimal subset of the Uniswap v4 PositionManager (0x58da...4fA7 on chain 4663) used by Orrery.
///         `PositionInfo` is a uint256 user-defined value type upstream, so it is ABI-identical to uint256 here.
interface IPositionManagerMinimal is IERC721 {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory poolKey, uint256 info);
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128 liquidity);
}
