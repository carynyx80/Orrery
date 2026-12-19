// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";
import {V4LiquidityHelper} from "../mocks/trading/V4LiquidityHelper.sol";

/// @notice Provides a REAL Uniswap v4 PoolManager. Offline: the verified runtime bytecode of the Robinhood Chain
///         PoolManager (0x8366...0951, read at block 141,845,235, keccak 0xbd388118...5626) is etched at its canonical
///         address (its NoDelegateCall immutable pins it there). On a fork the live contract is used as-is.
///         v4-core's PoolManager.sol pins `pragma solidity 0.8.26`, so it cannot be compiled with this 0.8.28 project.
abstract contract V4Harness is Test {
    address internal constant POOL_MANAGER_ADDR = 0x8366a39CC670B4001A1121B8F6A443A643e40951;
    bytes32 internal constant POOL_MANAGER_CODEHASH =
        0xbd3881180b547f5fe817545743cfb4343e96b1bc6640dcd70c106b0066e95626;

    IPoolManager internal manager;
    V4LiquidityHelper internal liquidityHelper;

    function _setUpPoolManager() internal {
        if (POOL_MANAGER_ADDR.code.length == 0) {
            string memory hexCode = vm.trim(vm.readFile("test/fixtures/PoolManager.4663.runtime.hex"));
            vm.etch(POOL_MANAGER_ADDR, vm.parseBytes(hexCode));
        }
        assertEq(POOL_MANAGER_ADDR.codehash, POOL_MANAGER_CODEHASH, "PoolManager code mismatch");
        manager = IPoolManager(POOL_MANAGER_ADDR);
        liquidityHelper = new V4LiquidityHelper(manager);
        vm.label(POOL_MANAGER_ADDR, "PoolManager");
    }

    function _key(address a, address b, uint24 fee, int24 spacing) internal pure returns (PoolKey memory) {
        (address c0, address c1) = a < b ? (a, b) : (b, a);
        return PoolKey(Currency.wrap(c0), Currency.wrap(c1), fee, spacing, IHooks(address(0)));
    }

    /// @dev Initializes a hookless pool where 1 raw unit of `a` is worth `bRawPerARaw = num/den` raw units of `b`,
    ///      then adds full-range liquidity funded by this test contract.
    function _createPool(address a, address b, uint24 fee, int24 spacing, uint256 num, uint256 den, uint128 liquidity)
        internal
        returns (PoolKey memory key)
    {
        key = _key(a, b, fee, spacing);
        (uint256 n, uint256 d) = a < b ? (num, den) : (den, num);
        uint160 sqrtPriceX96 = uint160(Math.sqrt(Math.mulDiv(n, 1 << 192, d)));
        manager.initialize(key, sqrtPriceX96);
        IERC20(a).approve(address(liquidityHelper), type(uint256).max);
        IERC20(b).approve(address(liquidityHelper), type(uint256).max);
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 lower = (TickMath.MIN_TICK / spacing) * spacing;
        // forge-lint: disable-next-line(divide-before-multiply)
        int24 upper = (TickMath.MAX_TICK / spacing) * spacing;
        liquidityHelper.modifyLiquidity(key, lower, upper, int256(uint256(liquidity)));
    }
}
