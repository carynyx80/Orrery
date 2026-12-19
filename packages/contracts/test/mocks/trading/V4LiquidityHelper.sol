// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta, BalanceDeltaLibrary} from "v4-core/types/BalanceDelta.sol";
import {ModifyLiquidityParams} from "v4-core/types/PoolOperation.sol";

/// @notice Test-only helper that adds/removes liquidity on a real v4 PoolManager through unlock().
contract V4LiquidityHelper is IUnlockCallback {
    using BalanceDeltaLibrary for BalanceDelta;
    using SafeERC20 for IERC20;

    IPoolManager public immutable manager;

    constructor(IPoolManager manager_) {
        manager = manager_;
    }

    function modifyLiquidity(PoolKey memory key, int24 tickLower, int24 tickUpper, int256 liquidityDelta)
        external
        returns (BalanceDelta delta)
    {
        delta = abi.decode(
            manager.unlock(abi.encode(msg.sender, key, tickLower, tickUpper, liquidityDelta)), (BalanceDelta)
        );
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "not manager");
        (address payer, PoolKey memory key, int24 lower, int24 upper, int256 liq) =
            abi.decode(data, (address, PoolKey, int24, int24, int256));
        (BalanceDelta delta,) = manager.modifyLiquidity(key, ModifyLiquidityParams(lower, upper, liq, bytes32(0)), "");
        _resolve(key.currency0, delta.amount0(), payer);
        _resolve(key.currency1, delta.amount1(), payer);
        return abi.encode(delta);
    }

    function _resolve(Currency currency, int128 amount, address payer) internal {
        if (amount < 0) {
            manager.sync(currency);
            // forge-lint: disable-next-line(unsafe-typecast)
            IERC20(Currency.unwrap(currency)).safeTransferFrom(payer, address(manager), uint256(uint128(-amount)));
            manager.settle();
        } else if (amount > 0) {
            // forge-lint: disable-next-line(unsafe-typecast)
            manager.take(currency, payer, uint256(uint128(amount)));
        }
    }
}
