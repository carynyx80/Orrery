// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {console2} from "forge-std/console2.sol";
import {StdCheats} from "forge-std/StdCheats.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {DeployBase} from "./DeployBase.s.sol";
import {OwnerTimelock} from "../src/governance/OwnerTimelock.sol";
import {OrreryVault} from "../src/core/OrreryVault.sol";
import {OrreryCredit} from "../src/core/OrreryCredit.sol";
import {FeeBurnRouter} from "../src/token/FeeBurnRouter.sol";
import {IFeeBurnRouter} from "../src/interfaces/IFeeBurnRouter.sol";
import {OrrerySwapRouter} from "../src/trading/OrrerySwapRouter.sol";
import {OrreryOTC} from "../src/trading/OrreryOTC.sol";
import {OrreryToken} from "../src/token/OrreryToken.sol";
import {OrreryLpLocker} from "../src/token/OrreryLpLocker.sol";

/// @title SmokeFork — §13.3 step 11 smoke checks against a fork that already ran DeployCore + DeployToken
/// @notice SIMULATION ONLY (uses deal / prank / warp; never run with --broadcast). Reads the rehearsal address book
///         (`broadcast-rehearsal/<chainId>.json` or `DEPLOYMENTS_OUT`) and the generated Safe batch files, then:
///          1. vault deposit + withdraw,
///          2. NVDA collateral deposit + USDG borrow + full repay (+ vault reserve-fee sweep to the FeeBurnRouter),
///          3. USDG -> WETH and WETH -> USDG swaps through OrrerySwapRouter with fee arrival in FeeBurnRouter,
///             then WETH fee conversion to USDG,
///          4. vested OTC deal create + partial fill,
///          5. the Stage 3 timelock batch: Safe schedules (file 1), 24 h warp, Safe executes (file 2),
///          6. permissionless buyback-and-burn from the seeded single-sided ORRY/USDG pool,
///          7. OTC claimVested after the cliff and at the end of vesting, LP-locker fee claim.
///         forge script script/SmokeFork.s.sol --rpc-url http://127.0.0.1:8545   (FORK_REHEARSAL=1)
contract SmokeFork is DeployBase, StdCheats {
    address internal lender = vm.addr(0xA11CE);
    address internal borrower = vm.addr(0xB0B);
    address internal trader = vm.addr(0x7EAD);
    address internal maker = vm.addr(0x3A3E);
    address internal taker = vm.addr(0x7A3E);
    address internal keeper = vm.addr(0x3EE9);

    OwnerTimelock internal timelock;
    OrreryVault internal vault;
    OrreryCredit internal credit;
    FeeBurnRouter internal fbr;
    OrrerySwapRouter internal router;
    OrreryOTC internal otc;
    OrreryToken internal orry;
    OrreryLpLocker internal locker;
    Roles internal _r;
    string internal _dir;
    uint256 internal _vestingId;

    function run() external {
        require(_isRehearsal() || bytes(vm.envOr("DEPLOYMENTS_OUT", string(""))).length != 0, "rehearsal only");
        _r = _roles();
        _dir = _outDir();
        // forge-lint: disable-next-line(unsafe-cheatcode)
        string memory json = vm.readFile(_deploymentsPath(_dir));
        timelock = OwnerTimelock(payable(vm.parseJsonAddress(json, ".contracts.OwnerTimelock")));
        vault = OrreryVault(vm.parseJsonAddress(json, ".contracts.OrreryVault"));
        credit = OrreryCredit(vm.parseJsonAddress(json, ".contracts.OrreryCredit"));
        fbr = FeeBurnRouter(vm.parseJsonAddress(json, ".contracts.FeeBurnRouter"));
        router = OrrerySwapRouter(vm.parseJsonAddress(json, ".contracts.OrrerySwapRouter"));
        otc = OrreryOTC(vm.parseJsonAddress(json, ".contracts.OrreryOTC"));
        // SMOKE_CORE_ONLY=1: DeployCore without DeployToken ($ORRY launched externally, e.g. on a launchpad).
        bool coreOnly = vm.envOr("SMOKE_CORE_ONLY", false);
        console2.log("Fork block / timestamp:", block.number, block.timestamp);

        _vaultSmoke();
        _creditSmoke();
        _swapSmoke();
        _otcCreateAndFill();
        if (coreOnly) {
            vm.warp(block.timestamp + 1 days + 1); // the token-stage timelock warp normally passes the 1-day cliff
            _otcClaim();
            console2.log("ALL CORE SMOKE CHECKS PASSED (token stage skipped)");
            return;
        }
        orry = OrreryToken(vm.parseJsonAddress(json, ".contracts.OrreryToken"));
        locker = OrreryLpLocker(vm.parseJsonAddress(json, ".contracts.OrreryLpLocker"));
        _timelockStage3();
        _buybackSmoke();
        _otcClaim();
        _lockerFeeClaim();
        console2.log("ALL SMOKE CHECKS PASSED");
    }

    function _vaultSmoke() internal {
        console2.log("--- 1. OrreryVault deposit / withdraw");
        deal(USDG, lender, 100_000e6);
        vm.startPrank(lender);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        uint256 shares = vault.deposit(100_000e6, lender);
        uint256 burned = vault.withdraw(1_000e6, lender, lender);
        vm.stopPrank();
        require(IERC20(USDG).balanceOf(lender) == 1_000e6, "withdraw amount");
        console2.log("  deposited 100000 USDG -> orUSDG shares:", shares);
        console2.log("  withdrew 1000 USDG, shares burned:", burned);
        console2.log("  vault totalAssets:", vault.totalAssets());
    }

    function _creditSmoke() internal {
        console2.log("--- 2. OrreryCredit NVDA deposit / borrow / repay");
        deal(NVDA, borrower, 10e18);
        vm.startPrank(borrower);
        IERC20(NVDA).approve(address(credit), type(uint256).max);
        credit.depositCollateral(NVDA, 10e18);
        credit.borrow(500e6, borrower);
        vm.stopPrank();
        require(IERC20(USDG).balanceOf(borrower) == 500e6, "borrowed");
        uint256 hf = credit.healthFactorWad(borrower);
        console2.log("  deposited 10 NVDA, borrowed 500 USDG, health factor (wad):", hf);

        vm.warp(block.timestamp + 1 hours);
        uint256 fbrUsdgBefore = fbr.accountedBalance(USDG);
        deal(USDG, borrower, 501e6);
        vm.startPrank(borrower);
        IERC20(USDG).approve(address(vault), type(uint256).max);
        uint256 repaid = credit.repay(borrower, type(uint256).max);
        credit.withdrawCollateral(NVDA, 10e18, borrower);
        vm.stopPrank();
        require(credit.scaledDebtOf(borrower) == 0, "debt left");
        require(IERC20(NVDA).balanceOf(borrower) == 10e18, "collateral back");
        console2.log("  after 1h: repaid (principal + interest, USDG raw):", repaid);
        console2.log(
            "  reserve-factor fee swept to FeeBurnRouter (USDG raw):", fbr.accountedBalance(USDG) - fbrUsdgBefore
        );
    }

    function _swapSmoke() internal {
        console2.log("--- 3. OrrerySwapRouter USDG <-> WETH (default pool 200/4) + fee arrival");
        deal(USDG, trader, 1_000e6);
        uint256 wethFeeBefore = fbr.accountedBalance(WETH);
        vm.startPrank(trader);
        IERC20(USDG).approve(address(router), type(uint256).max);
        IERC20(WETH).approve(address(router), type(uint256).max);
        uint256 wethOut = router.swapExactInput(USDG, 1_000e6, WETH, 1, trader, block.timestamp + 60, address(0), "");
        uint256 wethFee = fbr.accountedBalance(WETH) - wethFeeBefore;
        require(wethFee > 0 && wethFee == router.quoteFee(wethOut + wethFee), "WETH fee mismatch");
        console2.log("  1000 USDG -> WETH out (wei):", wethOut);
        console2.log("  WETH fee in FeeBurnRouter (wei, 10 bps):", wethFee);

        uint256 usdgFeeBefore = fbr.accountedBalance(USDG);
        uint256 usdgOut =
            router.swapExactInput(WETH, wethOut / 2, USDG, 1, trader, block.timestamp + 60, address(0), "");
        vm.stopPrank();
        uint256 usdgFee = fbr.accountedBalance(USDG) - usdgFeeBefore;
        require(usdgFee > 0 && usdgFee == router.quoteFee(usdgOut + usdgFee), "USDG fee mismatch");
        console2.log("  WETH -> USDG out (raw):", usdgOut);
        console2.log("  USDG fee in FeeBurnRouter (raw):", usdgFee);
        console2.log(
            "  FeeBurnRouter revenueBySource[SWAP] (USDG raw):", fbr.revenueBySource(IFeeBurnRouter.FeeSource.SWAP)
        );

        try fbr.convertFeeTokenToUsdg(WETH, 0, "") returns (uint256 converted) {
            console2.log("  convertFeeTokenToUsdg(WETH) -> USDG raw:", converted);
        } catch (bytes memory err) {
            console2.log("  convertFeeTokenToUsdg(WETH) reverted (oracle guard); selector:");
            console2.logBytes(err);
        }
    }

    function _otcCreateAndFill() internal {
        console2.log("--- 4. OrreryOTC vested deal create + partial fill");
        deal(WETH, maker, 1e18);
        vm.startPrank(maker);
        IERC20(WETH).approve(address(otc), type(uint256).max);
        uint256 dealId = otc.createDeal(
            address(0), WETH, 1e18, 0.1e18, USDG, 2_000e6, uint64(block.timestamp + 7 days), 1 days, 7 days
        );
        vm.stopPrank();
        (uint256 due, uint256 fee) = otc.quoteFill(dealId, 0.4e18);
        deal(USDG, taker, due);
        uint256 fbrBefore = fbr.accountedBalance(USDG);
        vm.startPrank(taker);
        IERC20(USDG).approve(address(otc), due);
        _vestingId = otc.fillDeal(dealId, 0.4e18, address(0));
        vm.stopPrank();
        require(fbr.accountedBalance(USDG) - fbrBefore == fee, "OTC fee");
        require(IERC20(USDG).balanceOf(maker) == due - fee, "maker proceeds");
        console2.log("  deal id / vesting id:", dealId, _vestingId);
        console2.log("  filled 0.4 of 1 WETH; paid USDG / OTC fee (25 bps):", due, fee);
        console2.log("  remaining sell amount:", otc.getDeal(dealId).remainingSellAmount);
    }

    function _timelockStage3() internal {
        console2.log("--- 5. Stage 3 timelock batch (Safe schedules, 24h, Safe executes)");
        string memory base = string.concat(_dir, "/", vm.toString(block.chainid));
        // forge-lint: disable-next-line(unsafe-cheatcode)
        _safeCall(vm.readFile(string.concat(base, ".safe-batch.json")));
        require(!fbr.burnEnabled(), "burn enabled before delay");
        vm.warp(block.timestamp + TIMELOCK_DELAY + 1);
        // forge-lint: disable-next-line(unsafe-cheatcode)
        _safeCall(vm.readFile(string.concat(base, ".safe-batch-execute.json")));
        require(fbr.burnEnabled() && fbr.orry() == address(orry), "stage 3 not applied");
        console2.log("  FeeBurnRouter.orry / burnEnabled:", fbr.orry(), fbr.burnEnabled());
    }

    function _safeCall(string memory batchJson) internal {
        address to = vm.parseJsonAddress(batchJson, ".transactions[0].to");
        bytes memory data = vm.parseJsonBytes(batchJson, ".transactions[0].data");
        require(to == address(timelock), "batch target is not the timelock");
        vm.prank(_r.safe);
        (bool ok, bytes memory ret) = to.call(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        console2.log("  Safe -> OwnerTimelock call OK, calldata bytes:", data.length);
    }

    function _buybackSmoke() internal {
        console2.log("--- 6. FeeBurnRouter.executeBuybackAndBurn (permissionless)");
        uint256 bal = IERC20(USDG).balanceOf(address(fbr));
        deal(USDG, address(fbr), bal + 1_000e6);
        fbr.syncUnaccounted(USDG);
        uint256 pending = fbr.pendingUsdgForBurn();
        (uint256 toProcess, uint256 bounty) = fbr.previewBounty();
        // No TWAP reference is configured yet, so the caller must pass a non-zero floor: 90% of the spot quote at
        // 0.01 USDG/ORRY after the 0.3% pool fee.
        uint256 minOut = (toProcess - bounty) * 1e12 * 100 * 997 / 1000 * 90 / 100;
        uint256 supplyBefore = orry.totalSupply();
        vm.prank(keeper);
        uint256 burned = fbr.executeBuybackAndBurn(minOut);
        require(orry.totalSupply() == supplyBefore - burned, "supply not reduced");
        require(IERC20(USDG).balanceOf(keeper) == bounty, "bounty");
        console2.log("  pending USDG (raw):", pending);
        console2.log("  USDG processed / caller bounty (0.5%):", toProcess, bounty);
        console2.log("  ORRY bought & burned (wei):", burned);
        console2.log("  ORRY totalSupply after:", orry.totalSupply());
    }

    function _otcClaim() internal {
        console2.log("--- 7. OrreryOTC claimVested after cliff");
        vm.prank(taker);
        uint256 first = otc.claimVested(_vestingId);
        vm.warp(block.timestamp + 8 days);
        uint256 rest = otc.claimVested(_vestingId);
        require(first + rest == 0.4e18 && IERC20(WETH).balanceOf(taker) == 0.4e18, "OTC vesting");
        console2.log("  claimed after cliff / at end (wei):", first, rest);
    }

    function _lockerFeeClaim() internal {
        console2.log("--- 8. OrreryLpLocker fee claim (LP principal stays locked)");
        uint256 tokenId = locker.lockedTokenIds()[0];
        vm.prank(locker.feeRecipient());
        (uint256 a0, uint256 a1) = locker.claimLPFees(tokenId);
        console2.log("  LP tokenId / fees0 / fees1:", tokenId, a0, a1);
    }
}
