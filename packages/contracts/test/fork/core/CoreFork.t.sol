// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test, console} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {OrreryAssetRegistry} from "../../../src/core/OrreryAssetRegistry.sol";
import {OrreryPriceOracle} from "../../../src/core/OrreryPriceOracle.sol";
import {OrreryVault} from "../../../src/core/OrreryVault.sol";
import {OrreryCredit} from "../../../src/core/OrreryCredit.sol";
import {IAssetRegistry} from "../../../src/interfaces/IAssetRegistry.sol";
import {IERC8056} from "../../../src/interfaces/IERC8056.sol";
import {IOrreryPriceOracle} from "../../../src/interfaces/IOrreryPriceOracle.sol";
import {AggregatorV3Interface} from "../../../src/interfaces/AggregatorV3Interface.sol";
import {IPermit2AllowanceTransfer} from "../../../src/core/interfaces/IPermit2AllowanceTransfer.sol";
import {MockFeeBurnRouter} from "../../mocks/core/MockFeeBurnRouter.sol";

interface IPermit2Domain {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice Fork tests against live Robinhood Chain (4663). Run with FORK_TESTS=1 (optionally RBH_MAINNET_RPC_URL).
contract CoreForkTest is Test {
    // §2.2 verified tokens
    address internal constant USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    address internal constant WETH = 0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73;
    address internal constant CBBTC = 0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4;
    address internal constant NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address internal constant TSLA = 0x322F0929c4625eD5bAd873c95208D54E1c003b2d;
    address internal constant SPY = 0x117cc2133c37B721F49dE2A7a74833232B3B4C0C;
    // §2.4 verified feeds
    address internal constant ETH_USD = 0x78F3556b67E17Df817D51Ef5a990cDaF09E8d3A9;
    address internal constant CBBTC_USD = 0x0009cD492adf8167f9eEBf1293556A673530a21a;
    address internal constant BTC_USD = 0xa2c5184bF03d373Dc9dE4876eb4Bce595B460251;
    address internal constant NVDA_USD = 0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15;
    address internal constant TSLA_USD = 0x4A1166a659A55625345e9515b32adECea5547C38;
    address internal constant SPY_USD = 0x319724394D3A0e3669269846abE664Cd621f9f6A;
    // §2.5
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    bool internal forkEnabled;
    address internal owner = makeAddr("owner");
    address internal guardian = makeAddr("guardian");
    address internal lender = makeAddr("lender");
    address internal liquidator = makeAddr("liquidator");
    uint256 internal alicePk = uint256(keccak256("orrery.fork.alice"));
    address internal alice;

    OrreryAssetRegistry internal registry;
    OrreryPriceOracle internal oracle;
    OrreryVault internal vault;
    OrreryCredit internal credit;
    MockFeeBurnRouter internal feeRouter;

    modifier onlyFork() {
        if (!forkEnabled) {
            vm.skip(true);
            return;
        }
        _;
    }

    function setUp() public {
        forkEnabled = keccak256(bytes(vm.envOr("FORK_TESTS", string("")))) == keccak256(bytes("1"));
        if (!forkEnabled) return;
        string memory rpc = vm.envOr("RBH_MAINNET_RPC_URL", string("https://rpc.mainnet.chain.robinhood.com"));
        // Optional pinned block (enables Foundry's on-disk RPC cache and reproducible runs).
        uint256 forkBlock = vm.envOr("RBH_FORK_BLOCK", uint256(0));
        if (forkBlock == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, forkBlock);
        assertEq(block.chainid, 4663);
        alice = vm.addr(alicePk);
        assertEq(alice.code.length, 0, "fork test EOA must be codeless");

        feeRouter = new MockFeeBurnRouter();
        registry = new OrreryAssetRegistry(owner);
        oracle = new OrreryPriceOracle(address(registry), owner);
        vault = new OrreryVault(USDG, address(feeRouter), owner, guardian);
        credit = new OrreryCredit(address(registry), address(oracle), address(vault), PERMIT2, owner, guardian);

        vm.startPrank(owner);
        vault.setBorrower(address(credit), true);
        registry.setAssetConfig(WETH, _cfg(false, 18, 7500, 8200, 500, 5000e18, ETH_USD, address(0), 86_400));
        registry.setAssetConfig(CBBTC, _cfg(false, 8, 7500, 8200, 500, 25e8, CBBTC_USD, BTC_USD, 86_400));
        registry.setAssetConfig(NVDA, _cfg(true, 18, 6500, 7500, 650, 30_000e18, NVDA_USD, address(0), 259_200));
        registry.setAssetConfig(TSLA, _cfg(true, 18, 5500, 6800, 750, 6_000e18, TSLA_USD, address(0), 259_200));
        registry.setAssetConfig(SPY, _cfg(true, 18, 7000, 7800, 550, 7_000e18, SPY_USD, address(0), 259_200));
        vm.stopPrank();

        deal(USDG, lender, 1_000_000e6);
        vm.startPrank(lender);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        vault.deposit(1_000_000e6, lender);
        vm.stopPrank();
    }

    function _cfg(
        bool isStock,
        uint8 dec,
        uint16 ltv,
        uint16 thr,
        uint16 bonus,
        uint256 cap,
        address feed,
        address secondary,
        uint32 maxStale
    ) internal pure returns (IAssetRegistry.AssetConfig memory) {
        return IAssetRegistry.AssetConfig({
            enabled: true,
            isStockToken: isStock,
            decimals: dec,
            ltvBps: ltv,
            liqThresholdBps: thr,
            liqBonusBps: bonus,
            supplyCapRaw: cap,
            chainlinkFeed: feed,
            secondaryFeed: secondary,
            maxStaleSeconds: maxStale,
            maxDeviationBps: 300
        });
    }

    function _feedWad(address feed) internal view returns (uint256) {
        (, int256 answer,,,) = AggregatorV3Interface(feed).latestRoundData();
        assertGt(answer, 0);
        // casting to 'uint256' is safe because answer > 0 was asserted above
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint256(answer) * 1e10;
    }

    function _depositCollateral(address user, address token, uint256 amount) internal {
        deal(token, user, amount);
        uint256 before = IERC20(token).balanceOf(address(credit));
        vm.startPrank(user);
        IERC20(token).approve(address(credit), amount);
        credit.depositCollateral(token, amount);
        vm.stopPrank();
        // V2: exact transfer delta, no hidden fee-on-transfer
        assertEq(IERC20(token).balanceOf(address(credit)) - before, amount);
        assertEq(credit.collateralOf(user, token), amount);
    }

    // ------------------------------------------------------------------

    function test_fork_liveOraclePrices() public onlyFork {
        uint256 eth = oracle.getBorrowPriceWad(WETH);
        assertEq(eth, _feedWad(ETH_USD));
        assertGt(eth, 100e18);
        assertLt(eth, 100_000e18);
        assertEq(oracle.getLiquidationPriceWad(WETH), eth);
        console.log("WETH borrow price (USD wad)", eth);

        uint256 cb = oracle.getBorrowPriceWad(CBBTC);
        uint256 cbPrimary = _feedWad(CBBTC_USD);
        uint256 btc = _feedWad(BTC_USD);
        assertEq(cb, cbPrimary);
        assertEq(oracle.getLiquidationPriceWad(CBBTC), cbPrimary < btc ? cbPrimary : btc);
        console.log("cbBTC borrow price", cb);
        console.log("BTC/USD secondary", btc);

        uint256 mult = IERC8056(NVDA).uiMultiplier();
        assertGt(mult, 1e18, "NVDA uiMultiplier > 1e18");
        uint256 nvda = oracle.getBorrowPriceWad(NVDA);
        assertEq(nvda, _feedWad(NVDA_USD) * mult / 1e18);
        assertGt(nvda, _feedWad(NVDA_USD));
        console.log("NVDA uiMultiplier", mult);
        console.log("NVDA effective price", nvda);

        (uint256 dp, bool stale, bool paused) = oracle.getDisplayPriceWad(NVDA);
        assertEq(dp, nvda);
        assertFalse(stale);
        assertFalse(paused);

        uint256 tsla = oracle.getBorrowPriceWad(TSLA);
        uint256 spy = oracle.getBorrowPriceWad(SPY);
        assertEq(tsla, _feedWad(TSLA_USD) * IERC8056(TSLA).uiMultiplier() / 1e18);
        assertEq(spy, _feedWad(SPY_USD) * IERC8056(SPY).uiMultiplier() / 1e18);
        console.log("TSLA effective price", tsla);
        console.log("SPY effective price", spy);
    }

    function test_fork_hardDenyRejected() public onlyFork {
        address[6] memory d = [
            0x6a45E05B82FE3cA90e92a8b6801E27d38F41D101,
            0xd3FCec4E6C6bF5D7369A912Dd52AB810F9b266d1,
            0x3BdE42a1dA8F1D95564f2c4a51a0cF73a725674C,
            0x1c8a973a8788C4A57371BEd1611830a83FD580F4,
            0xFED508E349C47F669E57c1A1Ba476E5E0e6b918e,
            0xC7C2a1DbA2d58354F4DE66869D607BEC64Cfdff7
        ];
        IAssetRegistry.AssetConfig memory c = _cfg(false, 18, 5000, 6000, 500, 1e30, ETH_USD, address(0), 3600);
        for (uint256 i; i < 6; ++i) {
            assertTrue(registry.isHardDenied(d[i]));
            console.log("hard-denied", d[i], "code size", d[i].code.length);
            vm.prank(owner);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, d[i]));
            registry.setAssetConfig(d[i], c);
            vm.prank(alice);
            vm.expectRevert(abi.encodeWithSelector(IAssetRegistry.TokenHardDenied.selector, d[i]));
            credit.depositCollateral(d[i], 1);
        }
        // live verified tokens are not denied
        assertFalse(registry.isHardDenied(CBBTC));
        assertFalse(registry.isHardDenied(USDG));
    }

    function test_fork_depositBorrowRepayRoundTrip() public onlyFork {
        _depositCollateral(alice, WETH, 2e18);
        _depositCollateral(alice, NVDA, 50e18);
        _depositCollateral(alice, CBBTC, 0.05e8);
        _depositCollateral(alice, TSLA, 10e18);
        _depositCollateral(alice, SPY, 5e18);

        uint256 power = credit.borrowPowerUsdWad(alice);
        assertGt(power, 0);
        console.log("borrow power (USD wad)", power);
        uint256 borrowAmt = credit.maxBorrowUsdg(alice) / 2;
        uint256 usdgBefore = IERC20(USDG).balanceOf(alice);
        vm.prank(alice);
        credit.borrow(borrowAmt, alice);
        assertEq(IERC20(USDG).balanceOf(alice) - usdgBefore, borrowAmt, "exact USDG delta");
        assertGt(credit.healthFactorWad(alice), 1e18);

        vm.warp(block.timestamp + 1 hours);
        uint256 debt = credit.debtOf(alice);
        assertGt(debt, borrowAmt);
        console.log("debt after 1h", debt);

        deal(USDG, alice, debt);
        vm.startPrank(alice);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        credit.repay(alice, type(uint256).max);
        assertEq(credit.debtOf(alice), 0);
        credit.withdrawCollateral(WETH, 2e18, alice);
        credit.withdrawCollateral(NVDA, 50e18, alice);
        credit.withdrawCollateral(CBBTC, 0.05e8, alice);
        credit.withdrawCollateral(TSLA, 10e18, alice);
        credit.withdrawCollateral(SPY, 5e18, alice);
        vm.stopPrank();
        assertEq(IERC20(WETH).balanceOf(alice), 2e18);
        assertEq(IERC20(NVDA).balanceOf(alice), 50e18);
        assertEq(credit.accountTokensLength(alice), 0);
        assertGt(vault.totalAssets(), 1_000_000e6);
        assertGe(vault.totalAssets(), vault.totalBorrows());
    }

    function test_fork_permit2Deposit() public onlyFork {
        deal(WETH, alice, 1e18);
        vm.prank(alice);
        IERC20(WETH).approve(PERMIT2, type(uint256).max);
        IPermit2AllowanceTransfer.PermitSingle memory p = IPermit2AllowanceTransfer.PermitSingle({
            details: IPermit2AllowanceTransfer.PermitDetails({
                token: WETH, amount: uint160(1e18), expiration: uint48(block.timestamp + 1 hours), nonce: 0
            }),
            spender: address(credit),
            sigDeadline: block.timestamp + 1 hours
        });
        bytes32 detailsHash = keccak256(
            abi.encode(
                keccak256("PermitDetails(address token,uint160 amount,uint48 expiration,uint48 nonce)"),
                p.details.token,
                p.details.amount,
                p.details.expiration,
                p.details.nonce
            )
        );
        bytes32 structHash = keccak256(
            abi.encode(
                keccak256(
                    "PermitSingle(PermitDetails details,address spender,uint256 sigDeadline)PermitDetails(address token,uint160 amount,uint48 expiration,uint48 nonce)"
                ),
                detailsHash,
                p.spender,
                p.sigDeadline
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", IPermit2Domain(PERMIT2).DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(alicePk, digest);
        vm.prank(alice);
        credit.depositCollateralWithPermit2(WETH, 1e18, p, abi.encodePacked(r, s, v));
        assertEq(credit.collateralOf(alice, WETH), 1e18);
        assertEq(IERC20(WETH).balanceOf(address(credit)), 1e18);
    }

    function test_fork_issuerOraclePausedBlocksBorrowNotRepay() public onlyFork {
        _depositCollateral(alice, NVDA, 100e18);
        vm.prank(alice);
        credit.borrow(1000e6, alice);

        vm.mockCall(NVDA, abi.encodeWithSelector(IERC8056.oraclePaused.selector), abi.encode(true));
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.IssuerOraclePaused.selector, NVDA));
        oracle.getBorrowPriceWad(NVDA);
        assertEq(credit.borrowPowerUsdWad(alice), 0);
        vm.prank(alice);
        vm.expectRevert();
        credit.borrow(1e6, alice);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IOrreryPriceOracle.IssuerOraclePaused.selector, NVDA));
        credit.withdrawCollateral(NVDA, 1e18, alice);

        // top-up and repay still work
        _depositCollateralTopUp(alice, NVDA, 1e18);
        deal(USDG, alice, 2000e6);
        vm.startPrank(alice);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        credit.repay(alice, type(uint256).max);
        vm.stopPrank();
        assertEq(credit.debtOf(alice), 0);
        vm.clearMockedCalls();
    }

    function _depositCollateralTopUp(address user, address token, uint256 amount) internal {
        uint256 prev = credit.collateralOf(user, token);
        deal(token, user, amount);
        vm.startPrank(user);
        IERC20(token).approve(address(credit), amount);
        credit.depositCollateral(token, amount);
        vm.stopPrank();
        assertEq(credit.collateralOf(user, token), prev + amount);
    }

    function test_fork_stalledSecondaryDoesNotBlockLiquidation_stalePrimaryBlocksBorrow() public onlyFork {
        _depositCollateral(alice, CBBTC, 0.1e8);
        uint256 maxB = credit.maxBorrowUsdg(alice);
        vm.prank(alice);
        credit.borrow(maxB, alice);

        // Secondary BTC/USD stalls (stale round), primary cbBTC/USD drops 15% (fresh).
        (uint80 rid, int256 btcAnswer,,,) = AggregatorV3Interface(BTC_USD).latestRoundData();
        vm.mockCall(
            BTC_USD,
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(rid, btcAnswer, block.timestamp - 10 days, block.timestamp - 10 days, rid)
        );
        (uint80 cid, int256 cbAnswer,,,) = AggregatorV3Interface(CBBTC_USD).latestRoundData();
        vm.mockCall(
            CBBTC_USD,
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(cid, cbAnswer * 85 / 100, block.timestamp, block.timestamp, cid)
        );
        assertLt(credit.healthFactorWad(alice), 1e18);

        deal(USDG, liquidator, 1_000_000e6);
        vm.startPrank(liquidator);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        (uint256 repaid, uint256 seized) = credit.liquidate(alice, CBBTC, type(uint256).max, 0);
        vm.stopPrank();
        assertGt(repaid, 0);
        assertGt(seized, 0);
        assertEq(IERC20(CBBTC).balanceOf(liquidator), seized);
        console.log("liquidated repay (USDG)", repaid);
        console.log("seized cbBTC raw", seized);

        // Stale primary blocks new borrows
        vm.mockCall(
            CBBTC_USD,
            abi.encodeWithSelector(AggregatorV3Interface.latestRoundData.selector),
            abi.encode(cid, cbAnswer, block.timestamp - 2 days, block.timestamp - 2 days, cid)
        );
        vm.expectRevert(abi.encodeWithSelector(OrreryPriceOracle.PrimaryOracleStale.selector, CBBTC));
        oracle.getBorrowPriceWad(CBBTC);
        _depositCollateralTopUp(alice, CBBTC, 0.1e8);
        vm.prank(alice);
        vm.expectRevert();
        credit.borrow(1e6, alice);
        vm.clearMockedCalls();
    }
}
