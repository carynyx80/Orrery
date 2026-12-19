// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {PoolKey} from "v4-core/types/PoolKey.sol";
import {V4Harness} from "./V4Harness.sol";
import {MockERC20} from "../mocks/trading/MockERC20.sol";
import {MockOracle, MockOrryPriceReference} from "../mocks/trading/MockOracle.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {OrreryToken} from "../../src/token/OrreryToken.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {IOrreryPriceOracle} from "../../src/interfaces/IOrreryPriceOracle.sol";

/// @notice Real PoolManager + real OrreryToken + USDG/ORRY (100 ORRY per USDG) and WETH/USDG (2000 USDG) pools.
abstract contract FeeBurnFixture is V4Harness {
    MockERC20 internal usdg;
    MockERC20 internal weth;
    OrreryToken internal orry;
    MockOracle internal oracle;
    MockOrryPriceReference internal priceRef;
    FeeBurnRouter internal fbr;
    PoolKey internal orryPool;
    PoolKey internal wethPool;

    address internal owner = makeAddr("timelock");
    address internal source = makeAddr("feeSource");
    address internal keeper = makeAddr("keeper");

    function _setUpFeeBurn() internal {
        _setUpPoolManager();
        usdg = new MockERC20("Global Dollar", "USDG", 6);
        weth = new MockERC20("WETH", "WETH", 18);
        address[] memory r = new address[](1);
        r[0] = address(this);
        uint256[] memory a = new uint256[](1);
        a[0] = 100_000_000e18;
        orry = new OrreryToken(r, a);
        oracle = new MockOracle();
        priceRef = new MockOrryPriceReference();

        usdg.mint(address(this), 1e18);
        weth.mint(address(this), 1e30);
        orryPool = _createPool(address(usdg), address(orry), 3000, 60, 100e18, 1e6, 1e18);
        wethPool = _createPool(address(weth), address(usdg), 3000, 60, 2000e6, 1e18, 1e17);

        fbr = new FeeBurnRouter(manager, address(usdg), address(orry), IOrreryPriceOracle(address(oracle)), owner);
        vm.startPrank(owner);
        fbr.setFeeSource(source, true);
        priceRef.set(1e18); // lenient floor (pool trades ~100 ORRY/USDG); reference-specific tests set their own value
        fbr.setOrryPriceReference(priceRef);
        fbr.enableBurn(3000, 60, address(0));
        vm.stopPrank();
        oracle.setPrice(address(usdg), 1e18);
        oracle.setPrice(address(weth), 2000e18);
        vm.warp(1_800_000_000);
    }

    function _pushFee(address token, uint256 amount, IFeeBurnRouter.FeeSource src) internal {
        MockERC20(token).mint(source, amount);
        vm.startPrank(source);
        assertTrue(MockERC20(token).transfer(address(fbr), amount));
        fbr.notifyProtocolFee(token, amount, src);
        vm.stopPrank();
    }
}
