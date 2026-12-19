// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {FeeBurnFixture} from "../utils/FeeBurnFixture.sol";
import {FeeBurnRouter} from "../../src/token/FeeBurnRouter.sol";
import {IFeeBurnRouter} from "../../src/interfaces/IFeeBurnRouter.sol";
import {IOrryBuybackAdapter} from "../../src/interfaces/IOrryBuybackAdapter.sol";

/// @dev Pays `rate` ORRY wei per USDG wei; `pullBps` controls how much of the approved USDG it takes.
contract MockAdapter is IOrryBuybackAdapter {
    IERC20 public immutable usdg;
    IERC20 public immutable orry;
    uint256 public rate;
    uint256 public pullBps = 10_000;
    bool public tryOverPull;

    constructor(IERC20 usdg_, IERC20 orry_, uint256 rate_) {
        usdg = usdg_;
        orry = orry_;
        rate = rate_;
    }

    function setRate(uint256 r) external {
        rate = r;
    }

    function setPullBps(uint256 b) external {
        pullBps = b;
    }

    function setTryOverPull(bool v) external {
        tryOverPull = v;
    }

    function buyOrry(uint256 usdgIn) external returns (uint256 out) {
        uint256 pull = tryOverPull ? usdgIn + 1 : usdgIn * pullBps / 10_000;
        usdg.transferFrom(msg.sender, address(this), pull);
        out = pull * rate;
        orry.transfer(msg.sender, out);
    }
}

contract FeeBurnRouterAdapterTest is FeeBurnFixture {
    MockAdapter internal adapter;

    function setUp() public {
        _setUpFeeBurn();
        adapter = new MockAdapter(IERC20(address(usdg)), IERC20(address(orry)), 1e14); // 1 USDG -> 100 ORRY
        deal(address(orry), address(adapter), 10_000_000e18);
    }

    function _push(uint256 amt) internal {
        _pushFee(address(usdg), amt, IFeeBurnRouter.FeeSource.SWAP);
    }

    function test_setAdapter_onlyOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        fbr.setBuybackAdapter(adapter);
    }

    function test_setAdapter_requiresOrry() public {
        FeeBurnRouter f = new FeeBurnRouter(manager, address(usdg), address(0), fbr.priceOracle(), owner);
        vm.prank(owner);
        vm.expectRevert(FeeBurnRouter.OrryNotSet.selector);
        f.setBuybackAdapter(adapter);
    }

    function test_adapter_enablesBurnWithoutPool() public {
        FeeBurnRouter f = new FeeBurnRouter(manager, address(usdg), address(orry), fbr.priceOracle(), owner);
        assertFalse(f.burnEnabled());
        vm.startPrank(owner);
        vm.expectRevert(FeeBurnRouter.PriceReferenceRequired.selector);
        f.setBuybackAdapter(adapter);
        f.setOrryPriceReference(priceRef);
        f.setBuybackAdapter(adapter);
        vm.stopPrank();
        assertTrue(f.burnEnabled());
        vm.prank(owner);
        f.setBuybackAdapter(IOrryBuybackAdapter(address(0)));
        assertFalse(f.burnEnabled()); // no default pool to fall back to
    }

    function test_adapter_happyPath() public {
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        _push(1_000e6);
        uint256 supplyBefore = orry.totalSupply();
        vm.prank(keeper);
        uint256 burned = fbr.executeBuybackAndBurn(1);
        assertEq(burned, 995e6 * 1e14);
        assertEq(orry.totalSupply(), supplyBefore - burned);
        assertEq(usdg.balanceOf(address(adapter)), 995e6);
        assertEq(usdg.balanceOf(keeper), 5e6);
        assertEq(usdg.allowance(address(fbr), address(adapter)), 0);
        assertEq(orry.balanceOf(address(fbr)), 0);
        assertEq(fbr.cumulativeOrryBurned(), burned);
    }

    function test_adapter_referenceFloorBlocksSandwich() public {
        // Reference says 100 ORRY per USDG; an adapter (or manipulated pool) paying 50 is rejected even when the
        // caller passes minOrryOut = 1.
        priceRef.set(100e18);
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        adapter.setRate(0.5e14);
        _push(1_000e6);
        vm.expectRevert();
        fbr.executeBuybackAndBurn(1);
        adapter.setRate(1e14);
        fbr.executeBuybackAndBurn(1);
    }

    function test_adapter_minOutEnforced() public {
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        _push(1_000e6);
        uint256 tooMuch = 995e6 * 1e14 + 1;
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.InsufficientOrryOut.selector, tooMuch - 1, tooMuch));
        fbr.executeBuybackAndBurn(tooMuch);
    }

    function test_adapter_underPullReverts() public {
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        adapter.setPullBps(5_000);
        _push(1_000e6);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.AdapterPulledWrongAmount.selector, 497.5e6, 995e6));
        fbr.executeBuybackAndBurn(1);
    }

    function test_adapter_cannotOverPull() public {
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        adapter.setTryOverPull(true);
        _push(1_000e6);
        vm.expectRevert(); // allowance is exactly usdgIn
        fbr.executeBuybackAndBurn(1);
        assertEq(fbr.pendingUsdgForBurn(), 1_000e6);
    }

    function test_adapter_preexistingOrryNotCounted() public {
        // ORRY fees already held by the router must not be counted as buyback output.
        deal(address(orry), address(fbr), 50e18);
        vm.prank(owner);
        fbr.setBuybackAdapter(adapter);
        adapter.setRate(0);
        _push(1_000e6);
        uint256 floor = fbr.requiredOrryOut(995e6, 1);
        vm.expectRevert(abi.encodeWithSelector(FeeBurnRouter.InsufficientOrryOut.selector, 0, floor));
        fbr.executeBuybackAndBurn(1);
    }
}
