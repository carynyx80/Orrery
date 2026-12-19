// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PositionInfo} from "@uniswap/v4-periphery/src/libraries/PositionInfoLibrary.sol";

/// @notice Subset of the Uniswap v4 periphery `IPositionManager` (deployed on Robinhood Chain 4663 at
///         0x58daec3116aae6D93017bAAea7749052E8a04fA7) used by Orrery. The full periphery interface pulls in
///         Permit2/solmate sources that are not vendored, so only the members Orrery calls are declared here.
interface IPositionManagerMinimal {
    function modifyLiquidities(bytes calldata unlockData, uint256 deadline) external payable;
    function getPoolAndPositionInfo(uint256 tokenId) external view returns (PoolKey memory, PositionInfo);
    function getPositionLiquidity(uint256 tokenId) external view returns (uint128 liquidity);
    function nextTokenId() external view returns (uint256);
    function ownerOf(uint256 tokenId) external view returns (address);
    function transferFrom(address from, address to, uint256 tokenId) external;
}
