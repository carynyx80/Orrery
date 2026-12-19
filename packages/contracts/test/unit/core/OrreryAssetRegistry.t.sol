// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {CoreBase} from "./CoreBase.sol";
import {OrreryAssetRegistry} from "../../../src/core/OrreryAssetRegistry.sol";
import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";
import {MockERC20} from "../../mocks/core/MockERC20.sol";

contract OrreryAssetRegistryTest is CoreBase {
    event AssetConfigured(address indexed token, IAssetRegistry.AssetConfig cfg);

    function _denied() internal pure returns (address[6] memory d) {
        d[0] = 0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101;
        d[1] = 0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1;
        d[2] = 0x3BdE42a1dA8F1D95564f2c4a51a0cF73a725674C;
        d[3] = 0x1c8a973a8788C4A57371BEd1611830a83FD580F4;
        d[4] = 0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e;
        d[5] = 0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7;
    }

    function _baseCfg() internal view returns (IAssetRegistry.AssetConfig memory) {
        return _cfg(false, 18, 7500, 8200, 500, 1e24, address(wethFeed), address(0), 3600);
    }

    function test_isHardDenied_allSix() public view {
        address[6] memory d = _denied();
        for (uint256 i; i < 6; ++i) {
            assertTrue(registry.isHardDenied(d[i]));
            assertFalse(registry.isEnabled(d[i]));
        }
        assertFalse(registry.isHardDenied(address(weth)));
        assertFalse(registry.isHardDenied(address(0)));
    }

    function test_setAssetConfig_revertsForEveryHardDenied() public {
        address[6] memory d = _denied();
        IAssetRegistry.AssetConfig memory c = _baseCfg();
        for (uint256 i; i < 6; ++i) {
            // place a valid 18-dec token at the denied address so only the deny check can fail
            vm.etch(d[i], address(weth).code);
            vm.prank(owner);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, d[i]));
            registry.setAssetConfig(d[i], c);
        }
    }

    function test_setAssetConfig_onlyOwner() public {
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vm.prank(alice);
        registry.setAssetConfig(address(weth), _baseCfg());
    }

    function test_setAssetConfig_bounds() public {
        IAssetRegistry.AssetConfig memory c = _baseCfg();
        vm.startPrank(owner);

        c.ltvBps = 8501;
        c.liqThresholdBps = 9000;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.LtvTooHigh.selector, uint16(8501)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.liqThresholdBps = 9001;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.LiqThresholdTooHigh.selector, uint16(9001)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.liqThresholdBps = 7999;
        vm.expectRevert(
            abi.encodeWithSelector(OrreryAssetRegistry.LiqThresholdBelowLtvGap.selector, uint16(7500), uint16(7999))
        );
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.liqBonusBps = 1001;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.LiqBonusTooHigh.selector, uint16(1001)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.decimals = 19;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.DecimalsTooLarge.selector, uint8(19)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.decimals = 8;
        vm.expectRevert(
            abi.encodeWithSelector(OrreryAssetRegistry.DecimalsMismatch.selector, address(weth), uint8(8), uint8(18))
        );
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.chainlinkFeed = address(0);
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.MissingPrimaryFeed.selector, address(weth)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.secondaryFeed = c.chainlinkFeed;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.SecondaryEqualsPrimary.selector, address(weth)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.maxStaleSeconds = 59;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.StaleWindowOutOfBounds.selector, uint32(59)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.maxStaleSeconds = 604_801;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.StaleWindowOutOfBounds.selector, uint32(604_801)));
        registry.setAssetConfig(address(weth), c);

        c = _baseCfg();
        c.maxDeviationBps = 1001;
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.DeviationOutOfBounds.selector, uint16(1001)));
        registry.setAssetConfig(address(weth), c);

        vm.expectRevert(OrreryAssetRegistry.ZeroAddress.selector);
        registry.setAssetConfig(address(0), _baseCfg());

        address eoa = makeAddr("eoa");
        vm.expectRevert(abi.encodeWithSelector(OrreryAssetRegistry.DecimalsUnreadable.selector, eoa));
        registry.setAssetConfig(eoa, _baseCfg());
        vm.stopPrank();
    }

    function test_setAssetConfig_maxBoundsAccepted() public {
        IAssetRegistry.AssetConfig memory c = _baseCfg();
        c.ltvBps = 8500;
        c.liqThresholdBps = 9000;
        c.liqBonusBps = 1000;
        vm.prank(owner);
        registry.setAssetConfig(address(weth), c);
        assertEq(registry.getAssetConfig(address(weth)).ltvBps, 8500);
    }

    function test_listing_tracksUniqueAndEmits() public {
        address[] memory listed = registry.listedAssets();
        assertEq(listed.length, 3);
        assertEq(listed[0], address(weth));
        assertEq(listed[1], address(cbbtc));
        assertEq(listed[2], address(nvda));

        MockERC20 link = new MockERC20("LINK", "LINK", 18);
        IAssetRegistry.AssetConfig memory c = _baseCfg();
        c.enabled = false;
        vm.expectEmit(true, false, false, true, address(registry));
        emit AssetConfigured(address(link), c);
        vm.prank(owner);
        registry.setAssetConfig(address(link), c);
        assertEq(registry.listedAssetsLength(), 4);
        assertTrue(registry.isListed(address(link)));
        assertFalse(registry.isEnabled(address(link)));

        c.enabled = true;
        vm.prank(owner);
        registry.setAssetConfig(address(link), c);
        assertEq(registry.listedAssetsLength(), 4);
        assertTrue(registry.isEnabled(address(link)));
    }

    function test_getAssetConfig_roundTrip() public view {
        IAssetRegistry.AssetConfig memory c = registry.getAssetConfig(address(cbbtc));
        assertTrue(c.enabled);
        assertFalse(c.isStockToken);
        assertEq(c.decimals, 8);
        assertEq(c.ltvBps, 7500);
        assertEq(c.liqThresholdBps, 8200);
        assertEq(c.liqBonusBps, 500);
        assertEq(c.supplyCapRaw, 25e8);
        assertEq(c.chainlinkFeed, address(cbbtcFeed));
        assertEq(c.secondaryFeed, address(btcFeed));
        assertEq(c.maxStaleSeconds, 86_400);
        assertEq(c.maxDeviationBps, 300);
        assertTrue(registry.getAssetConfig(address(nvda)).isStockToken);
    }
}
