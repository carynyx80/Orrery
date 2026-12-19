// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CoreBase} from "../../unit/core/CoreBase.sol";
import {CoreHandler} from "./CoreHandler.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";
import {MockAggregator} from "../../mocks/core/MockAggregator.sol";

contract CoreInvariantsTest is CoreBase {
    CoreHandler internal handler;

    function setUp() public override {
        super.setUp();
        MockERC20[] memory toks = new MockERC20[](3);
        toks[0] = weth;
        toks[1] = cbbtc;
        toks[2] = nvda;
        MockAggregator[] memory fs = new MockAggregator[](4);
        fs[0] = wethFeed;
        fs[1] = cbbtcFeed;
        fs[2] = btcFeed;
        fs[3] = nvdaFeed;
        handler = new CoreHandler(vault, credit, usdg, owner, toks, fs);
        targetContract(address(handler));
    }

    function invariant_totalAssetsCoversBorrows() public view {
        assertGe(vault.totalAssets(), vault.totalBorrows());
        assertGe(vault.totalAssets(), vault.currentTotalBorrows());
    }

    function invariant_feesBackedByCash() public view {
        assertLe(vault.accruedProtocolFeesUsdg(), usdg.balanceOf(address(vault)));
    }

    function invariant_reserveFactorCapped() public view {
        assertLe(vault.reserveFactorBps(), 2000);
    }

    function invariant_noBorrowLeavesUnhealthy() public view {
        assertFalse(handler.borrowLeftUnhealthy());
    }

    function invariant_healthyCannotBeLiquidated() public view {
        assertFalse(handler.healthyLiquidated());
    }

    function invariant_collateralCustodied() public view {
        assertGe(weth.balanceOf(address(credit)), credit.totalCollateralRaw(address(weth)));
        assertGe(cbbtc.balanceOf(address(credit)), credit.totalCollateralRaw(address(cbbtc)));
        assertGe(nvda.balanceOf(address(credit)), credit.totalCollateralRaw(address(nvda)));
    }
}
